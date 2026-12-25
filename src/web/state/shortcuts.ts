import { splitActiveEditor } from './editors';
import { quickOpenVisible } from './quick-open';
import { focusSearch } from './search';
import { activeTab } from './store';

export const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export interface Shortcut {
  label: string;
  key: string;
  shift?: boolean;
}

export const SHORTCUTS = {
  goToFile: { label: 'Go to File', key: 'P' },
  search: { label: 'Search', key: 'F', shift: true },
  splitEditor: { label: 'Split Editor', key: '\\' },
} as const satisfies Record<string, Shortcut>;

export function shortcutKeys({ key, shift = false }: Shortcut, mac = IS_MAC): string[] {
  return mac ? [...(shift ? ['⇧'] : []), '⌘', key] : ['Ctrl', ...(shift ? ['Shift'] : []), key];
}

export function withShortcut(label: string, shortcut?: Shortcut, mac = IS_MAC): string {
  if (shortcut === undefined) return label;
  return `${label} (${shortcutKeys(shortcut, mac).join(mac ? '' : '+')})`;
}

const matches = (event: KeyboardEvent, { key, shift = false }: Shortcut): boolean =>
  event.key.toLowerCase() === key.toLowerCase() && event.shiftKey === shift;

export function handleGlobalKey(event: KeyboardEvent, mac = IS_MAC): void {
  const mod = mac ? event.metaKey : event.ctrlKey;
  if (!mod || event.altKey) return;
  if (matches(event, SHORTCUTS.goToFile)) {
    event.preventDefault();
    quickOpenVisible.value = true;
  } else if (matches(event, SHORTCUTS.search)) {
    event.preventDefault();
    quickOpenVisible.value = false;
    activeTab.value = 'search';
    focusSearch();
  } else if (matches(event, SHORTCUTS.splitEditor)) {
    event.preventDefault();
    if (!event.repeat && !quickOpenVisible.value) splitActiveEditor();
  }
}
