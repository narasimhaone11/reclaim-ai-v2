import type { Report } from '../../shared/types/domain.ts';

export interface InvestigationTriggerResult {
  triggered: boolean;
  status: 'pending_gemini_pipeline' | 'queued';
  reportId: string;
}

export interface InvestigationTriggerBoundary {
  onReportPersisted(report: Report): Promise<InvestigationTriggerResult>;
}

/**
 * Integration boundary invoked strictly AFTER a report is persisted in Firestore.
 * Phases 3-4 will plug the Gemini Multimodal Extraction Agent and matching engine here.
 */
export class PendingGeminiTriggerBoundary implements InvestigationTriggerBoundary {
  public async onReportPersisted(report: Report): Promise<InvestigationTriggerResult> {
    return {
      triggered: false,
      status: 'pending_gemini_pipeline',
      reportId: report.id,
    };
  }
}
