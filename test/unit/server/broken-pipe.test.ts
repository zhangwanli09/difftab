import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { ignoreBrokenPipe } from '../../../src/server/main.ts';

function errnoError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`write ${code}`), { code, syscall: 'write' });
}

function guarded(): PassThrough {
  const stream = new PassThrough();
  ignoreBrokenPipe(stream);
  return stream;
}

test.each(['EPIPE', 'ECONNRESET', 'ENOTCONN'])('%s 是读端走了，咽掉不崩', (code) => {
  expect(() => guarded().emit('error', errnoError(code))).not.toThrow();
});

test.each([errnoError('EACCES'), new Error('boom')])(
  '别的错误照旧抛——那是真出事了，不该借这条路一起被吞掉：%s',
  (cause) => {
    expect(() => guarded().emit('error', cause)).toThrow(cause);
  },
);
