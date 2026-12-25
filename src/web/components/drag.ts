import type { SplitSide } from '../state/editors';

export const leftTarget = (event: DragEvent): boolean =>
  !(event.currentTarget as Node).contains(event.relatedTarget as Node | null);

export function inRightHalf(event: DragEvent, el: Element): boolean {
  const rect = el.getBoundingClientRect();
  return event.clientX > rect.left + rect.width / 2;
}

export function edgeOf(event: DragEvent, el: Element): SplitSide | null {
  const rect = el.getBoundingClientRect();
  if (event.clientX < rect.left + rect.width / 3) return 'left';
  if (event.clientX > rect.right - rect.width / 3) return 'right';
  return null;
}
