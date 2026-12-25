import { computed, effect, type ReadonlySignal, signal } from '@preact/signals';
import { readStorage, writeStorage } from './storage';

export const SIDEBAR_DEFAULT_WIDTH = 320;

export const SIDEBAR_MIN_WIDTH = 200;

export const SIDEBAR_MAX_WIDTH = 960;

const PANEL_MIN_WIDTH = 320;

export const sidebarWidth = signal(SIDEBAR_DEFAULT_WIDTH);

export function setSidebarWidth(width: number): void {
  sidebarWidth.value = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export const sidebarStyle = computed(
  () =>
    `width:${sidebarWidth.value}px;min-width:${SIDEBAR_MIN_WIDTH}px;max-width:min(${SIDEBAR_MAX_WIDTH}px,calc(100vw - ${PANEL_MIN_WIDTH}px))`,
);

export function shownSidebarWidth(): number {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(sidebarWidth.peek(), window.innerWidth - PANEL_MIN_WIDTH),
  );
}

export type SashName = 'sidebar' | 'pane' | 'split';

export const sashDragging = signal<{ readonly name: SashName; readonly axis: 'x' | 'y' } | null>(
  null,
);

export const dragStyle = computed(() => {
  const dragging = sashDragging.value;
  return dragging === null
    ? ''
    : `cursor:${dragging.axis === 'x' ? 'col' : 'row'}-resize;user-select:none`;
});

export const changesCollapsed = signal(false);
export const historyCollapsed = signal(false);

export const PANE_DEFAULT_PERCENT = 50;
export const PANE_MIN_PERCENT = 15;
export const PANE_MAX_PERCENT = 85;

export const panePercent = signal(PANE_DEFAULT_PERCENT);

const clampPercent = (percent: number, min: number, max: number): number =>
  Math.round(Math.min(max, Math.max(min, percent)) * 10) / 10;

export function setPanePercent(percent: number): void {
  panePercent.value = clampPercent(percent, PANE_MIN_PERCENT, PANE_MAX_PERCENT);
}

export const paneStyle = computed(() => `flex:0 0 ${panePercent.value}%`);

export const SPLIT_DEFAULT_PERCENT = 50;
export const SPLIT_MIN_PERCENT = 20;
export const SPLIT_MAX_PERCENT = 80;

export const splitPercent = signal(SPLIT_DEFAULT_PERCENT);

export function setSplitPercent(percent: number): void {
  splitPercent.value = clampPercent(percent, SPLIT_MIN_PERCENT, SPLIT_MAX_PERCENT);
}

export const splitStyle = computed(() => `flex:0 0 ${splitPercent.value}%`);

const PERSISTED: readonly {
  readonly key: string;
  readonly value: ReadonlySignal<number>;
  readonly set: (value: number) => void;
}[] = [
  { key: 'difftab:sidebar-width', value: sidebarWidth, set: setSidebarWidth },
  { key: 'difftab:pane-percent', value: panePercent, set: setPanePercent },
  { key: 'difftab:split-percent', value: splitPercent, set: setSplitPercent },
];

function readStored(key: string): number | null {
  const raw = readStorage(key);
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function syncPanelSizes(): () => void {
  const entries = PERSISTED.map((entry) => {
    const stored = readStored(entry.key);
    if (stored !== null) entry.set(stored);
    return { ...entry, last: entry.value.peek() };
  });

  return effect(() => {
    if (sashDragging.value !== null) return;
    for (const entry of entries) {
      const current = entry.value.value;
      if (current !== entry.last && writeStorage(entry.key, String(current))) entry.last = current;
    }
  });
}
