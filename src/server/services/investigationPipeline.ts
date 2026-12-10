import type { DomainEventType } from '../../shared/constants/domain.ts';
import type { Investigation, Report } from '../../shared/types/domain.ts';
import { AgentOrchestrator } from '../agents/orchestrator.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import type { AuthenticatedActor } from './contracts.ts';
import type { GeminiInvestigationService } from './geminiService.ts';

export { deterministicScorePair } from '../agents/matchingAgent.ts';

/**
 * Compatibility facade preserving AutonomousInvestigationPipeline API while delegating
 * orchestration to the event-driven 6-agent AgentOrchestrator.
 */
export class AutonomousInvestigationPipeline {
  public readonly orchestrator: AgentOrchestrator;

  constructor(
    persistence: FirestorePersistenceService,
    gemini: GeminiInvestigationService,
  ) {
    this.orchestrator = new AgentOrchestrator(persistence, gemini);
  }

  public async scheduleInvestigation(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
    eventType?: DomainEventType,
  ): Promise<Investigation> {
    return this.orchestrator.scheduleInvestigation(
      report,
      actor,
      idToken,
      eventType,
    );
  }

  public async retryInvestigationJob(
    jobId: string,
    actor: AuthenticatedActor,
    idToken: string,
  ): Promise<Investigation> {
    return this.orchestrator.retryInvestigationJob(jobId, actor, idToken);
  }

  public async runInvestigationForReport(
    report: Report,
    actor: AuthenticatedActor,
    idToken: string,
    existingJobId?: string,
    attemptCount = 1,
    eventType?: DomainEventType,
  ): Promise<Investigation> {
    return this.orchestrator.runInvestigationForReport(
      report,
      actor,
      idToken,
      existingJobId,
      attemptCount,
      eventType,
    );
  }
}
