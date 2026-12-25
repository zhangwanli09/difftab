import type { ComponentChildren } from 'preact';

export function Badge({
  tone,
  title,
  children,
}: {
  tone: string;
  title: string;
  children: ComponentChildren;
}) {
  return (
    <span
      class={`shrink-0 rounded-sm bg-warning-background px-1.5 py-0.5 text-xs ${tone}`}
      title={title}
    >
      {children}
    </span>
  );
}
