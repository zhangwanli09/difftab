import {
  SPLIT_DEFAULT_PERCENT,
  SPLIT_MAX_PERCENT,
  SPLIT_MIN_PERCENT,
  setSplitPercent,
  splitPercent,
} from '../state/sidebar';
import { percentOfGrandparent, Sash } from './Sash';

const KEY_STEP = 2;

const currentPercent = () => splitPercent.peek();

const percentPerPx = percentOfGrandparent('x');

export function EditorSplitSash() {
  return (
    <Sash
      name="split"
      axis="x"
      label="Resize editor groups"
      value={splitPercent}
      min={SPLIT_MIN_PERCENT}
      max={SPLIT_MAX_PERCENT}
      step={KEY_STEP}
      initial={SPLIT_DEFAULT_PERCENT}
      current={currentPercent}
      unitsPerPx={percentPerPx}
      set={setSplitPercent}
    />
  );
}
