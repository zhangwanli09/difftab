import type { LucideIcon } from 'lucide-preact';
import { Icon } from './Icon';
import { ICON_BUTTON_SHELL } from './IconButton';

export function Toggle({
  icon,
  label,
  pressed,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onClick}
      class={`mr-0.5 ${ICON_BUTTON_SHELL} ${
        pressed
          ? 'bg-list-active-selection-background text-editor-foreground'
          : 'text-description-foreground hover:bg-toolbar-hover-background'
      }`}
    >
      <Icon icon={icon} />
    </button>
  );
}
