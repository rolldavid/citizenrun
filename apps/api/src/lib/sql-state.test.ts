import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createPool } from '@citizenrun/db';
import { isDatabaseBusy, sqlStateOf } from './sql-state.ts';

const closers: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

async function failureOf(port: number): Promise<unknown> {
  const pool = createPool(`postgresql://nobody@127.0.0.1:${String(port)}/none`, { max: 1 });
  closers.push(() => pool.end());
  return pool.query('select 1').then(
    () => null,
    (error: unknown) => error,
  );
}

async function listen(onConnection: (end: () => void) => void): Promise<number> {
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    onConnection(() => socket.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => {
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

describe('isDatabaseBusy', () => {
  it('knows a refused connection', async () => {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    const error = await failureOf(port);
    expect(error).toBeInstanceOf(Error);
    expect(isDatabaseBusy(new Error('Failed query', { cause: error }))).toBe(true);
  });

  it('knows a connection that the server drops', async () => {
    const error = await failureOf(
      await listen((end) => {
        end();
      }),
    );
    expect(error).toBeInstanceOf(Error);
    expect(isDatabaseBusy(new Error('Failed query', { cause: error }))).toBe(true);
  });

  it('leaves every other error alone', () => {
    expect(isDatabaseBusy(new Error('something else'))).toBe(false);
    expect(isDatabaseBusy(Object.assign(new Error('duplicate'), { code: '23505' }))).toBe(false);
    expect(isDatabaseBusy(null)).toBe(false);
    expect(sqlStateOf(Object.assign(new Error('duplicate'), { code: '23505' }))).toBe('23505');
  });
});
