import { afterEach, describe, expect, it, vi } from 'vitest';

import entry from '../../index.ts?raw';

const settings: typeof globalThis & { __zod_globalConfig?: { jitless?: boolean } } = globalThis;

/** Uses zod without its settings, with a `Function` that counts the times it is called as a constructor. */
async function probes(before: () => Promise<unknown>): Promise<number> {
  vi.resetModules();
  // zod is loaded once for this file and holds this object, so it is emptied and not replaced.
  delete settings.__zod_globalConfig?.jitless;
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

  it('the entry loads it before the router, and the first layouts after both', () => {
    const imports = [...entry.matchAll(/^import '([^']+)';$/gm)].map((match) => match[1]);
    // The layouts are read after the router, whose start-up they rely on. A layout that comes by
    // itself holds the page behind it back by React's 300 ms after a placeholder.
    expect(imports.slice(imports.indexOf('./src/lib/zod-config'))).toEqual([
      './src/lib/zod-config',
      'expo-router/entry',
      './app/_layout',
      './app/(tabs)/_layout',
      './app/office/[slug]/_layout',
      './app/c/[slug]/_layout',
    ]);
  });
});
