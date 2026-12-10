import { isInvestigationActive, isInvestigationStale } from '../../shared/utils/investigationStatus.ts';
import crypto from 'node:crypto';
import {
  CASE_STATES,
  DOMAIN_EVENTS,
  type CaseState,
  type DomainEventType,
} from '../../shared/constants/domain.ts';
import type {
  ClarificationThread,
  Investigation,
  Report,
  ReportInvestigationView,
} from '../../shared/types/domain.ts';
import type { ClarifyReportInput } from '../../validation/report.schema.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';
import type { GeminiInvestigationService } from '../services/geminiService.ts';
import { EvidenceAgent } from './evidenceAgent.ts';
import { InvestigationAgent } from './investigationAgent.ts';
import { MatchingAgent } from './matchingAgent.ts';
import { NotificationAgent } from './notificationAgent.ts';

function deriveCaseStateFromContext(params: {
  report: Report;
  job: Investigation | null;
  clarification: ClarificationThread | null;
  activeMatchCount: number;
}): CaseState {
  if (params.report.status === 'closed') return CASE_STATES.CLOSED;
  if (params.report.status === 'reunited') return CASE_STATES.RECOVERED;
  if (
    params.report.status === 'verified' ||
    params.report.status === 'handover_scheduled'
  ) {
    return CASE_STATES.HANDOVER_AUTHORIZED;
  }
  if (params.report.status === 'under_review') return CASE_STATES.UNDER_REVIEW;
  if (params.report.status === 'verification_pending') return CASE_STATES.VERIFYING;
  if (params.clarification?.status === 'awaiting_response') {
    return CASE_STATES.AWAITING_EVIDENCE;
  }
  if (params.activeMatchCount > 0 || params.report.status === 'matched') {
    return CASE_STATES.POTENTIAL_MATCH;
  }
  if (params.job?.caseState) return params.job.caseState;
  if (params.job?.status === 'analyzing') return CASE_STATES.ANALYZING;
  if (params.job?.status === 'searching') return CASE_STATES.SEARCHING;
  return CASE_STATES.OPEN;
}

export class AgentOrchestrator {
  private readonly persistence: FirestorePersistenceService;
  private readonly evidenceAgent: EvidenceAgent;
  private readonly matchingAgent: MatchingAgent;
  private readonly investigationAgent: InvestigationAgent;
  private readonly notificationAgent: NotificationAgent;
  private readonly activeReportJobs = new Set<string>();

  constructor(
    persistence: FirestorePersistenceService,
    gemini: GeminiInvestigationService,
  ) {
    this.persistence = persistence;
    this.evidenceAgent = new EvidenceAgent(persistence, gemini);
    this.matchingAgent = new MatchingAgent(persistence);
    this.investigationAgent = new InvestigationAgent(persistence, gemini);
    this.notificationAgent = new NotificationAgent(persistence);
  }

  public async scheduleInvestigation(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
    eventType: DomainEventType = DOMAIN_EVENTS.REPORT_CREATED,
  ): Promise<Investigation> {
    if (report.status === 'closed' || report.status === 'reunited') {
      const existingJobs = await this.persistence
        .listAgentJobsForReport(
          report.id,
          report.reporterUid,
          actor.role === 'admin',
          idToken,
        )
        .catch(() => []);
      if (existingJobs[0]) return existingJobs[0];
    }

    const version = eventType === DOMAIN_EVENTS.REPORT_CREATED ? report.createdAt : report.updatedAt;
    const idempotencyKey = `${report.id}:${version}:${eventType}`;
    const existingByKey = await this.persistence
      .findAgentJobByIdempotencyKey(report.reporterUid, idempotencyKey, idToken)
      .catch(() => null);
    if (existingByKey) return existingByKey;

    const jobId = `job_${crypto.createHash('sha256').update(idempotencyKey).digest('hex')}`;
    try {
      await this.persistence.upsertAgentJob(
        {
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: 'pending',
          caseState: CASE_STATES.OPEN,
          eventType,
          idempotencyKey,
          reportVersion: version,
          candidatesEvaluated: 0,
          attemptCount: 1,
        },
        idToken,
        true,
      );
    } catch (error) {
      const existing = await this.persistence.getAgentJobById(jobId, idToken).catch(() => null);
      if (existing) return existing;
      throw error;
    }

    // Keep Cloud Run's request alive until the persisted investigation reaches
    // a result. Report creation commits before this work begins.
    return this.runInvestigationForReport(report, actor, idToken, jobId, 1, eventType);
  }

