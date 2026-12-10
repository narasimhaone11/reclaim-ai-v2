import type { ReactNode } from 'react';

interface PageHeaderProps {
  kicker?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}

export function PageHeader({
  kicker,
  title,
  description,
  actions,
}: PageHeaderProps) {
  return (
    <div className="flex flex-col gap-4 border-b border-[#DCE4E1] pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl space-y-1.5">
        {kicker ? (
          <p className="text-xs font-medium text-[#4A615D]">{kicker}</p>
        ) : null}
        <h1 className="text-2xl font-bold tracking-tight text-[#102421] sm:text-3xl text-balance">
          {title}
        </h1>
        <p className="text-sm leading-relaxed text-[#4A615D]">{description}</p>
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-3 shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}
