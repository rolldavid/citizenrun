import { afterEach, describe, expect, it, vi } from 'vitest';

import entry from '../../index.ts?raw';

/** Loads zod fresh, with a `Function` that counts the times it is called as a constructor. */
async function probes(before: () => Promise<unknown>): Promise<number> {
  vi.resetModules();
  Reflect.deleteProperty(globalThis, '__zod_globalConfig');
  const compile = vi.fn();
  vi.stubGlobal(
    'Function',
    new Proxy(Function, {
      construct: (target, args, newTarget): object => {
        compile();
        return Reflect.construct(target, args, newTarget) as object;
      },
    }),
  );
  await before();
  const { z } = await import('zod');
  expect(z.object({ id: z.string() }).parse({ id: 'a' })).toEqual({ id: 'a' });
  return compile.mock.calls.length;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('zod-config', () => {
  it('zod compiles nothing once the entry has set it up', async () => {
    expect(await probes(() => Promise.resolve())).toBeGreaterThan(0);
    expect(await probes(() => import('./zod-config'))).toBe(0);
  });

  it('the entry loads it before the router', () => {
    const imports = [...entry.matchAll(/^import '([^']+)';$/gm)].map((match) => match[1]);
    expect(imports).toContain('./src/lib/zod-config');
    expect(imports.at(-1)).toBe('expo-router/entry');
  });
});
