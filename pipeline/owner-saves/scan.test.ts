import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { OwnerFolderError, scanOwnerFolder } from './scan.ts';

let root: string;

beforeEach(async () => {
  // The real path: the scan reports paths under the folder's real path.
  root = await realpath(await mkdtemp(join(tmpdir(), 'owner-scan-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(path: string, body = 'fixture bytes'): Promise<string> {
  const full = join(root, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, body);
  return full;
}

async function codeOf(attempt: Promise<unknown>): Promise<string | null> {
  try {
    await attempt;
    return null;
  } catch (error) {
    return error instanceof OwnerFolderError ? error.code : 'other';
  }
}

describe('scanOwnerFolder', () => {
  it('folders and skips', async () => {
    const owner = join(root, 'owner');
    await put('owner/tn/tncourts-retention.pdf', 'twenty bytes of text');
    await put('owner/tn-courts/court.html');
    await put('owner/ne/forms/x.pdf');
    await put('owner/ne/forms/deep/third-level.pdf');
    await put('owner/tn/_STATUS.md');
    await put('owner/tn/.DS_Store');
    await put('owner/tn/_notes/inside.pdf');
    await put('owner/_archive/x.pdf');
    await put('owner/loose-file.pdf');
    await put('owner/texas/x.pdf');
    await put('outside/linked.pdf');
    await symlink(join(root, 'outside/linked.pdf'), join(owner, 'tn/linked.pdf'));
    await symlink(join(root, 'outside'), join(owner, 'tn/linked-folder'));
    const files = await scanOwnerFolder(owner);
    expect(files.map((file) => [file.folder, file.name])).toEqual([
      ['ne', 'forms/x.pdf'],
      ['tn', 'tncourts-retention.pdf'],
      ['tn-courts', 'court.html'],
    ]);
    const tn = files.find((file) => file.folder === 'tn');
    expect(tn?.bytes).toBe(20);
    expect(tn?.path).toBe(join(owner, 'tn/tncourts-retention.pdf'));
    expect(tn?.mtime).toBeInstanceOf(Date);
  });

  it('reads no folder whose name is not a lower-case state code', async () => {
    // A folder of its own: on a case-insensitive disk `Tn` and `tn` are one folder.
    await put('owner/Tn/x.pdf');
    await put('owner/TX/y.pdf');
    expect(await scanOwnerFolder(join(root, 'owner'))).toEqual([]);
  });

  it('keeps a name that ends in a space as it is', async () => {
    await put('owner/me/me-guide-2026.pdf ');
    const files = await scanOwnerFolder(join(root, 'owner'));
    expect(files.map((file) => file.name)).toEqual(['me-guide-2026.pdf ']);
  });

  it('refuses a relative, missing or repository path', async () => {
    expect(await codeOf(scanOwnerFolder('owner'))).toBe('owner_saves.dir_relative');
    expect(await codeOf(scanOwnerFolder(join(root, 'absent')))).toBe('owner_saves.dir_missing');
    await put('file.pdf');
    expect(await codeOf(scanOwnerFolder(join(root, 'file.pdf')))).toBe('owner_saves.dir_missing');
    expect(await codeOf(scanOwnerFolder(join(repoRoot(), 'data')))).toBe(
      'owner_saves.dir_inside_repo',
    );
    expect(await codeOf(scanOwnerFolder(repoRoot()))).toBe('owner_saves.dir_inside_repo');
    await put('repo/saves/tn/x.pdf');
    expect(
      await codeOf(scanOwnerFolder(join(root, 'repo/saves'), { repo: join(root, 'repo') })),
    ).toBe('owner_saves.dir_inside_repo');
    expect(
      await codeOf(scanOwnerFolder(join(root, 'repo-saves'), { repo: join(root, 'repo') })),
    ).toBe('owner_saves.dir_missing');
  });

  it('refuses a link into the repository', async () => {
    await symlink(join(repoRoot(), 'data'), join(root, 'link'));
    expect(await codeOf(scanOwnerFolder(join(root, 'link')))).toBe('owner_saves.dir_inside_repo');
  });
});
