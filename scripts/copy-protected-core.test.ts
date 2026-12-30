import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTECTED_CORE_FILES, PROTECTED_CORE_URL_BASE } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { copyProtectedCore, protectedCoreProblems } from './copy-protected-core.ts';

const SOURCE = join(import.meta.dirname, '..', 'vendor/protected-core-web');
const made: string[] = [];
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'protected-core-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('the files that encrypt private messages on the web', () => {
  it('are the ones of their checksums, in the folder that is named after them', () => {
    expect(protectedCoreProblems(SOURCE, PROTECTED_CORE_URL_BASE)).toEqual([]);
    expect(readdirSync(SOURCE).sort()).toEqual(['SHA256SUMS', ...PROTECTED_CORE_FILES]);
    const target = folder();
    expect(copyProtectedCore(SOURCE, target)).toEqual([]);
    for (const name of PROTECTED_CORE_FILES) {
      const copy = readFileSync(join(target, PROTECTED_CORE_URL_BASE, name));
      expect(copy.equals(readFileSync(join(SOURCE, name))), name).toBe(true);
    }
  });

  it('are not copied when one of them is another file, or new ones would lie in the old folder', () => {
    const [changed, target] = [folder(), folder()];
    cpSync(SOURCE, changed, { recursive: true });
    writeFileSync(join(changed, 'worker.mjs'), 'export {};');
    expect(copyProtectedCore(changed, target)).toEqual([
      'worker.mjs is not the file of the checksum',
    ]);
    expect(readdirSync(target)).toEqual([]);
    expect(protectedCoreProblems(SOURCE, '/protected-core/0000000000000000')).toHaveLength(1);
    expect(protectedCoreProblems(folder(), PROTECTED_CORE_URL_BASE)).toEqual([
      'SHA256SUMS is missing',
    ]);
  });
});
