// PIPE-owner-saves: the owner's folder of files saved by hand. Every folder whose name is a state
// code, optionally with a topic (`tn`, `tn-courts`), its files and the files of one level of
// sub-folders; names that start with `_` or `.` are skipped and no symbolic link is followed. A
// file is only listed here: nothing reads its content.
import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import { OWNER_SAVE_FOLDER } from '@citizenrun/shared';
import { repoRoot } from '../lib/paths.ts';

export type ScannedFile = {
  /** The top folder, `tn` or `tn-courts`. */
  readonly folder: string;
  /** The file's name in its folder, or `<sub>/<name>` for a file of a sub-folder. */
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
  readonly mtime: Date;
};

export type OwnerFolderErrorCode =
  'owner_saves.dir_relative' | 'owner_saves.dir_missing' | 'owner_saves.dir_inside_repo';

/** A folder `--from dir` will not read. */
export class OwnerFolderError extends Error {
  override readonly name = 'OwnerFolderError';
  readonly code: OwnerFolderErrorCode;

  constructor(code: OwnerFolderErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function skipped(name: string): boolean {
  return name.startsWith('_') || name.startsWith('.');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** True when `path` is `root` or lies under it. */
function within(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

async function fileOf(folder: string, name: string, path: string): Promise<ScannedFile> {
  const info = await lstat(path);
  return { folder, name, path, bytes: info.size, mtime: info.mtime };
}

/**
 * The saved files under `dir`, in folder then name order. Refuses a relative `dir`, one that does
 * not exist or is not a folder, and one inside the repository (`repo`, the repository root by
 * default), so a saved file never lands in a commit.
 */
export async function scanOwnerFolder(
  dir: string,
  opts: { repo?: string } = {},
): Promise<ScannedFile[]> {
  if (!isAbsolute(dir)) {
    throw new OwnerFolderError('owner_saves.dir_relative', 'OWNER_SAVES_DIR is an absolute path');
  }
  let real: string;
  try {
    real = await realpath(dir);
    if (!(await lstat(real)).isDirectory()) {
      throw new Error('not a folder');
    }
  } catch {
    throw new OwnerFolderError(
      'owner_saves.dir_missing',
      'OWNER_SAVES_DIR names a folder that exists',
    );
  }
  const repo = await realpath(opts.repo ?? repoRoot());
  if (within(real, repo)) {
    throw new OwnerFolderError(
      'owner_saves.dir_inside_repo',
      'OWNER_SAVES_DIR is a folder outside the repository',
    );
  }
  const files: ScannedFile[] = [];
  const folders = (await readdir(real, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !skipped(entry.name))
    .filter((entry) => OWNER_SAVE_FOLDER.test(entry.name))
    .map((entry) => entry.name)
    .sort(byteOrder);
  for (const folder of folders) {
    const folderPath = join(real, folder);
    const entries = (await readdir(folderPath, { withFileTypes: true }))
      .filter((entry) => !skipped(entry.name))
      .sort((a, b) => byteOrder(a.name, b.name));
    for (const entry of entries) {
      const path = join(folderPath, entry.name);
      // A Dirent reports a symbolic link as such, so neither branch follows one.
      if (entry.isFile()) {
        files.push(await fileOf(folder, entry.name, path));
      } else if (entry.isDirectory()) {
        const inner = (await readdir(path, { withFileTypes: true }))
          .filter((child) => child.isFile() && !skipped(child.name))
          .sort((a, b) => byteOrder(a.name, b.name));
        for (const child of inner) {
          files.push(await fileOf(folder, `${entry.name}/${child.name}`, join(path, child.name)));
        }
      }
    }
  }
  return files;
}
