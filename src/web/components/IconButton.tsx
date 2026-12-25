import type { LucideIcon } from 'lucide-preact';
import type { Ref } from 'preact';
import { useMemo } from 'preact/hooks';
import { type Shortcut, withShortcut } from '../state/shortcuts';
import { Icon } from './Icon';

export const ICON_BUTTON_SHELL =
  'shrink-0 rounded-sm p-0.5 focus-visible:outline-2 focus-visible:outline-focus-border';

export function IconButton({
  icon,
  label,
  shortcut,
  popup = false,
  buttonRef = null,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  shortcut?: Shortcut;
  popup?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onClick: () => void;
}) {
  const glyph = useMemo(() => <Icon icon={icon} />, [icon]);
  return (
    <button
      type="button"
      ref={buttonRef}
      onClick={onClick}
      class={`${ICON_BUTTON_SHELL} text-description-foreground hover:bg-toolbar-hover-background`}
      title={withShortcut(label, shortcut)}
      aria-label={label}
      aria-haspopup={popup ? 'dialog' : undefined}
    >
      {glyph}
    </button>
  );
}
