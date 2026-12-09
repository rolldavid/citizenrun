// PC12A-27 in CI: every committed audits file parses, is named by its body key, and states the
// result its verdicts give; no agent run states passed or failed.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dataDir } from '../lib/paths.ts';
import { checkAuditFolder } from './audit-check.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'audit');
const made: string[] = [];

function scratchData(files: Readonly<Record<string, string>>): string {
  const dir = mkdtempSync(join(tmpdir(), 'audits-'));
  made.push(dir);
  const audits = join(dir, 'records', 'audits');
  mkdirSync(audits, { recursive: true });
  for (const [target, fixture] of Object.entries(files)) {
    copyFileSync(join(FIXTURES, fixture), join(audits, target));
  }
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('committed audits files', () => {
  it('every committed audits file parses, states its computed result and is named by its body', () => {
    const { files, problems } = checkAuditFolder(dataDir());
    expect(problems).toEqual([]);
    const folder = join(dataDir(), 'records', 'audits');
    const onDisk = existsSync(folder)
      ? readdirSync(folder).filter((name) => !name.startsWith('.'))
      : [];
    // With no committed file, the folder holds none.
    expect(files).toEqual(onDisk.sort());
  });

  it('a copy of the fixture files proves the failing path', () => {
    const good = scratchData({
      'us-house.yaml': 'zz-passed.yaml',
      'us-senate.yaml': 'zz-agent-run.yaml',
    });
    const fixed = checkAuditFolder(good);
    // zz-agent-run.yaml names us-house, so the us-senate copy is misnamed.
    expect(fixed.files).toEqual(['us-house.yaml', 'us-senate.yaml']);
    expect(fixed.problems).toEqual(['us-senate.yaml: is not named by its body key']);

    const bad = scratchData({
      'us-house.yaml': 'zz-stated-mismatch.yaml',
      'us-senate.yaml': 'zz-agent-run-passed.yaml',
    });
    expect(checkAuditFolder(bad).problems).toEqual([
      'us-house.yaml: 1 run(s) state a result the verdicts do not give',
      'us-senate.yaml: does not parse as an audits file',
    ]);
    expect(checkAuditFolder(scratchData({ 'us-house.yaml': 'zz-passed.yaml' })).problems).toEqual(
      [],
    );
  });
});
