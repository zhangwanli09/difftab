import type { ReadonlySignal } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { type SashName, sashDragging } from '../state/sidebar';

export type SashAxis = 'x' | 'y';

const SHELL_STYLE: Record<SashAxis, JSX.CSSProperties> = {
  x: { top: 0, bottom: 0, right: '-2px', width: '4px', cursor: 'col-resize', touchAction: 'none' },
  y: { left: 0, right: 0, top: '-2px', height: '4px', cursor: 'row-resize', touchAction: 'none' },
};

const GRIP_BASE: JSX.CSSProperties = {
  background: 'var(--color-description-foreground)',
  transition: 'opacity 200ms',
};
const GRIP_STYLE: Record<SashAxis, JSX.CSSProperties> = {
  x: { ...GRIP_BASE, top: 0, bottom: 0, left: '1px', right: 0, height: '32px', margin: 'auto 0' },
  y: { ...GRIP_BASE, left: 0, right: 0, top: '1px', bottom: 0, width: '32px', margin: '0 auto' },
};

export const percentOfGrandparent =
  (axis: SashAxis) =>
  (el: HTMLElement): number => {
    const rect = el.parentElement?.parentElement?.getBoundingClientRect();
    return 100 / ((axis === 'x' ? rect?.width : rect?.height) ?? 0);
  };

const KEYS: Record<SashAxis, readonly [string, string]> = {
  x: ['ArrowLeft', 'ArrowRight'],
  y: ['ArrowUp', 'ArrowDown'],
};

export function Sash({
  name,
  axis,
  label,
  value,
  min,
  max,
  step,
  initial,
  current,
  unitsPerPx,
  set,
}: {
  name: SashName;
  axis: SashAxis;
  label: string;
  value: ReadonlySignal<number>;
  min: number;
  max: number;
  step: number;
  initial: number;
  current: () => number;
  unitsPerPx: (el: HTMLElement) => number;
  set: (next: number) => void;
}) {
  const drag = useRef<{ at: number; value: number; scale: number } | null>(null);
  const coordinate = (event: PointerEvent) => (axis === 'x' ? event.clientX : event.clientY);

  const end = () => {
    drag.current = null;
    sashDragging.value = null;
  };

  useEffect(
    () => () => {
      if (drag.current !== null) end();
    },
    [],
  );

  return (
    // biome-ignore lint/a11y/useSemanticElements: <hr> 不能获得焦点、也不接受指针拖动；可聚焦的 separator 只能这样写
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      class="group absolute z-10 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus-border"
      style={SHELL_STYLE[axis]}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          at: coordinate(event),
          value: current(),
          scale: unitsPerPx(event.currentTarget),
        };
        sashDragging.value = { name, axis };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start === null || !Number.isFinite(start.scale)) return;
        set(start.value + (coordinate(event) - start.at) * start.scale);
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
      onDblClick={() => set(initial)}
      onKeyDown={(event) => {
        const [less, more] = KEYS[axis];
        const next =
          event.key === less
            ? current() - step
            : event.key === more
              ? current() + step
              : event.key === 'Home'
                ? min
                : event.key === 'End'
                  ? max
                  : null;
        if (next === null) return;
        event.preventDefault();
        set(next);
      }}
    >
      <span
        class={`absolute rounded-full ${sashDragging.value?.name === name ? '' : 'opacity-0 group-hover:opacity-100'}`}
        style={GRIP_STYLE[axis]}
      />
    </div>
  );
}
