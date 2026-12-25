import { type ComponentChildren, Fragment } from 'preact';
import { SHORTCUTS, shortcutKeys } from '../state/shortcuts';

export function SidebarPlaceholder({ children }: { children: ComponentChildren }) {
  return (
    <p class="flex h-full items-center justify-center px-3 text-center text-description-foreground">
      {children}
    </p>
  );
}

export function PanelEmptyState() {
  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-auto p-4 text-sm text-description-foreground">
      <dl class="m-auto grid grid-cols-[auto_auto] items-center gap-x-8 gap-y-2">
        {Object.values(SHORTCUTS).map((shortcut) => (
          <Fragment key={shortcut.label}>
            <dt>{shortcut.label}</dt>
            <dd aria-hidden="true" class="flex justify-end gap-1">
              {shortcutKeys(shortcut).map((key) => (
                <kbd
                  key={key}
                  class="min-w-5 rounded border border-keybinding-label-border border-b-keybinding-label-bottom-border bg-keybinding-label-background px-1 text-center font-sans text-xs"
                >
                  {key}
                </kbd>
              ))}
            </dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}
