import { type LucideIcon, Monitor, Moon, Sun } from 'lucide-preact';
import { cycleTheme, type ThemePreference, themePreference } from '../state/theme';
import { IconButton } from './IconButton';

const MODES: Record<ThemePreference, { label: string; icon: LucideIcon }> = {
  system: { label: 'Follow system', icon: Monitor },
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
};

export function ThemeToggle() {
  const { label, icon } = MODES[themePreference.value];
  return <IconButton icon={icon} label={label} onClick={cycleTheme} />;
}
