// Run locally with pnpm exec tsx pipeline/owner-saves/oh-committee.ts
// --to "$OWNER_SAVES_DIR" --official-screens /private/athens.html /private/clark.html ...
// Each input must be a permitted hand save of that board's elected-officials
// screen with CENTRAL COMMITTEE MEMBERS selected. Never put HTML under
// OWNER_SAVES_DIR. Only the reviewed JSON projection is written there.
import { readFile, lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot } from '../lib/paths.ts';
import { ohioCommitteeSources } from '../sources/state-local-rosters/oh-committee.ts';
import { folder, projectOhioReport } from '../sources/state-local-rosters/oh-committee-save.ts';

const inside = (path: string, root: string) => path === root || path.startsWith(root + sep);

export async function prepareOhio(files: readonly string[], dir: string, now: Date) {
  if (!files.length || files.length > ohioCommitteeSources.length || !isAbsolute(dir))
    throw Error('usage');
  const root = await realpath(dir),
    repo = await realpath(repoRoot());
  if (inside(root, repo) || inside(repo, root) || !(await lstat(root)).isDirectory())
    throw Error('folder');
  const out = join(root, folder);
  await mkdir(out, { recursive: true, mode: 0o700 });
  if ((await realpath(out)) !== out || !(await lstat(out)).isDirectory()) throw Error('folder');
  const reports = [];
  const seen = new Set<string>();
  for (const path of files) {
    const file = await realpath(path);
    const info = await lstat(path);
    const board = ohioCommitteeSources.find(
      (s) =>
        basename(file).toLowerCase() === s.county.toLowerCase().replace(/\s+/gu, '-') + '.html',
    );
    if (
      inside(file, root) ||
      inside(file, repo) ||
      !info.isFile() ||
      info.size > 8_000_000 ||
      !board ||
      seen.has(board.key)
    )
      throw Error('input');
    seen.add(board.key);
    const projected = projectOhioReport(board, await readFile(file), info.mtime, now);
    if (!projected) throw Error('report');
    reports.push(projected);
  }
  for (const report of reports) {
    await writeFile(join(out, report.name), report.body, { flag: 'wx', mode: 0o600 });
  }
  return { reports: reports.length, rows: reports.reduce((n, r) => n + r.rows, 0) };
}

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, flag, ...files] = process.argv.slice(2);
  if (to !== '--to' || flag !== '--official-screens' || !dir || !files.length) {
    process.stderr.write(
      'Save permitted public committee screens by hand outside both the repository and OWNER_SAVES_DIR. Use --to "$OWNER_SAVES_DIR" --official-screens <county.html> ... to confirm official origin and permitted reuse.\n',
    );
    for (const board of ohioCommitteeSources)
      process.stderr.write(board.county.toLowerCase().replace(/\s+/gu, '-') + '.html\n');
    process.exitCode = 1;
  } else {
    try {
      process.stdout.write(JSON.stringify(await prepareOhio(files, dir, new Date())) + '\n');
    } catch {
      process.stderr.write(
        'Could not prepare the committee reports. Check the folder, county filenames, current public pages and existing projections. Never upload the original HTML.\n',
      );
      process.exitCode = 1;
    }
  }
}
