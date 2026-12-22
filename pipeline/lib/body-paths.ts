// Additional same-site navigation only. A path is not a source, an approved host or
// evidence for a page role. The discovery walk still checks the current home and terms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { hostOf, rosterPath } from './data-files-officers.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export type DirectoryUnit = Pick<
  BJurisdiction,
  'source_key' | 'state' | 'name' | 'kind' | 'census_active' | 'website'
>;
// Exclude contacts, profiles, staff and documents even if encountered as a majority source.
export function directoryPath(raw: string) {
  if (!rosterPath(raw)) return false;
  const parts = new URL(raw).pathname.toLowerCase().split(/[./_-]+/u);
  return (
    !parts.some((t) => /^(?:contacts?|biographies|staff|clerk|treasurer)$/u.test(t)) &&
    parts.some((t) =>
      /^(?:aldermen|alderpersons|borough|boards?|boardoftrustees|boardmembers|citycouncil|commissioners?|commission|committees?|council|councilmembers|directors|elected|electedofficials|governing|leadership|mayors?|members?|officials?|select|selectboard|selectmen|supervisors|towncouncil|townshipboard|trustees)$/u.test(
        t,
      ),
    )
  );
}

const path = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d+$/u),
  z.enum(['city', 'township', 'county']),
  z
    .string()
    .max(100)
    .regex(/^[\p{L}.'’ -]+$/u),
  z.string().max(320).refine(directoryPath),
]);
export type DirectoryPath = z.infer<typeof path>;
const file = 'official-body-paths.json';
const invalid = () =>
  new DataFileError(['data/' + file + ': invalid official path or repeated unit or host']);
const schema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  paths: z.array(path).max(50_000),
});
export function directoryIndex(input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid();
  const hosts = new Set<string>();
  const result = new Map<string, DirectoryPath>();
  for (const lead of parsed.data.paths) {
    const [state, key, , , url] = lead;
    const host = hostOf(url);
    const id = state + ':' + key;
    if (hosts.has(host) || result.has(id)) throw invalid();
    hosts.add(host);
    result.set(id, lead);
  }
  return result;
}

export function uniqueDirectoryHosts(units: readonly DirectoryUnit[]) {
  const owners = new Map<string, DirectoryUnit | null>();
  for (const unit of units) {
    if (!unit.website) continue;
    const host = hostOf(unit.website);
    if (host) owners.set(host, owners.has(host) ? null : unit);
  }
  return owners;
}

let paths: ReturnType<typeof directoryIndex> | undefined;
function currentPaths() {
  if (!paths) {
    try {
      paths = directoryIndex(JSON.parse(readFileSync(join(dataDir(), file), 'utf8')));
    } catch {
      throw invalid();
    }
  }
  return paths;
}

export function activeDirectoryPaths(
  state: string,
  units: readonly DirectoryUnit[],
  index = currentPaths(),
) {
  const result = new Map<string, string>();
  const hosts = uniqueDirectoryHosts(units);
  for (const u of units) {
    if (state !== u.state || !u.website || !u.census_active) continue;
    const row = index.get(state + ':' + u.source_key);
    if (!row) continue;
    const [, , , , url] = row;
    if (row[2] === u.kind && row[3] === u.name && hosts.get(hostOf(url)) === u)
      result.set(u.source_key, url);
  }
  return result;
}
