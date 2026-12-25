import { effect, signal } from '@preact/signals';
import { readStorage, writeStorage } from './storage';

export type ThemePreference = 'system' | 'light' | 'dark';

const NEXT: Record<ThemePreference, ThemePreference> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const STORAGE_KEY = 'difftab:theme';

const isStored = (value: string | null): value is 'light' | 'dark' =>
  value === 'light' || value === 'dark';

function readStored(): ThemePreference {
  const value = readStorage(STORAGE_KEY);
  return isStored(value) ? value : 'system';
}

export const themePreference = signal<ThemePreference>('system');

export function cycleTheme(): void {
  themePreference.value = NEXT[themePreference.value];
}

export function syncDocumentTheme(): () => void {
  let persisted = readStored();
  themePreference.value = persisted;

  return effect(() => {
    const preference = themePreference.value;
    const root = document.documentElement;

    if (preference === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', preference);
    }

    if (preference === persisted) return;
    if (writeStorage(STORAGE_KEY, preference === 'system' ? null : preference)) {
      persisted = preference;
    }
  });
}
