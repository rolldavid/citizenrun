// CivicPatch/open-data (CC0) supplies a path and a cross-check only. Do not serialize the
// working set: names, unapproved links and individual dates stay in memory.
import { BJurisdictionSchema, nameKey, parseName } from '@citizenrun/shared';
import { z } from 'zod';
import {
  RouteSchema,
  hostOf,
  officerSite,
  rosterPath,
  type Route,
} from '../../lib/data-files-officers.ts';
import { OfficeRefRowSchema } from '../../stages/shared/office-ref.ts';
import { officialUnit, unitHosts } from '../../sources/state-local-rosters/official-site.ts';
import { currentSite, officerReference } from '../../sources/state-local-rosters/officer-sites.ts';
import { parseOfficers } from '../../sources/state-local-rosters/site-officers.ts';

export const Unit = z.object({ ...BJurisdictionSchema.shape }).pick({
  source_key: true,
  state: true,
  name: true,
  kind: true,
  census_active: true,
  website: true,
});
export const Ref = z.object({ ...OfficeRefRowSchema.shape }).pick({
  jurisdiction_key: true,
  jurisdiction_kind: true,
  template_key: true,
  office_type_id: true,
  seats: true,
  district_key: true,
  origin: true,
  county_geoid: true,
});
const date = z
  .string()
  .regex(/^\d{4}(?:-\d\d(?:-\d\d)?)?$/u)
  .nullish();
const role = z.object({
  role_id: z.string(),
  jurisdiction_ocdid: z.string(),
  division_ocdid: z.string(),
  start_date: date,
  end_date: date,
});
const leads = z
  .array(
    z.object({
      name: z.string().max(120),
      updated_at: z.iso.datetime({ offset: true }),
      roles: z.array(role).length(1),
      source_urls: z.array(z.string()).max(100),
    }),
  )
  .min(3)
  .max(20);
type Options = { state: Route['state']; today: string; revision: string };
const stem = (name: string) =>
  name
    .toLowerCase()
    .replace(/ (?:charter township|township|borough|county)$/u, '')
    .replaceAll(' ', '_');
// Imprecise dates can restrict use, never extend an officeholder's term.
function edge(value: string, first: boolean) {
  const day =
    value.length === 4
      ? value + (first ? '-01-01' : '-12-31')
      : value.length === 7
        ? value + '-01'
        : value;
  if (!z.iso.date().safeParse(day).success) return null;
  if (first || value.length !== 7) return day;
  const d = new Date(day);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

export function leadIndex(
  units: readonly z.infer<typeof Unit>[],
  refs: readonly z.infer<typeof Ref>[],
  options: Options,
) {
  const { state, today, revision } = options;
  const mi = state === 'MI';
  const hosts = unitHosts(units);
  const local = new Map<string, z.infer<typeof Ref>[]>();
  for (const ref of refs) {
    const key = ref.jurisdiction_key;
    const group = local.get(key) ?? [];
    group.push(ref);
    local.set(key, group);
  }
  const counties = new Map<string, string | null>();
  for (const u of units) {
    if (u.kind !== 'county' || u.state !== state || !u.census_active) continue;
    const ids = new Set(
      (local.get(u.source_key) ?? [])
        .map((r) => r.district_key)
        .filter((k) => /^tiger:county:26\d{3}$/u.test(k)),
    );
    const key = stem(u.name);
    counties.set(
      key,
      ids.size === 1 && !counties.has(key) ? ([...ids][0]?.slice(-5) ?? null) : null,
    );
  }
  return (file: string, raw: unknown) => {
    const match = /^(?:county_([a-z0-9_.-]+?)__)?place_([a-z0-9_.-]+)\.yml$/u.exec(file);
    if (!match || mi !== !!match[1]) return null;
    const county = match[1] ? counties.get(match[1]) : null;
    if (mi && !county) return null;
    const component =
      'country:us/state:' +
      state.toLowerCase() +
      '/' +
      (mi ? 'county:' + String(match[1]) + '/' : '') +
      'place:' +
      String(match[2]);
    const records = leads.safeParse(raw);
    if (!records.success) return null;
    const roles = new Map<string, string>(),
      urls = new Map<string, number>();
    let leadDate = today,
      holdFrom: string | null = null;
    for (const r of records.data) {
      const day = r.updated_at.slice(0, 10);
      if (day > today) return null;
      if (day < leadDate) leadDate = day;
      const pos = r.roles[0];
      if (
        !pos ||
        pos.jurisdiction_ocdid !== 'ocd-jurisdiction/' + component + '/government' ||
        pos.division_ocdid !== 'ocd-division/' + component
      )
        return null;
      if (pos.start_date) {
        const start = edge(pos.start_date, false);
        if (!start || start > today) return null;
      }
      if (pos.end_date) {
        const end = edge(pos.end_date, true);
        if (!end || end <= today) return null;
        if (!holdFrom || holdFrom > end) holdFrom = end;
      }
      const n = parseName(r.name, 'auto'),
        id = nameKey(n.first, n.last);
      if (!id || roles.has(id)) return null;
      roles.set(id, pos.role_id);
      for (const url of new Set(r.source_urls)) {
        if (!rosterPath(url)) continue;
        const u = hosts.get(hostOf(url));
        if (u?.state === state && stem(u.name) === match[2])
          urls.set(url, (urls.get(url) ?? 0) + 1);
      }
    }
    const candidates = [...urls].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]);
    const url = candidates[0]?.[0];
    if (!url || new Set(candidates.map(([link]) => hostOf(link))).size !== 1) return null;
    const unit = hosts.get(hostOf(url));
    if (!unit) return null;
    const group = local.get(unit.source_key) ?? [];
    const district = group[0]?.district_key;
    if (
      group.length !== (mi ? 4 : 2) ||
      !district ||
      (mi && !district.startsWith('tiger:cousub:' + String(county)))
    )
      return null;
    const proposal = RouteSchema.safeParse({
      unit: unit.source_key,
      name: unit.name,
      state,
      district,
      url,
      seats: Math.max(...group.map((r) => r.seats)),
      leadDate,
      revision,
      holdFrom,
    });
    if (!proposal.success) return null;
    const site = officerSite(proposal.data);
    if (!currentSite(site, today)) return null;
    const home = officialUnit(site, hosts);
    const expected = mi ? ['Supervisor', 'Clerk', 'Treasurer', 'Trustee'] : ['Mayor', 'Council'];
    if (!home || !expected.every((r) => officerReference(site, r, group))) return null;
    return {
      route: proposal.data,
      home,
      verify(html: string) {
        const rows = parseOfficers(html, site, today);
        for (const row of rows) {
          const h = row.holder,
            id = h && nameKey(h.first, h.last);
          const prior = id && roles.get(id);
          if (!prior || !row.officeTitle) return 0;
          if (
            row.officeTitle === 'Council'
              ? !['member', 'president'].includes(prior)
              : prior !== (row.officeTitle === 'Trustee' ? 'member' : row.officeTitle.toLowerCase())
          )
            return 0;
        }
        return rows.length;
      },
    };
  };
}
