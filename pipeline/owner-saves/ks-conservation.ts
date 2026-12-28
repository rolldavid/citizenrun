// Only the contact-free projection goes inside the private owner folder.
// The maintainer supplies the official Kansas conservation or watershed districts PDF saved by hand.
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/paths.ts';
import {
  ksConservation,
  ksConservationPdfLimit,
  projectKsConservation,
} from '../sources/state-local-rosters/ks-conservation.ts';
import {
  ksWatershed,
  ksWatershedPdfLimit,
  projectKsWatershed,
} from '../sources/state-local-rosters/ks-watershed.ts';

const inside = (file: string, root: string) => file === root || file.startsWith(root + sep);

async function validatedInput(path: string, dir: string, maxBytes: number) {
  if (!isAbsolute(dir) || !isAbsolute(path)) throw Error('usage');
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
    info.size > maxBytes ||
    !(await lstat(dir)).isDirectory()
  )
    throw Error('input');
  return { root, file, info };
}

export async function prepareKsConservation(path: string, dir: string, now: Date) {
  const { root, file, info } = await validatedInput(path, dir, ksConservationPdfLimit);
  const projected = await projectKsConservation(await readFile(file), info.mtime, now);
  if (!projected) throw Error('report');
  const out = join(root, ksConservation.folder);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out || !(await lstat(out)).isDirectory()) throw Error('folder');
  await writeFile(join(out, projected.name), projected.body, { flag: 'wx', mode: 0o600 });
  return { rows: projected.rows, districts: projected.districts, reports: 1 };
}

export async function prepareKsWatershed(path: string, dir: string, now: Date) {
  const { root, file, info } = await validatedInput(path, dir, ksWatershedPdfLimit);
  const projected = await projectKsWatershed(await readFile(file), info.mtime, now);
  if (!projected) throw Error('report');
  const out = join(root, ksWatershed.folder);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out || !(await lstat(out)).isDirectory()) throw Error('folder');
  await writeFile(join(out, projected.name), projected.body, { flag: 'wx', mode: 0o600 });
  return {
    districts: projected.districts,
    members: projected.members,
    edition_date: projected.editionDate,
    reports: 1,
  };
}

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, flag, path, ...rest] = process.argv.slice(2);
  if (
    to !== '--to' ||
    !dir ||
    (flag !== '--official-report' && flag !== '--watershed-directory') ||
    !path ||
    rest.length
  ) {
    process.stderr.write(
      'Confirm permitted official origin using --to "$OWNER_SAVES_DIR" --official-report "/private/ks-conservation-districts-2026.pdf" or --watershed-directory "/private/ks-watershed-directory-2026.pdf". Never upload the PDF.\n',
    );
    process.exitCode = 1;
  } else
    try {
      const result =
        flag === '--watershed-directory'
          ? await prepareKsWatershed(path, dir, new Date())
          : await prepareKsConservation(path, dir, new Date());
      process.stdout.write(JSON.stringify(result) + '\n');
    } catch {
      process.stderr.write(
        'Could not prepare the Kansas district directory report. Check the private folder, original PDF and date. Existing projections are never overwritten.\n',
      );
      process.exitCode = 1;
    }
}
