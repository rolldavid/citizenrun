// Only the contact-free JSON projection goes inside the private owner-saves folder.
// The maintainer supplies an official county township PDF or HTML file saved by hand.
// Stale editions (such as 2025 or 2025-2026 lists predating the March annual meeting)
// and link-index overview pages are held cleanly with a structured reason and never written.
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/paths.ts';
import {
  PLAINS_TOWNSHIP_CONFIG_BY_ID,
  plainsTownshipsInputLimit,
  projectPlainsTownships,
} from '../sources/state-local-rosters/plains-townships-save.ts';

const inside = (file: string, root: string) => file === root || file.startsWith(root + sep);

export async function preparePlainsTownships(itemId: string, path: string, dir: string, now: Date) {
  const config = PLAINS_TOWNSHIP_CONFIG_BY_ID.get(itemId);
  if (!config || !isAbsolute(dir) || !isAbsolute(path)) throw Error('usage');
  const root = await realpath(dir),
    repo = await realpath(repoRoot()),
    file = await realpath(path),
    info = await lstat(path);
  if (
    inside(root, repo) ||
    inside(repo, root) ||
    inside(file, repo) ||
    inside(file, root) ||
    !info.isFile() ||
    info.size > plainsTownshipsInputLimit ||
    !(await lstat(dir)).isDirectory()
  )
    throw Error('input');

  const projected = await projectPlainsTownships(config, await readFile(file), info.mtime, now);
  if (projected.status === 'held') {
    return {
      status: 'held' as const,
      item_id: config.id,
      reason: projected.reason,
      edition_label: projected.editionLabel,
      document_date: projected.documentDate,
      inspected_rows: projected.inspectedRows,
      township_links: projected.townshipLinks,
      reports: 0,
    };
  }

  const out = join(root, config.folder);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out || !(await lstat(out)).isDirectory()) throw Error('folder');
  await writeFile(join(out, projected.name), projected.body, { flag: 'wx', mode: 0o600 });
  return {
    status: 'ok' as const,
    item_id: config.id,
    rows: projected.rows,
    townships: projected.townships,
    edition_date: projected.editionDate,
    stop_date: projected.stopDate,
    reports: 1,
  };
}

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, itemFlag, itemId, fileFlag, path, ...rest] = process.argv.slice(2);
  if (
    to !== '--to' ||
    !dir ||
    itemFlag !== '--item' ||
    !itemId ||
    fileFlag !== '--official-file' ||
    !path ||
    rest.length
  ) {
    process.stderr.write(
      'Confirm permitted official origin using --to "$OWNER_SAVES_DIR" --item "<item-id>" --official-file "/private/county-townships.pdf". Never upload the raw PDF or HTML.\n',
    );
    process.exitCode = 1;
  } else {
    try {
      process.stdout.write(
        JSON.stringify(await preparePlainsTownships(itemId, path, dir, new Date())) + '\n',
      );
    } catch {
      process.stderr.write(
        'Could not prepare the county township officers report. Check the private folder, item id, original file and date. Existing projections are never overwritten.\n',
      );
      process.exitCode = 1;
    }
  }
}