  public async retryInvestigationJob(
    jobId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<Investigation> {
    const existing = await this.persistence.getAgentJobById(jobId, idToken);
    if (!existing) {
      throw new Error('Investigation job not found.');
    }

    const report = await this.persistence.getReportById(
      existing.triggerReportId,
      idToken,
      actor,
    );
    if (!report) {
      throw new Error('Trigger report not found.');
    }

    if (this.activeReportJobs.has(report.id) ||
        (isInvestigationActive(existing) && !isInvestigationStale(existing))) {
      throw new AppHttpError(409, 'INVESTIGATION_ACTIVE', 'This search is already running.');
    }
    const previousAttempt = existing.attemptCount ?? 1;
    const nextAttempt = previousAttempt + 1;
    await this.persistence.upsertAgentJob(
      {
        id: existing.id,
        triggerReportId: report.id,
        ownerUid: report.reporterUid,
        triggerReportType: report.type,
        status: 'pending',
        caseState: CASE_STATES.OPEN,
        eventType: existing.eventType ?? DOMAIN_EVENTS.REPORT_UPDATED,
        reportVersion: report.updatedAt,
        candidatesEvaluated: 0,
        attemptCount: nextAttempt,
      },
      idToken,
      false,
      previousAttempt,
    );

    return this.runInvestigationForReport(
      report,
      actor,
      idToken,
      existing.id,
      nextAttempt,
      DOMAIN_EVENTS.REPORT_UPDATED,
      true,
    );
  }

  public async runInvestigationForReport(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
    existingJobId?: string,
    attemptCount = 1,
    eventType: DomainEventType = DOMAIN_EVENTS.REPORT_CREATED,
    isRetry = false,
  ): Promise<Investigation> {
    // Terminal / recovered reports are never investigated
    const recovered = await this.persistence
      .isReportRecovered(report.id, idToken)
      .catch(() => false);
    if (
      recovered ||
      report.status === 'closed' ||
      report.status === 'reunited'
    ) {
      const closedJobId =
        existingJobId ??
        `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      return this.persistence.upsertAgentJob(
        {
          id: closedJobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status:
            recovered || report.status === 'reunited' ? 'recovered' : 'closed',
          caseState:
            recovered || report.status === 'reunited'
              ? CASE_STATES.RECOVERED
              : CASE_STATES.CLOSED,
          eventType,
          reportVersion: report.updatedAt,
          candidatesEvaluated: 0,
          attemptCount,
        },
        idToken,
      );
    }

    const version = eventType === DOMAIN_EVENTS.REPORT_CREATED ? report.createdAt : report.updatedAt;
    const idempotencyKey = `${report.id}:${version}:${eventType}`;
    if (!existingJobId && !isRetry) {
      const existingByKey = await this.persistence
        .findAgentJobByIdempotencyKey(report.reporterUid, idempotencyKey, idToken)
        .catch(() => null);
      if (existingByKey) {
        return existingByKey;
      }
    }

    if (this.activeReportJobs.has(report.id)) {
      const jobs = await this.persistence
        .listAgentJobsForReport(
          report.id,
          report.reporterUid,
          actor.role === 'admin',
          idToken,
        )
        .catch(() => []);
      if (jobs[0]) return jobs[0];
    }

    this.activeReportJobs.add(report.id);
    const jobId =
      existingJobId ??
      `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

    try {
      const existingClarification =
        actor.uid === report.reporterUid || actor.role === 'admin'
          ? await this.persistence
              .getClarificationThread(report.id, idToken)
              .catch(() => null)
          : null;

      await this.persistence.upsertAgentJob(
        {
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: 'analyzing',
          caseState: CASE_STATES.ANALYZING,
          eventType,
          idempotencyKey,
          clarificationRound: existingClarification?.round ?? 0,
          reportVersion: report.updatedAt,
          candidatesEvaluated: 0,
          attemptCount,
        },
        idToken,
      );

      // 1. Evidence Agent
      const stage1Start = Date.now();
      const evidenceOutcome = await this.evidenceAgent.analyzeReport(
        report,
        actor,
        idToken,
      );

      await this.persistence.createAgentEvent(
        {
          jobId,
          reportId: report.id,
          ownerUid: report.reporterUid,
          agent: 'evidence_agent',
          action: 'extract_matching_profile',
          summary: evidenceOutcome.usedGeminiForExtraction
            ? `Analyzed ${report.type} report "${evidenceOutcome.profile.itemName}" with Gemini multimodal profile extraction.`
            : `Built structured matching profile for "${evidenceOutcome.profile.itemName}" using deterministic attributes.`,
          outcome: `coverage_${evidenceOutcome.evidenceCoverage}`,
          durationMs: Date.now() - stage1Start,
        },
        idToken,
      );

      // 2. Matching Agent
      await this.persistence.upsertAgentJob(
        {
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: 'searching',
          caseState: CASE_STATES.SEARCHING,
          eventType,
          idempotencyKey,
          reportVersion: report.updatedAt,
          candidatesEvaluated: 0,
          attemptCount,
        },
        idToken,
      );

      const stage2Start = Date.now();
      const { totalCompatible, shortlisted } =
        await this.matchingAgent.findShortlistedCandidates(
          report,
          evidenceOutcome.profile,
          idToken,
        );

      await this.persistence.createAgentEvent(
        {
          jobId,
          reportId: report.id,
          ownerUid: report.reporterUid,
          agent: 'matching_agent',
          action: 'retrieve_and_rank_candidates',
          summary: `Scanned ${totalCompatible} active candidate(s); shortlisted ${shortlisted.length} compatible pair(s).`,
          outcome: `shortlisted_${shortlisted.length}`,
          durationMs: Date.now() - stage2Start,
        },
        idToken,
      );

      // Stale / concurrent overwrite guard before writing match outputs
      const latestReport = await this.persistence
        .getReportById(report.id, idToken, actor)
        .catch(() => null);
      if (
        latestReport &&
        (latestReport.status === 'closed' ||
          latestReport.status === 'reunited' ||
          latestReport.updatedAt !== report.updatedAt)
      ) {
        await this.persistence
          .createAgentEvent(
            {
              jobId,
              reportId: report.id,
              ownerUid: report.reporterUid,
              agent: 'orchestrator',
              action: 'abort_stale_run',
              summary:
                'Skipped writing results because a newer report update or closure superseded this investigation run.',
              outcome: 'superseded',
              durationMs: 0,
            },
            idToken,
          )
          .catch(() => undefined);

        const terminal = latestReport.status === 'closed' || latestReport.status === 'reunited';
        return this.persistence.upsertAgentJob({
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: latestReport.status === 'reunited' ? 'recovered' : terminal ? 'closed' : 'retry_required',
          caseState: latestReport.status === 'reunited'
            ? CASE_STATES.RECOVERED
            : terminal ? CASE_STATES.CLOSED : CASE_STATES.OPEN,
          eventType,
          idempotencyKey,
          reportVersion: version,
          candidatesEvaluated: 0,
          attemptCount,
        }, idToken);
      }

      // 3. Investigation Agent (selective Gemini comparison + contradictions + ambiguity check)
      const { evaluated, hadGeminiFailure, topMatchScore } =
        await this.investigationAgent.evaluateShortlistedCandidates({
          jobId,
          report,
          profile: evidenceOutcome.profile,
          ownImages: evidenceOutcome.ownImages,
          shortlisted,
          idToken,
        });

      const decision = await this.investigationAgent.assessAmbiguityAndDecide({
        report,
        profile: evidenceOutcome.profile,
        evaluated,
        existingClarification,
        missingSignals: evidenceOutcome.missingSignals,
      });

      const canWriteClarification =
        actor.uid === report.reporterUid || actor.role === 'admin';
      let awaitingEvidence = false;
      let nextClarificationRound = existingClarification?.round ?? 0;

      if (decision.isAmbiguous && decision.questions.length > 0 && canWriteClarification) {
        nextClarificationRound = Math.min(2, nextClarificationRound + 1);
        await this.persistence.upsertClarificationThread(
          {
            reportId: report.id,
            ownerUid: report.reporterUid,
            status: 'awaiting_response',
            round: nextClarificationRound,
            questions: decision.questions,
            reasonSummary: decision.reasonSummary,
            candidateMatchIds: decision.candidateMatchIds,
            mediaIds: [],
          },
          idToken,
        );
        await this.notificationAgent.notifyAdditionalEvidenceRequired(
          {
            report,
            round: nextClarificationRound,
            reasonSummary: decision.reasonSummary,
          },
          idToken,
        );
        awaitingEvidence = true;
      }

      // 4. Deterministic Notification Agent for discovered matches
      for (const item of evaluated) {
        await this.notificationAgent.notifyMatchFound(
          {
            lostProfile: item.lostProfile,
            foundProfile: item.foundProfile,
            match: item.match,
            confidenceLevel: item.scores.confidenceLevel,
          },
          idToken,
        );
      }

      if (evaluated.length > 0 && canWriteClarification) {
        await this.persistence
          .updateReportStatusForOwner(report.id, 'matched', idToken)
          .catch(() => undefined);
      }

      const finalStatus = awaitingEvidence
        ? 'awaiting_evidence'
        : evaluated.length > 0
          ? 'match_identified'
          : 'no_match_yet';

      const finalCaseState: CaseState = awaitingEvidence
        ? CASE_STATES.AWAITING_EVIDENCE
        : evaluated.length > 0
          ? CASE_STATES.POTENTIAL_MATCH
          : CASE_STATES.SEARCHING;

      await this.persistence
        .createAgentEvent(
          {
            jobId,
            reportId: report.id,
            ownerUid: report.reporterUid,
            agent: 'orchestrator',
            action: decision.action,
            summary: `${decision.reasonSummary} (${evaluated.length} match candidate(s)).`,
            outcome: finalCaseState,
            durationMs: Date.now() - stage1Start,
          },
          idToken,
        )
        .catch(() => undefined);

      return await this.persistence.upsertAgentJob(
        {
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: finalStatus,
          caseState: finalCaseState,
          eventType,
          idempotencyKey,
          clarificationRound: nextClarificationRound,
          reportVersion: report.updatedAt,
          candidatesEvaluated: shortlisted.length,
          ...(topMatchScore !== null ? { topMatchScore } : {}),
          attemptCount,
          ...(hadGeminiFailure
            ? {
                errorMessage:
                  'AI matching temporarily fell back to structured attribute matching.',
              }
            : {}),
        },
        idToken,
      );
    } catch (err) {
      console.warn('Investigation paused', {
        jobId,
        type: err instanceof Error ? err.name : typeof err,
      });
      const msg = 'Investigation encountered an error. Start the search again from My Reports.';
      await this.persistence
        .createAgentEvent(
          {
            jobId,
            reportId: report.id,
            ownerUid: report.reporterUid,
            agent: 'orchestrator',
            action: 'handle_investigation_error',
            summary: `Investigation paused for retry: ${msg.slice(0, 220)}`,
            outcome: 'retry_required',
            durationMs: 0,
          },
          idToken,
        )
        .catch(() => undefined);

      return await this.persistence.upsertAgentJob(
        {
          id: jobId,
          triggerReportId: report.id,
          ownerUid: report.reporterUid,
          triggerReportType: report.type,
          status: 'retry_required',
          caseState: CASE_STATES.SEARCHING,
          eventType,
          idempotencyKey,
          reportVersion: report.updatedAt,
          candidatesEvaluated: 0,
          attemptCount,
          errorMessage: msg.slice(0, 380),
        },
        idToken,
      );
    } finally {
      this.activeReportJobs.delete(report.id);
    }
  }

  public async handleClarificationSubmission(
    report: Report,
    input: ClarifyReportInput,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<{
    report: Report;
    clarification: ClarificationThread;
    job: Investigation;
  }> {
    if (report.status === 'closed' || report.status === 'reunited') {
      throw new AppHttpError(
        409,
        'REPORT_LOCKED',
        'Closed or recovered reports cannot accept new details.',
      );
    }

    const existingThread = await this.persistence
      .getClarificationThread(report.id, idToken)
      .catch(() => null);

    // Append new details cleanly without overwriting original report text or existing media
    const trimmedAnswer = input.textAnswer?.trim() ?? '';
    const mergedMediaIds = Array.from(
      new Set([...report.privateMediaIds, ...input.mediaIds]),
    ).slice(0, 5);
    const updatedDescription = trimmedAnswer
      ? `${report.description}\n\nAdditional detail: ${trimmedAnswer}`.slice(0, 3000)
      : report.description;

    const updatedReport =
      trimmedAnswer || input.mediaIds.length > 0
        ? await this.persistence.updateReportForActor(
            report.id,
            actor,
            {
              title: report.title,
              description: updatedDescription,
              categoryHint: report.categoryHint,
              occurredAt: report.occurredAt,
              location: report.location,
              ...(report.storageLocation
                ? { storageLocation: report.storageLocation }
                : {}),
              ...(report.structuredAttributes
                ? { structuredAttributes: report.structuredAttributes }
                : {}),
              privateMediaIds: mergedMediaIds,
            },
            idToken,
          )
        : report;

    const round = existingThread?.round ?? 1;
    const savedClarification = await this.persistence.upsertClarificationThread(
      {
        reportId: report.id,
        ownerUid: report.reporterUid,
        status: input.dontRemember ? 'skipped' : 'answered',
        round,
        questions: existingThread?.questions ?? [
          'Additional identifying details requested',
        ],
        reasonSummary:
          existingThread?.reasonSummary ??
          'Owner provided follow-up details for match reassessment.',
        candidateMatchIds: existingThread?.candidateMatchIds ?? [],
        ...(trimmedAnswer ? { textAnswer: trimmedAnswer } : {}),
        mediaIds: input.mediaIds,
        dontRemember: Boolean(input.dontRemember),
        answeredAt: new Date().toISOString(),
      },
      idToken,
    );

    const job = await this.runInvestigationForReport(
      updatedReport,
      actor,
      idToken,
      undefined,
      1,
      DOMAIN_EVENTS.EVIDENCE_ADDED,
    );

    return {
      report: updatedReport,
      clarification: savedClarification,
      job,
    };
  }

  public async getInvestigationViewForReport(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<ReportInvestigationView> {
    const [jobs, allEvents, existingClarification, allMatches] =
      await Promise.all([
        this.persistence
          .listAgentJobsForReport(
            report.id,
            report.reporterUid,
            actor.role === 'admin',
            idToken,
          )
          .catch(() => []),
        this.persistence
          .listAgentEventsForActor(actor, idToken)
          .catch(() => []),
        this.persistence
          .getClarificationThread(report.id, idToken)
          .catch(() => null),
        this.persistence.listMatchesForActor(actor, idToken).catch(() => []),
      ]);

    const activeMatches = allMatches.filter(
      (m) =>
        (m.lostReportId === report.id || m.foundReportId === report.id) &&
        m.status !== 'rejected',
    );
    const jobIds = new Set(jobs.map((j) => j.id));
    const reportEvents = allEvents
      .filter((e) => e.reportId === report.id || jobIds.has(e.investigationId))
      .slice(0, 20);

    let clarification = existingClarification;
    const isEditable =
      report.status !== 'closed' &&
      report.status !== 'reunited' &&
      report.status !== 'verified' &&
      report.status !== 'handover_scheduled';

    // Lazy disambiguation check for owner if another user's report created >= 2 comparable matches
    if (
      isEditable &&
      !clarification &&
      actor.uid === report.reporterUid &&
      activeMatches.length >= 2
    ) {
      const sorted = [...activeMatches].sort(
        (a, b) => b.scores.overall - a.scores.overall,
      );
      const closeScores =
        sorted[0].scores.overall - sorted[1].scores.overall <= 12;
      const lowCoverage = sorted[0].scores.coverageScore < 65;
      if (closeScores || lowCoverage) {
        clarification = await this.persistence
          .upsertClarificationThread(
            {
              reportId: report.id,
              ownerUid: report.reporterUid,
              status: 'awaiting_response',
              round: 1,
              questions: [
                'We found more than one similar item. Are there any stickers, scratches, lid/cap styles, brand details, or a photo that distinguish yours?',
              ],
              reasonSummary: `We found ${activeMatches.length} similar candidates and need one extra detail to narrow them down.`,
              candidateMatchIds: sorted.slice(0, 4).map((m) => m.id),
              mediaIds: [],
            },
            idToken,
          )
          .catch(() => null);
      }
    }

    const latestJob = jobs[0] ?? null;
    const caseState = deriveCaseStateFromContext({
      report,
      job: latestJob,
      clarification,
      activeMatchCount: activeMatches.length,
    });

    return {
      reportId: report.id,
      caseState,
      job: latestJob,
      events: reportEvents,
      clarification,
      activeMatchCount: activeMatches.length,
    };
  }
}
