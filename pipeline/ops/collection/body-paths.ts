// Local-only import from a pinned CC0 CivicPatch/open-data checkout. Return a single
// public navigation URL per unit. Never retain a person, role, email or other lead.
import { z } from 'zod';
import {
  directoryPath,
  uniqueDirectoryHosts,
  type DirectoryPath,
  type DirectoryUnit,
} from '../../lib/body-paths.ts';
import { hostOf } from '../../lib/data-files-officers.ts';
import { isOfficialPlaceHost } from '../../sources/civicpatch.ts';

const records = z
  .array(
    z.object({
      name: z.string().trim().min(2).max(120),
      roles: z.array(z.object({ jurisdiction_ocdid: z.string() })).min(1),
      updated_at: z.iso.datetime({ offset: true }),
      source_urls: z.array(z.string().max(1000)).max(100),
    }),
  )
  .min(3)
  .max(75);
const token = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]/gu, '');
const slug = (s: string) =>
  token(s.replace(/ (?:charter township|township|town|village|borough|county|city)$/iu, ''));

function eligibleUnitsBySlug(state: string, units: readonly DirectoryUnit[]) {
  const bySlug = new Map<string, DirectoryUnit | null>();
  for (const unit of units) {
    if (
      unit.state !== state ||
      !unit.census_active ||
      (unit.kind !== 'city' && unit.kind !== 'township' && unit.kind !== 'county') ||
      !/^[\p{L}.'’ -]+$/u.test(unit.name)
    ) {
      continue;
    }
    const key = `${unit.kind === 'county' ? 'county' : 'place'}:${slug(unit.name)}`;
    bySlug.set(key, bySlug.has(key) ? null : unit);
  }
  return bySlug;
}

export function pathFinder(state: string, units: readonly DirectoryUnit[], today: string) {
  const hosts = uniqueDirectoryHosts(units);
  const bySlug = eligibleUnitsBySlug(state, units);
  return (file: string, raw: unknown): DirectoryPath | null => {
    const parts = /^(?:(county_[a-z0-9_.-]+)__)?(place|county)_([a-z0-9_.-]+)\.yml$/u.exec(file);
    const input = records.safeParse(raw);
    if (!parts?.[2] || !parts[3] || !input.success) return null;
    const location =
      'ocd-jurisdiction/country:us/state:' +
      state.toLowerCase() +
      '/' +
      (parts[1] ? parts[1].replace('county_', 'county:') + '/' : '') +
      parts[2] +
      ':' +
      parts[3] +
      '/government';
    const matchedUnit = bySlug.get(`${parts[2]}:${token(parts[3])}`) ?? null;
    const popularity = new Map<string, number>();
    const names = new Set<string>();
    for (const r of input.data) {
      const day = r.updated_at.slice(0, 10);
      if (
        day > today ||
        Date.parse(today) - Date.parse(day) > 366 * 86400000 ||
        r.roles.some((v) => v.jurisdiction_ocdid !== location)
      )
        return null;
      const id = token(r.name);
      if (!id || names.has(id)) return null;
      names.add(id);
      for (const url of new Set(r.source_urls)) {
        if (!directoryPath(url)) continue;
        const urlHost = hostOf(url);
        const owner = hosts.get(urlHost);
        const sameListedHost = owner !== undefined && owner !== null;
        const verifiedMigratedHost =
          owner === undefined &&
          matchedUnit !== null &&
          isOfficialPlaceHost(url, matchedUnit.name, state);
        if (!sameListedHost && !verifiedMigratedHost) continue;
        popularity.set(url, (popularity.get(url) ?? 0) + 1);
      }
    }
    const sameHostOptions: DirectoryPath[] = [];
    const migratedOptions: DirectoryPath[] = [];
    for (const [url, n] of [...popularity.entries()].sort(
      ([a, x], [b, y]) =>
        y - x || a.length - b.length || Buffer.compare(Buffer.from(a), Buffer.from(b)),
    )) {
      if (n * 2 <= names.size) continue;
      const urlHost = hostOf(url);
      const owner = hosts.get(urlHost);
      if (owner) {
        if (
          !owner.website ||
          owner.state !== state ||
          !owner.census_active ||
          (owner.kind !== 'city' && owner.kind !== 'township' && owner.kind !== 'county') ||
          (owner.kind === 'county') !== (parts[2] === 'county') ||
          !/^[\p{L}.'’ -]+$/u.test(owner.name) ||
          slug(owner.name) !== token(parts[3])
        )
          continue;
        sameHostOptions.push([state, owner.source_key, owner.kind, owner.name, url]);
      } else if (
        owner === undefined &&
        matchedUnit !== null &&
        (matchedUnit.kind === 'county' ||
          matchedUnit.kind === 'city' ||
          matchedUnit.kind === 'township') &&
        isOfficialPlaceHost(url, matchedUnit.name, state)
      ) {
        migratedOptions.push([
          state,
          matchedUnit.source_key,
          matchedUnit.kind,
          matchedUnit.name,
          url,
        ]);
      }
    }
    const options = sameHostOptions.length > 0 ? sameHostOptions : migratedOptions;
    return new Set(options.map((r) => r[1])).size === 1 ? (options[0] ?? null) : null;
  };
}
