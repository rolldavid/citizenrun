import type { Dirent } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { repoRoot } from '../lib/paths.ts';
import type { TemplateError } from './errors.ts';
import { fragmentFileName, mergeFragments, serializeTemplate } from './fragments.ts';
import type { FragmentFile } from './fragments.ts';

const TEMPLATE_FILE = /^[a-z]{2}\.yaml$/;
const TEMPLATE_FOLDER = /^[a-z]{2}$/;
const STATE_FILE = fragmentFileName('state');

/** The repository's template folder, `data/templates/`. */
export function defaultTemplatesDir(): string {
  return join(repoRoot(), 'data', 'templates');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** The `.yaml` files of `dir`, sorted by name; an absent folder has none. */
export async function listYamlFiles(dir: string): Promise<readonly string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
  return names.filter((name) => name.endsWith('.yaml')).sort(byteOrder);
}

/** A state written both as `<st>.yaml` and as a folder `<st>/` that holds `state.yaml`. */
export class TemplateLayoutError extends Error {
  override readonly name = 'TemplateLayoutError';
  readonly state: string;

  constructor(state: string) {
    super(`${state} is written both as a template file and as a template folder with state.yaml`);
    this.state = state;
  }
}

/** A template folder whose fragments do not merge; every error names its fragment file. */
export class TemplateMergeError extends Error {
  override readonly name = 'TemplateMergeError';
  readonly errors: readonly TemplateError[];

  constructor(errors: readonly TemplateError[]) {
    super(`the template folder does not merge: ${errors.map((e) => e.path).join(', ')}`);
    this.errors = errors;
  }
}

export type TemplateFolder = {
  readonly state: string;
  readonly path: string;
  /** Every entry of the folder, sorted by name, fragments and unknown files alike. */
  readonly files: readonly string[];
};

/** What a template folder holds: the state files, the state folders and the unfinished folders. */
export type TemplateDirScan = {
  /** `<st>.yaml` files. */
  readonly files: readonly { state: string; path: string; name: string }[];
  /** Two-letter folders, with whether each holds `state.yaml`. */
  readonly folders: readonly (TemplateFolder & { readonly complete: boolean })[];
};

/** The entries of a template folder, sorted by name. */
async function folderEntries(path: string): Promise<readonly string[]> {
  return (await readdir(path)).sort(byteOrder);
}

/** Reads `dir`: its `<st>.yaml` files and its two-letter folders; an absent folder has none. */
export async function scanTemplateDir(dir: string): Promise<TemplateDirScan> {
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) {
      return { files: [], folders: [] };
    }
    throw error;
  }
  const files = entries
    .filter((entry) => !entry.isDirectory() && TEMPLATE_FILE.test(entry.name))
    .map((entry) => ({
      state: entry.name.slice(0, 2).toUpperCase(),
      path: join(dir, entry.name),
      name: entry.name,
    }))
    .sort((a, b) => byteOrder(a.name, b.name));
  const folders: (TemplateFolder & { complete: boolean })[] = [];
  for (const entry of entries
    .filter((item) => item.isDirectory() && TEMPLATE_FOLDER.test(item.name))
    .sort((a, b) => byteOrder(a.name, b.name))) {
    const path = join(dir, entry.name);
    const names = await folderEntries(path);
    folders.push({
      state: entry.name.toUpperCase(),
      path,
      files: names,
      complete: names.includes(STATE_FILE),
    });
  }
  return { files, folders };
}

/**
 * The templates of `dir`, sorted by state with the state upper-cased: each `<st>.yaml` file, and
 * each folder `<st>/` holding `state.yaml` (its `path` is the folder). A folder without
 * `state.yaml` is not yet a state; a file beside it stays the state. A file beside a folder that
 * holds `state.yaml` throws `TemplateLayoutError` naming the state. Any other `.yaml` file is
 * reported by `checkTemplates`.
 */
export async function listTemplateFiles(
  dir: string,
): Promise<readonly { state: string; path: string }[]> {
  const scan = await scanTemplateDir(dir);
  const out = scan.files.map(({ state, path }) => ({ state, path }));
  for (const folder of scan.folders) {
    if (!folder.complete) {
      continue;
    }
    if (out.some((file) => file.state === folder.state)) {
      throw new TemplateLayoutError(folder.state);
    }
    out.push({ state: folder.state, path: folder.path });
  }
  return out.sort((a, b) => byteOrder(a.state, b.state));
}

/** The folders of `dir` without `state.yaml`, sorted by state, with their files. */
export async function listTemplateFolders(dir: string): Promise<readonly TemplateFolder[]> {
  return (await scanTemplateDir(dir)).folders
    .filter((folder) => !folder.complete)
    .map(({ state, path, files }) => ({ state, path, files }));
}

/** The files of a template folder with their text; a subfolder has no text and fails the merge. */
export async function readFragmentFiles(path: string): Promise<readonly FragmentFile[]> {
  const out: FragmentFile[] = [];
  for (const name of await folderEntries(path)) {
    const file = join(path, name);
    out.push({ file: name, text: (await stat(file)).isFile() ? await readFile(file, 'utf8') : '' });
  }
  return out;
}

export type TemplateFolderRead =
  | {
      readonly ok: true;
      /** The merged template as YAML, keys in `StateTemplateSchema`'s order. */
      readonly text: string;
      readonly provenance: ReadonlyMap<string, string>;
      readonly fragments: readonly FragmentFile[];
    }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

/** Reads and merges a template folder. */
export async function readTemplateFolder(path: string): Promise<TemplateFolderRead> {
  const fragments = await readFragmentFiles(path);
  const merged = mergeFragments(fragments);
  if (!merged.ok) {
    return merged;
  }
  return {
    ok: true,
    text: serializeTemplate(merged.template),
    provenance: merged.provenance,
    fragments,
  };
}

/** True when `path` is a template folder rather than a file. */
export async function isTemplateFolder(path: string): Promise<boolean> {
  return (await stat(path)).isDirectory();
}

/**
 * A template's text: a file read as UTF-8, or for a folder the merged template serialised as YAML
 * with the keys in `StateTemplateSchema`'s order. A folder that does not merge throws
 * `TemplateMergeError`.
 */
export async function readTemplateFile(path: string): Promise<string> {
  if (!(await isTemplateFolder(path))) {
    return readFile(path, 'utf8');
  }
  const read = await readTemplateFolder(path);
  if (!read.ok) {
    throw new TemplateMergeError(read.errors);
  }
  return read.text;
}
