import type {
  AgentActivityLog,
  ConfidentialEvidenceRecord,
  ContradictionFlag,
  EvidenceProfile,
  MatchCandidate,
  MatchScoreBreakdown,
  Report,
  VerificationAnswerSubmission,
  VerificationChallenge,
  VerificationQuestion,
} from '../../shared/types/domain.ts';

export interface MediaInlineInput {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64Data: string;
}

export interface AgentExecutionContext {
  investigationId: string;
  onActivityLog: (entry: Omit<AgentActivityLog, 'id' | 'createdAt'>) => Promise<void>;
}

export interface MultimodalExtractorAgent {
  extractEvidence(
    report: Report,
    photos: MediaInlineInput[],
    ctx: AgentExecutionContext,
  ): Promise<EvidenceProfile>;
}

export interface MatchEvaluationResult {
  scores: MatchScoreBreakdown;
  supportingSignals: string[];
  missingEvidenceNotes: string[];
  explainableSummary: string;
}

export interface MatchInvestigatorAgent {
  evaluatePair(
    lostReport: Report,
    lostEvidence: EvidenceProfile,
    foundReport: Report,
    foundEvidence: EvidenceProfile,
    ctx: AgentExecutionContext,
  ): Promise<MatchEvaluationResult>;
}

export interface ContradictionAuditResult {
  contradictions: ContradictionFlag[];
  adjustedOverallScore: number;
  auditSummary: string;
}

export interface ContradictionAuditorAgent {
  auditCandidate(
    lostReport: Report,
    lostEvidence: EvidenceProfile,
    foundReport: Report,
    foundEvidence: EvidenceProfile,
    preliminaryEvaluation: MatchEvaluationResult,
    ctx: AgentExecutionContext,
  ): Promise<ContradictionAuditResult>;
}

export interface VerificationJudgment {
  passed: boolean;
  confidenceScore: number;
  rationale: string;
}

export interface AdaptiveVerifierAgent {
  generateQuestions(
    candidate: MatchCandidate,
    confidentialEvidence: ConfidentialEvidenceRecord,
    ctx: AgentExecutionContext,
  ): Promise<VerificationQuestion[]>;

  evaluateAnswers(
    challenge: VerificationChallenge,
    confidentialEvidence: ConfidentialEvidenceRecord,
    submissions: VerificationAnswerSubmission[],
    ctx: AgentExecutionContext,
  ): Promise<VerificationJudgment>;
}
