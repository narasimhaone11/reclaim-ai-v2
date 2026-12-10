import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  statusNote?: string;
  action?: ReactNode;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  statusNote,
  action,
}: EmptyStateProps) {
  return (
    <div className="rounded-xl border border-dashed border-[#CBD7D3] bg-white px-6 py-10 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-[#DCE4E1] bg-[#F7F9F8] text-[#087F73]">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-base font-semibold text-[#102421]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[#4A615D]">
        {description}
      </p>
      {statusNote ? (
        <p className="mt-3 font-mono text-xs text-[#9A5204]">{statusNote}</p>
      ) : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
