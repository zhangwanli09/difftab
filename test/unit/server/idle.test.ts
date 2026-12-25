import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  createIdleWatchdog,
  IDLE_ENV,
  IDLE_EXIT_MS,
  IdleConfigError,
  resolveIdleMs,
} from '../../../src/server/http/idle.ts';

describe('resolveIdleMs', () => {
  test('默认是 45 秒', () => {
    expect(resolveIdleMs({})).toBe(IDLE_EXIT_MS);
    expect(IDLE_EXIT_MS).toBe(45_000);
  });

  test('内部环境变量能覆盖', () => {
    expect(resolveIdleMs({ [IDLE_ENV]: '800' })).toBe(800);
  });

  test('取值不合法即抛，不退回默认的 45s', () => {
    for (const raw of ['abc', '0', '-5', 'NaN', '1e999x']) {
      expect(() => resolveIdleMs({ [IDLE_ENV]: raw }), raw).toThrow(IdleConfigError);
    }
  });
});

describe('createIdleWatchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(idleMs = 1000) {
    const state = { clients: 0, idled: 0 };
    const watchdog = createIdleWatchdog({
      idleMs,
      hasClients: () => state.clients > 0,
      onIdle: () => {
        state.idled += 1;
      },
    });
    return { state, watchdog };
  }

  test('没有客户端时，宽限期走满就喊一声', () => {
    const { state, watchdog } = setup();
    watchdog.touch();

    vi.advanceTimersByTime(999);
    expect(state.idled).toBe(0);
    vi.advanceTimersByTime(1);
    expect(state.idled).toBe(1);
  });

  test('有客户端时压根不计时', () => {
    const { state, watchdog } = setup();
    state.clients = 1;
    watchdog.touch();

    vi.advanceTimersByTime(10_000);
    expect(state.idled).toBe(0);
  });

  test('多标签：关掉其中一个不退出，全部关掉才开始计时', () => {
    const { state, watchdog } = setup();
    state.clients = 2;
    watchdog.touch();

    state.clients = 1;
    watchdog.touch();
    vi.advanceTimersByTime(10_000);
    expect(state.idled).toBe(0);

    state.clients = 0;
    watchdog.touch();
    vi.advanceTimersByTime(1000);
    expect(state.idled).toBe(1);
  });

  test('每次 touch 都重新起一个完整的宽限期', () => {
    const { state, watchdog } = setup();
    watchdog.touch();
    vi.advanceTimersByTime(900);
    watchdog.touch();
    vi.advanceTimersByTime(900);
    expect(state.idled).toBe(0);

    vi.advanceTimersByTime(100);
    expect(state.idled).toBe(1);
  });

  test('到点那一刻已经有客户端了就不退——排队与执行之间隔着一整圈事件循环', () => {
    const { state, watchdog } = setup();
    watchdog.touch();
    state.clients = 1;
    vi.advanceTimersByTime(5000);
    expect(state.idled).toBe(0);
  });

  test('stop() 之后既不触发已排的，也不再起新的', () => {
    const { state, watchdog } = setup();
    watchdog.touch();
    watchdog.stop();

    watchdog.touch();
    vi.advanceTimersByTime(10_000);
    expect(state.idled).toBe(0);
  });

  test('只喊一声就完了——之后不再自己续期', () => {
    const { state, watchdog } = setup();
    watchdog.touch();
    vi.advanceTimersByTime(10_000);
    expect(state.idled).toBe(1);
  });
});
