// Only the contact-free projection goes inside the private owner folder.
// The maintainer supplies the official county report saved by hand.
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/paths.ts';
import { projectSpokane, spokane } from '../sources/state-local-rosters/wa-spokane.ts';
const inside = (file: string, root: string) => file === root || file.startsWith(root + sep);
export async function prepareSpokane(path: string, dir: string, now: Date) {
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
    info.size > 150000 ||
    !(await lstat(dir)).isDirectory()
  )
    throw Error('input');
  const projected = await projectSpokane(await readFile(file), info.mtime, now);
  if (!projected) throw Error('report');
  const out = join(root, spokane.folder);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out || !(await lstat(out)).isDirectory()) throw Error('folder');
  await writeFile(join(out, projected.name), projected.body, { flag: 'wx', mode: 0o600 });
  return { rows: projected.rows, reports: 1 };
}
const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, flag, path, ...rest] = process.argv.slice(2);
  if (to !== '--to' || !dir || flag !== '--official-report' || !path || rest.length) {
    process.stderr.write(
      'Confirm permitted official origin using --to "$OWNER_SAVES_DIR" --official-report "/private/2026 PCO Elected.pdf". Never upload the PDF.\n',
    );
    process.exitCode = 1;
  } else
    try {
      process.stdout.write(JSON.stringify(await prepareSpokane(path, dir, new Date())) + '\n');
    } catch {
      process.stderr.write(
        'Could not prepare the reviewed Spokane report. Check the private folder, original file and date. Existing projections are never overwritten.\n',
      );
      process.exitCode = 1;
    }
}
