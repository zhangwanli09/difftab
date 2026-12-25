import { computed, type ReadonlySignal, type Signal, signal } from '@preact/signals';

export type DiffOutputFormat = 'side-by-side' | 'line-by-line';

export const SIDE_BY_SIDE_MIN_WIDTH = 1024;

const autoFormatOf = (width: ReadonlySignal<number>): DiffOutputFormat =>
  width.value < SIDE_BY_SIDE_MIN_WIDTH ? 'line-by-line' : 'side-by-side';

export const diffFormatOverride = signal<DiffOutputFormat | null>(null);

export const outputFormatOf = (width: ReadonlySignal<number>): ReadonlySignal<DiffOutputFormat> =>
  computed(() => diffFormatOverride.value ?? autoFormatOf(width));

export function toggleDiffOutputFormat(format: ReadonlySignal<DiffOutputFormat>): void {
  diffFormatOverride.value = format.value === 'side-by-side' ? 'line-by-line' : 'side-by-side';
}

export function observeDiffPanel(panel: HTMLElement, width: Signal<number>): () => void {
  const observer = new ResizeObserver((entries) => {
    const size = entries[0]?.borderBoxSize[0];
    if (size !== undefined) width.value = size.inlineSize;
  });
  observer.observe(panel, { box: 'border-box' });
  return () => observer.disconnect();
}
