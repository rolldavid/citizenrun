import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

const APP = join(repoRoot(), 'apps/mobile');

/** Uses zod in a process of its own, as the app does, and answers how often it compiled a function. */
function compiles(before: string): number {
  const program = `
    ${before}
    let count = 0;
    globalThis.Function = new Proxy(Function, {
      construct: (target, args) => { count += 1; return Reflect.construct(target, args); },
    });
    const { z } = await import('zod');
    z.object({ id: z.string() }).parse({ id: 'a' });
    process.stdout.write(String(count));
  `;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', program], {
    cwd: APP,
    encoding: 'utf8',
  });
  return Number(out);
}

it('zod takes the settings the app wrote before zod was loaded', () => {
  expect(compiles('')).toBeGreaterThan(0);
  expect(compiles("await import('./src/lib/zod-config.ts');")).toBe(0);
});
