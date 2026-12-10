import type { AppRouteId } from '../../shared/types/navigation.ts';
import { FoundItemFlow } from './FoundItemFlow.tsx';

interface ReportFoundPageProps {
  onNavigate: (route: AppRouteId) => void;
  onReportCreated: () => void;
}

export function ReportFoundPage({
  onNavigate,
  onReportCreated,
}: ReportFoundPageProps) {
  return <FoundItemFlow onNavigate={onNavigate} onReportCreated={onReportCreated} />;
}
