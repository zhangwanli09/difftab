import { useSignal } from '@preact/signals';
import { Check, ChevronRight, Copy } from 'lucide-preact';
import { type ComponentChildren, type JSX, type Ref, toChildArray } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { local } from '../state/workspaces';
import { Icon } from './Icon';
import { IconButton } from './IconButton';

export const SELECTED = 'bg-list-active-selection-background text-list-active-selection-foreground';

export const ROW_BASE =
  'flex w-full gap-1.5 pr-3 text-left focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border';

const INDENT_PX = 12;

export const CHEVRON_PX = 12;

export const indent = (depth: number) => ({ paddingLeft: `${(depth + 1) * INDENT_PX}px` });

export const TREE_SCOPE = 'group/tree';

export const INDENT_GUIDE =
  'relative after:pointer-events-none after:absolute after:inset-y-0 after:left-[var(--guide-x,0)] after:w-px after:bg-tree-inactive-indent-guides-stroke after:opacity-0 group-hover/tree:after:opacity-100 pointer-coarse:after:opacity-100';

export function TreeLevelList({ depth, children }: { depth: number; children: ComponentChildren }) {
  const guided = depth > 0;
  return (
    <ul
      class={guided ? INDENT_GUIDE : undefined}
      style={guided ? { '--guide-x': `${depth * INDENT_PX + CHEVRON_PX / 2}px` } : undefined}
    >
      {children}
    </ul>
  );
}

export function ExpandChevron({ expanded }: { expanded: boolean }) {
  return (
    <Icon icon={ChevronRight} size={CHEVRON_PX} class={`shrink-0 ${expanded ? 'rotate-90' : ''}`} />
  );
}

export function ChevronPlaceholder() {
  return <span class="w-3 shrink-0" />;
}

export function PlaceholderRow({ text, depth }: { text: string; depth: number }) {
  return (
    <li class={`${ROW_BASE} text-description-foreground`} style={indent(depth)} title={text}>
      <ChevronPlaceholder />
      <span class="min-w-0 truncate">{text}</span>
    </li>
  );
}

export const REVEAL = 'hidden group-hover:flex group-has-focus-visible:flex pointer-coarse:flex';

export const ROW_GROUP = 'group relative hover:bg-list-hover-background';

export const ACTION_SHELL = `${REVEAL} absolute inset-y-0 items-center [&>*]:opacity-75 [&>*:hover]:opacity-100 [&>*:focus-visible]:opacity-100`;

export const SHELL_AFTER_BADGE = 'right-9.5';
export const SHELL_AT_EDGE = 'right-3';

const SPACER_WIDTH = ['', 'w-5', 'w-10'];

export const STATUS_WIDTH = 'w-5';

export function TreeRow({
  actions,
  badge,
  sublevel,
  buttonRef = null,
  children,
  ...button
}: {
  actions: ComponentChildren;
  buttonRef?: Ref<HTMLButtonElement>;
  badge?: ComponentChildren;
  sublevel?: ComponentChildren;
  children: ComponentChildren;
} & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'children'>) {
  const list = toChildArray(actions);
  const anchor = badge ? SHELL_AFTER_BADGE : SHELL_AT_EDGE;
  return (
    <li>
      <div class={ROW_GROUP}>
        <button type="button" ref={buttonRef} {...button}>
          {children}
          {list.length > 0 && <span class={`${REVEAL} shrink-0 ${SPACER_WIDTH[list.length]}`} />}
          {badge}
        </button>
        <span class={`${ACTION_SHELL} ${anchor}`}>{list}</span>
      </div>
      {sublevel}
    </li>
  );
}

const COPIED_MS = 1500;

export function useCopied() {
  const copied = useSignal<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = (text: string) =>
    new Promise<void>((resolve) => resolve(navigator.clipboard.writeText(text))).then(
      () => {
        copied.value = text;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          copied.value = null;
        }, COPIED_MS);
      },
      () => {},
    );
  return { copied, copy };
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { copied, copy } = useCopied();
  const done = copied.value !== null;
  return (
    <IconButton
      icon={done ? Check : Copy}
      label={done ? 'Copied' : label}
      onClick={() => copy(text)}
    />
  );
}

export function CopyPathButton({ path }: { path: string }) {
  return <CopyButton text={local(path)} label="Copy path" />;
}
