import { signal } from '@preact/signals';
import { beforeEach, describe, expect, it } from 'vitest';
import { activeGroup } from '../../../src/web/state/editors';
import {
  diffFormatOverride,
  outputFormatOf,
  SIDE_BY_SIDE_MIN_WIDTH,
  toggleDiffOutputFormat,
} from '../../../src/web/state/layout';

beforeEach(() => {
  activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH;
  diffFormatOverride.value = null;
});

describe('formatOf', () => {
  it('窄于阈值走逐行', () => {
    activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH - 1;
    expect(activeGroup.value.format.value).toBe('line-by-line');

    activeGroup.value.width.value = 320;
    expect(activeGroup.value.format.value).toBe('line-by-line');
  });

  it('阈值本身及以上走并排——边界归并排那一侧', () => {
    activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH;
    expect(activeGroup.value.format.value).toBe('side-by-side');

    activeGroup.value.width.value = SIDE_BY_SIDE_MIN_WIDTH + 1;
    expect(activeGroup.value.format.value).toBe('side-by-side');
  });

  it('同一侧内改宽度不改版式——computed 自己去重，拖窗口不会每像素重画一次', () => {
    activeGroup.value.width.value = 1400;
    const first = activeGroup.value.format.value;

    let notifications = 0;
    const stop = activeGroup.value.format.subscribe(() => {
      notifications += 1;
    });
    notifications = 0;

    for (const width of [1399, 1300, 1200, 1100, 1024]) {
      activeGroup.value.width.value = width;
    }
    expect(activeGroup.value.format.value).toBe(first);
    expect(notifications).toBe(0);

    activeGroup.value.width.value = 1023;
    expect(notifications).toBe(1);
    expect(activeGroup.value.format.value).toBe('line-by-line');

    stop();
  });
});

describe('toggleDiffOutputFormat', () => {
  it('从宽度给的那一种翻到另一种，再点翻回来', () => {
    activeGroup.value.width.value = 1400;
    toggleDiffOutputFormat(activeGroup.value.format);
    expect(activeGroup.value.format.value).toBe('line-by-line');
    toggleDiffOutputFormat(activeGroup.value.format);
    expect(activeGroup.value.format.value).toBe('side-by-side');

    diffFormatOverride.value = null;
    activeGroup.value.width.value = 700;
    toggleDiffOutputFormat(activeGroup.value.format);
    expect(activeGroup.value.format.value).toBe('side-by-side');
  });

  it('点过之后跨阈值拖宽度也不再换版式——固定是这个开关的全部意义', () => {
    activeGroup.value.width.value = 700;
    toggleDiffOutputFormat(activeGroup.value.format);
    expect(activeGroup.value.format.value).toBe('side-by-side');

    let notifications = 0;
    const stop = activeGroup.value.format.subscribe(() => {
      notifications += 1;
    });
    notifications = 0;

    activeGroup.value.width.value = 1400;
    activeGroup.value.width.value = 320;
    expect(activeGroup.value.format.value).toBe('side-by-side');
    expect(notifications).toBe(0);
    stop();
  });
});

describe('分屏时每组各量各的', () => {
  it('两组按各自的宽度判，固定版式对两组一起生效', () => {
    const left = outputFormatOf(signal(700));
    const right = outputFormatOf(signal(1400));
    expect(left.value).toBe('line-by-line');
    expect(right.value).toBe('side-by-side');

    toggleDiffOutputFormat(left);
    expect(left.value).toBe('side-by-side');
    expect(right.value).toBe('side-by-side');
  });
});
