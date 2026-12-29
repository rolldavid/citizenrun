// Offline review. --checkout contains data/<state>/local from CivicPatch/open-data (CC0).
// --tree is its recursive Git tree. --snapshots holds ST-jurisdictions.ndjson (S01)
// and ST-bodies.json ({units,bodies} from verified body discovery). --day YYYY-MM-DD.
// --out must be new. Review the diff against data/official-body-paths.json before merging.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { BodyUnitRowSchema } from '../../crawl/bodies-discover.ts';
import { GoverningBodyPageSchema } from '../../crawl/registry-schema.ts';
import { directoryIndex, type DirectoryPath } from '../../lib/body-paths.ts';
import { allSites, hostOf } from '../../lib/data-files-officers.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { parseNdjson } from '../office-coverage/discovery/cli.ts';
import { Unit } from './official-routes.ts';
import { pathFinder } from './body-paths.ts';

const sha = z.string().regex(/^[0-9a-f]{40}$/u);
const treeSchema = z.object({
  sha,
  url: z.string(),
  truncated: z.literal(false),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha })),
});
const snapshot = z.object({
  units: z.array(BodyUnitRowSchema),
  bodies: z.array(z.object({ unit_key: z.string(), pages: z.array(GoverningBodyPageSchema) })),
});
async function run() {
  const {
    values: { tree, checkout, snapshots, day, out },
  } = parseArgs({
    options: {
      tree: { type: 'string' },
      checkout: { type: 'string' },
      snapshots: { type: 'string' },
      day: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (!tree || !checkout || !snapshots || !day || !out || !z.iso.date().safeParse(day).success)
    throw Error();
  const input = treeSchema.parse(JSON.parse(await readFile(tree, 'utf8')));
  if (input.url !== 'https://api.github.com/repos/CivicPatch/open-data/git/trees/' + input.sha)
    throw Error();
  const groups = new Map<string, Array<{ file: string; digest: string }>>();
  for (const item of input.tree) {
    const m = /^data\/([a-z]{2})\/local\/([a-z0-9_.-]+\.yml)$/u.exec(item.path);
    if (!m?.[1] || !m[2] || item.type !== 'blob') continue;
    const state = m[1].toUpperCase();
    const rows = groups.get(state) ?? [];
    rows.push({ file: m[2], digest: item.sha });
    groups.set(state, rows);
  }
  const known = new Set(allSites.map((s) => s.unit));
  const paths: DirectoryPath[] = [];
  let files = 0,
    matched = 0,
    needed = 0;
  for (const [state, rows] of groups) {
    const units = parseNdjson(
      await readFile(join(snapshots, state + '-jurisdictions.ndjson'), 'utf8'),
      Unit,
      'S01',
    );
    const find = pathFinder(state, units, day);
    const previous = snapshot.parse(
      JSON.parse(await readFile(join(snapshots, state + '-bodies.json'), 'utf8')),
    );
    const byKey = new Map(previous.units.map((u) => [u.unit_key, u]));
    const pages = new Map(previous.bodies.map((b) => [b.unit_key, b.pages]));
    for (const row of rows) {
      const data = await readFile(join(checkout, 'data', state.toLowerCase(), 'local', row.file));
      // Compare with Git's object ID in the checked manifest before parsing any lead.
      if (
        data.length > 2_000_000 ||
        createHash('sha1')
          .update('blob ' + String(data.length) + '\0')
          .update(data)
          .digest('hex') !== row.digest
      )
        throw Error();
      files++;
      const candidate = find(row.file, parseYaml(data.toString('utf8'), 'local'));
      if (!candidate) continue;
      matched++;
      const [, key, , , url] = candidate;
      const prior = byKey.get(key);
      if (
        !prior ||
        known.has(key) ||
        pages
          .get(key)
          ?.some(
            (p) => p.role === 'members' || p.url.replace(/\/$/u, '') === url.replace(/\/$/u, ''),
          )
      )
        continue;
      needed++;
      if (prior.tried.some((t) => hostOf(t.url) === hostOf(url) && t.result === 'kept'))
        paths.push(candidate);
    }
  }
  const answer = { revision: input.sha, paths };
  directoryIndex(answer, { strict: true });
  await writeFile(out, JSON.stringify(answer) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write(JSON.stringify({ files, matched, needed, eligible: paths.length }) + '\n');
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run().catch(() => {
    process.stderr.write(
      'Directory review failed. Check the source revision, matching discovery files and unused output path.\n',
    );
    process.exitCode = 1;
  });
