import type { AppRouteId } from '../../shared/types/navigation.ts';
import { LostItemFlow } from './LostItemFlow.tsx';

interface ReportLostPageProps {
  onNavigate: (route: AppRouteId) => void;
  onReportCreated: () => void;
}

export function ReportLostPage({
  onNavigate,
  onReportCreated,
}: ReportLostPageProps) {
  return <LostItemFlow onNavigate={onNavigate} onReportCreated={onReportCreated} />;
}
