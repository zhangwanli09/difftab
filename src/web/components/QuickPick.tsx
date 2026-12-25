import { useComputed, useSignal } from '@preact/signals';
import { Component, type ComponentType, type RefObject } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { SELECTED } from './tree-row';

export const MAX_SHOWN = 200;

export interface RowProps<T, C> {
  item: T;
  first: boolean;
  context: C;
}

export interface QuickPickProps<T, C> {
  idPrefix: string;
  label: string;
  inputLabel: string;
  placeholder: string;
  anchor: RefObject<HTMLElement>;
  match: (query: string) => readonly T[];
  keyOf: (item: T) => string;
  Row: ComponentType<RowProps<T, C>>;
  groupOf?: (item: T) => string;
  context: C;
  status: string | null;
  noMatch: (query: string) => string;
  onPick: (item: T) => void;
  onClose: () => void;
}

export function QuickPick<T, C>({
  idPrefix,
  label,
  inputLabel,
  placeholder,
  anchor,
  match,
  keyOf,
  Row,
  groupOf,
  context,
  status,
  noMatch,
  onPick,
  onClose,
}: QuickPickProps<T, C>) {
  const query = useSignal('');
  const active = useSignal(0);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const optionId = (index: number) => `${idPrefix}-option-${index}`;
  const listboxId = `${idPrefix}-listbox`;

  useEffect(() => {
    input.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (dialog.current?.contains(target) || anchor.current?.contains(target)) return;
      close.current();
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [anchor]);

  const matches = useComputed(() => match(query.value)).value;
  const shown = matches.slice(0, MAX_SHOWN);
  const activeIndex = Math.min(active.value, Math.max(shown.length - 1, 0));

  useEffect(() => {
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const pick = (item: T | undefined) => {
    if (item === undefined) return;
    onClose();
    onPick(item);
  };
  const latestPick = useRef(pick);
  latestPick.current = pick;
  const pickRow = useCallback((item: unknown) => latestPick.current(item as T), []);
  const hoverRow = useCallback(
    (index: number) => {
      if (active.value !== index) active.value = index;
    },
    [active],
  );
  const latestKeyDown = useRef<(event: KeyboardEvent) => void>(() => {});
  const keyDownRow = useCallback((event: KeyboardEvent) => latestKeyDown.current(event), []);

  const onKeyDown = (event: KeyboardEvent) => {
    const count = shown.length;
    const current = Math.min(active.value, count - 1);
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(shown[current]);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      active.value = (current + step + count) % count;
    }
  };
  latestKeyDown.current = onKeyDown;

  const message = status ?? (shown.length === 0 ? noMatch(query.value) : null);

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-label={label}
      class="fixed top-2 left-1/2 z-50 flex w-150 max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col rounded-md border border-panel-border bg-side-bar-background p-1 text-sm shadow-lg"
    >
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={listboxId}
        aria-activedescendant={shown.length > 0 ? optionId(activeIndex) : undefined}
        aria-label={inputLabel}
        placeholder={placeholder}
        spellcheck={false}
        autocomplete="off"
        value={query.value}
        onInput={(event) => {
          query.value = event.currentTarget.value;
          active.value = 0;
        }}
        onKeyDown={onKeyDown}
        class="mb-1 rounded-sm border border-panel-border bg-editor-background px-2 py-1 outline-none"
      />
      {message !== null && <p class="px-2 py-1 text-description-foreground">{message}</p>}
      <div id={listboxId} role="listbox" class="relative max-h-110 overflow-auto">
        {shown.map((item, index) => {
          const previous = shown[index - 1];
          const first =
            groupOf !== undefined &&
            (previous === undefined || groupOf(previous) !== groupOf(item));
          return (
            <Option
              key={keyOf(item)}
              id={optionId(index)}
              item={item}
              index={index}
              selected={index === activeIndex}
              first={first}
              context={context}
              Row={Row as ComponentType<RowProps<unknown, unknown>>}
              onHover={hoverRow}
              onPick={pickRow}
              onKeyDown={keyDownRow}
            />
          );
        })}
      </div>
      {matches.length > shown.length && (
        <p class="px-2 py-1 text-xs text-description-foreground">
          {matches.length - shown.length} more — type to filter
        </p>
      )}
    </div>
  );
}

interface OptionProps {
  id: string;
  item: unknown;
  index: number;
  selected: boolean;
  first: boolean;
  context: unknown;
  Row: ComponentType<RowProps<unknown, unknown>>;
  onHover: (index: number) => void;
  onPick: (item: unknown) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

class Option extends Component<OptionProps> {
  override shouldComponentUpdate(next: OptionProps): boolean {
    const keys = Object.keys(next) as (keyof OptionProps)[];
    return keys.some((key) => next[key] !== this.props[key]);
  }

  override render() {
    const { id, item, index, selected, first, context, Row, onHover, onPick, onKeyDown } =
      this.props;
    return (
      <div
        id={id}
        role="option"
        tabIndex={-1}
        aria-selected={selected}
        class={`cursor-pointer rounded-sm px-2 py-0.5 ${selected ? SELECTED : ''} ${first && index > 0 ? 'mt-1 border-t border-panel-border' : ''}`}
        onMouseMove={() => onHover(index)}
        onClick={() => onPick(item)}
        onKeyDown={onKeyDown}
      >
        <Row item={item} first={first} context={context} />
      </div>
    );
  }
}
