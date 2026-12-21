import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PREVIEW_TEMPLATE_VERSION } from '../version.ts';
import { updateGolden } from './testing/golden.ts';

// CARD-template-version: the golden SVG files of the share and preview fixtures are locked to the
// template version, so a change to what a stored image shows cannot ship under the old version.

const GOLDEN_DIR = join(import.meta.dirname, '../__golden__');
const LOCK_FILE = 'preview.lock.json';

type Lock = { version: number; hash: string };

/** The golden SVG files the lock covers, sorted by name in code-unit order. */
function lockedFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => /^(share|preview)/.test(name) && name.endsWith('.svg'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The SHA-256, in hex, of the contents of `names` in `dir` concatenated in the order given. */
function lockHash(dir: string, names: readonly string[]): string {
  const hash = createHash('sha256');
  for (const name of names) {
    hash.update(readFileSync(join(dir, name)));
  }
  return hash.digest('hex');
}

function readLock(dir: string): Lock | null {
  const path = join(dir, LOCK_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    !('hash' in parsed) ||
    typeof parsed.version !== 'number' ||
    typeof parsed.hash !== 'string'
  ) {
    throw new Error(`${LOCK_FILE} is not { version, hash }`);
  }
  return { version: parsed.version, hash: parsed.hash };
}

type Verdict = { kind: 'pass' } | { kind: 'write'; lock: Lock } | { kind: 'fail'; reason: string };

/**
 * What the lock says of the current golden files: pass when both match; with UPDATE_GOLDEN, write a
 * new lock unless the files changed under an unchanged version; without it, fail naming what differs.
 */
function lockVerdict(input: {
  lock: Lock | null;
  version: number;
  hash: string;
  update: boolean;
}): Verdict {
  const { lock, version, hash, update } = input;
  if (lock !== null && lock.version === version && lock.hash === hash) {
    return { kind: 'pass' };
  }
  if (update) {
    if (lock !== null && lock.hash !== hash && lock.version === version) {
      return {
        kind: 'fail',
        reason: `a share or preview template changed without raising PREVIEW_TEMPLATE_VERSION (still ${String(version)})`,
      };
    }
    return { kind: 'write', lock: { version, hash } };
  }
  if (lock === null) {
    return { kind: 'fail', reason: `${LOCK_FILE} is missing; run with UPDATE_GOLDEN=1` };
  }
  const differs: string[] = [];
  if (lock.version !== version) {
    differs.push(
      `the version (lock ${String(lock.version)}, PREVIEW_TEMPLATE_VERSION ${String(version)})`,
    );
  }
  if (lock.hash !== hash) {
    differs.push('the hash of the share and preview golden SVG files');
  }
  return { kind: 'fail', reason: `${LOCK_FILE} differs in ${differs.join(' and ')}` };
}

const temporaryDirs: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('preview version lock', () => {
  it('preview version lock', () => {
    const files = lockedFiles(GOLDEN_DIR);
    expect(files.length).toBeGreaterThan(0);
    const verdict = lockVerdict({
      lock: readLock(GOLDEN_DIR),
      version: PREVIEW_TEMPLATE_VERSION,
      hash: lockHash(GOLDEN_DIR, files),
      update: updateGolden,
    });
    if (verdict.kind === 'write') {
      writeFileSync(join(GOLDEN_DIR, LOCK_FILE), `${JSON.stringify(verdict.lock, null, 2)}\n`);
      return;
    }
    expect(verdict.kind === 'fail' ? verdict.reason : 'pass').toBe('pass');
  });

  it('the lock covers the share and preview SVG files in name order, and nothing else', () => {
    const files = lockedFiles(GOLDEN_DIR);
    expect(files).toEqual([...files].sort());
    for (const name of files) {
      expect(name, name).toMatch(/^(share|preview).*\.svg$/);
    }
    expect(files).toContain('share.share.light.svg');
    expect(
      readdirSync(GOLDEN_DIR).filter(
        (name) => name.startsWith('run-against') && files.includes(name),
      ),
    ).toEqual([]);
    const lock = readLock(GOLDEN_DIR);
    expect(lock?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a changed share golden under the same version fails, and a raised version is written', () => {
    const copy = mkdtempSync(join(tmpdir(), 'cards-lock-'));
    temporaryDirs.push(copy);
    cpSync(GOLDEN_DIR, copy, { recursive: true });
    const files = lockedFiles(copy);
    const lock = readLock(copy);
    expect(lock).not.toBeNull();
    const unchanged = lockHash(copy, files);
    expect(
      lockVerdict({ lock, version: PREVIEW_TEMPLATE_VERSION, hash: unchanged, update: false }),
    ).toEqual({ kind: 'pass' });

    // One byte of one share golden SVG changes.
    const [first] = files;
    if (first === undefined) {
      throw new Error('no share golden to change');
    }
    const bytes = readFileSync(join(copy, first));
    bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 0x01;
    writeFileSync(join(copy, first), bytes);
    const changed = lockHash(copy, files);
    expect(changed).not.toBe(unchanged);

    const without = lockVerdict({
      lock,
      version: PREVIEW_TEMPLATE_VERSION,
      hash: changed,
      update: false,
    });
    expect(without.kind).toBe('fail');
    expect(without.kind === 'fail' ? without.reason : '').toContain('hash');

    const updating = lockVerdict({
      lock,
      version: PREVIEW_TEMPLATE_VERSION,
      hash: changed,
      update: true,
    });
    expect(updating.kind).toBe('fail');
    expect(updating.kind === 'fail' ? updating.reason : '').toContain(
      'without raising PREVIEW_TEMPLATE_VERSION',
    );

    // Raised by one, the update writes the new lock; without the update it still fails on the version.
    const raised = PREVIEW_TEMPLATE_VERSION + 1;
    expect(lockVerdict({ lock, version: raised, hash: changed, update: true })).toEqual({
      kind: 'write',
      lock: { version: raised, hash: changed },
    });
    const stale = lockVerdict({ lock, version: raised, hash: changed, update: false });
    expect(stale.kind === 'fail' ? stale.reason : '').toContain('the version');

    // A file that is not a share or preview SVG does not move the hash.
    const other = readdirSync(copy).find(
      (name) => name.startsWith('run-against') && name.endsWith('.svg'),
    );
    if (other === undefined) {
      throw new Error('no other golden SVG');
    }
    writeFileSync(join(copy, other), 'changed');
    expect(lockHash(copy, lockedFiles(copy))).toBe(changed);
  });
});
