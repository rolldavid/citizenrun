import { StateSigner } from '@citizenrun/key-log';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeLogKey } from './make-log-key.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'log-key-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

describe('the key in reserve', () => {
  it('goes into a file that only its owner reads, and its public half is given', () => {
    const path = join(folder, 'reserve');
    const made = makeLogKey(path);
    const secret = readFileSync(path, 'utf8');
    expect(secret).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(made).toEqual({ signer: new StateSigner(secret).publicKey });
    expect(JSON.stringify(made)).not.toContain(secret);
  });

  it('is never written over another one', () => {
    const path = join(folder, 'reserve');
    makeLogKey(path);
    const before = readFileSync(path, 'utf8');
    expect(() => makeLogKey(path)).toThrow();
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(makeLogKey(join(folder, 'other'))).not.toEqual(makeLogKey(join(folder, 'third')));
  });

  it('is never written into a folder that git keeps, nor into one below it', () => {
    const [clone, tree, below] = ['clone', 'tree', 'clone/notes'].map((name) => join(folder, name));
    for (const each of [clone, tree, below]) mkdirSync(each ?? '');
    mkdirSync(join(clone ?? '', '.git'));
    // A further working tree has a file of that name, and not a folder.
    writeFileSync(join(tree ?? '', '.git'), 'gitdir: elsewhere');
    symlinkSync(below ?? '', join(folder, 'link'));
    for (const each of ['clone', 'tree', 'clone/notes', 'link']) {
      const path = join(folder, each, 'reserve');
      expect(() => makeLogKey(path)).toThrow('git');
      expect(existsSync(path)).toBe(false);
    }
  });
});
