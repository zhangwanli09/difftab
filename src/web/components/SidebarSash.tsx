import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  setSidebarWidth,
  shownSidebarWidth,
  sidebarWidth,
} from '../state/sidebar';
import { Sash } from './Sash';

const KEY_STEP = 16;

const onePx = () => 1;

export function SidebarSash() {
  return (
    <Sash
      name="sidebar"
      axis="x"
      label="Resize sidebar"
      value={sidebarWidth}
      min={SIDEBAR_MIN_WIDTH}
      max={SIDEBAR_MAX_WIDTH}
      step={KEY_STEP}
      initial={SIDEBAR_DEFAULT_WIDTH}
      current={shownSidebarWidth}
      unitsPerPx={onePx}
      set={setSidebarWidth}
    />
  );
}
