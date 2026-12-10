import type { ReactNode } from 'react';

interface SectionCardProps {
  children: ReactNode;
  className?: string;
  as?: 'section' | 'article' | 'div';
}

export function SectionCard({
  children,
  className = '',
  as: Tag = 'section',
}: SectionCardProps) {
  return (
    <Tag
      className={`rounded-xl border border-[#DCE4E1] bg-white p-6 ${className}`.trim()}
    >
      {children}
    </Tag>
  );
}
