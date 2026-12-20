// tsx pipeline/ops/collection/official-routes-cli.ts --state NJ --units <S01.ndjson>
// --refs <S04.ndjson> --checkout <CivicPatch/open-data> --revision <commit>
// --out <new file> [--refresh] [--offset 0] [--limit 20] [--check]
// Default: local planning only. --check probes through the policy fetcher. Review the
// checked JSON fragment before merging it into data/official-sites.json. --refresh
// selects existing routes instead of new ones. Never replace the register with a batch.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createLogger } from '@citizenrun/shared';
import { z } from 'zod';
import { publicSitePolicy } from '../../env.ts';
import { parseNdjson } from '../office-coverage/discovery/cli.ts';
import { generalSourceIndex, loadSources, sourceHostRules } from '../../lib/data-files.ts';
import {
  allSites,
  hostOf,
  officerSite,
  ReviewedRouteSchema,
  type ReviewedRoute,
} from '../../lib/data-files-officers.ts';
import { createFetcher, termsUnreadSourceIds } from '../../lib/fetch/fetcher.ts';
import { nodeTransport } from '../../lib/fetch/transport.ts';
import { systemClock } from '../../lib/fetch/clock.ts';
import { fetchStateDir, DAILY_CAP } from '../../lib/fetch/host-lock.ts';
import { userAgent } from '../../lib/fetch/user-agent.ts';
import { repoRoot } from '../../lib/paths.ts';
import { loadTimezoneRegister, zoneForState } from '../../lib/timezones.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { loadBodiesRegisters } from '../../crawl/bodies-discover.ts';
import { officialPage } from '../../sources/state-local-rosters/official-site.ts';
import { leadIndex, Ref, Unit } from './official-routes.ts';

async function run() {
  const { values } = parseArgs({
    options: {
      state: { type: 'string' },
      units: { type: 'string' },
      refs: { type: 'string' },
      checkout: { type: 'string' },
      revision: { type: 'string' },
      out: { type: 'string' },
      refresh: { type: 'boolean' },
      check: { type: 'boolean' },
      offset: { type: 'string' },
      limit: { type: 'string' },
    },
  });
  const { units, refs, checkout, revision, out, state } = values;
  if (
    !units ||
    !refs ||
    !checkout ||
    !revision ||
    !out ||
    !/^[0-9a-f]{40}$/u.test(revision) ||
    (state !== 'MI' && state !== 'NJ')
  )
    throw Error();
  const offset = z.coerce
    .number()
    .int()
    .nonnegative()
    .parse(values.offset ?? 0);
  const limit = z.coerce
    .number()
    .int()
    .positive()
    .max(50)
    .parse(values.limit ?? 20);
  const today = new Date().toISOString().slice(0, 10);
  const find = leadIndex(
    parseNdjson(await readFile(units, 'utf8'), Unit, 'S01'),
    parseNdjson(await readFile(refs, 'utf8'), Ref, 'S04'),
    { state, revision, today },
  );
  const sources = await loadSources();
  const existing = new Map(allSites.map((s) => [s.key, s]));
  const collision = generalSourceIndex(sources.filter((s) => !existing.has(s.id)));
  const hosts = new Set(allSites.map((s) => hostOf(s.url)));
  const unitsKnown = new Set(allSites.map((s) => s.unit));
  const root = join(checkout, 'data', state.toLowerCase(), 'local');
  const index = new Map<string, ReturnType<typeof find>>();
  const counts = { eligible: 0, attempted: 0, verified: 0, matched: 0, held: 0 };
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.yml')) continue;
    try {
      const raw = parseYaml(await readFile(join(root, entry.name), 'utf8'), 'local');
      const candidate = find(entry.name, raw);
      if (!candidate) continue;
      const site = officerSite(candidate.route);
      const old = existing.get(site.key);
      if (collision(site) || !!old !== !!values.refresh) continue;
      if (
        old
          ? old.unit !== site.unit || old.url !== site.url || old.leadDate > site.leadDate
          : hosts.has(hostOf(site.url)) || unitsKnown.has(site.unit)
      )
        continue;
      index.set(site.key, index.has(site.key) ? null : candidate);
    } catch {
      counts.held++;
    }
  }
  const candidates = [...index.values()]
    .filter((r) => r !== null)
    .sort((a, b) => a.route.district.localeCompare(b.route.district));
  counts.eligible = candidates.length;
  const selected = candidates.slice(offset, offset + limit);
  const verified: ReviewedRoute[] = [];
  if (values.check) {
    const hostRules = sourceHostRules(sources);
    const register = await loadTimezoneRegister(),
      rules = await loadBodiesRegisters();
    const pkg = z
      .object({ version: z.string() })
      .parse(JSON.parse(await readFile(join(repoRoot(), 'pipeline', 'package.json'), 'utf8')));
    const policy = publicSitePolicy();
    const fetcher = createFetcher({
      clock: systemClock,
      bucket: createMemoryBucket(),
      transport: nodeTransport,
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => {} }),
      isCi: policy.isCi,
      userAgent: userAgent(pkg.version),
      repoRoot: repoRoot(),
      stateDir: fetchStateDir(),
      hostRules,
      apiKeys: {},
      hostDailyCap: Math.min(policy.hostDailyCap || DAILY_CAP, DAILY_CAP),
      zoneForState: (st) => zoneForState(register, st),
      electionDatesForState: () => [],
      modeRules: hostRules.modeRules,
      termsUnreadSources: termsUnreadSourceIds(sources),
      browser: false,
    });
    const probe = async () => {
      for (let item = selected.shift(); item; item = selected.shift()) {
        if (new Date().toISOString().slice(0, 10) !== today) break;
        counts.attempted++;
        try {
          const page = await officialPage({ fetcher }, officerSite(item.route), item.home, rules);
          if (page.kind !== 'page') {
            counts.held++;
            continue;
          }
          const matched = item.verify(page.html);
          if (!matched || new Date().toISOString().slice(0, 10) !== today) {
            counts.held++;
            continue;
          }
          verified.push(
            ReviewedRouteSchema.parse({ ...item.route, checked: today, terms: page.terms }),
          );
          counts.verified++;
          counts.matched += matched;
        } catch {
          counts.held++;
        }
      }
    };
    try {
      await Promise.all([probe(), probe(), probe()]);
    } finally {
      await fetcher.close();
    }
  }
  const result = values.check
    ? verified.sort((a, b) => a.district.localeCompare(b.district))
    : selected.map((s) => s.route);
  await writeFile(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write(JSON.stringify(counts) + '\n');
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  run().catch(() => {
    process.stderr.write(
      'Official roster intake failed. Check arguments, source files and output path.\n',
    );
    process.exitCode = 1;
  });
}
