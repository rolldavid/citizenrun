// A historical inventory of reporting units, not party offices. The two-digit
// assembly district and three-digit election district are inseparable. Neither
// is a 2020 VTD code. A combined return is not a merged precinct.
import { createHash } from 'node:crypto';
import type { BOffice } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { cityEd } from '../nyc-precincts.ts';
import { vtdCounty } from '../../stages/expand/precincts.ts';

export const NYC_BOE_ED =
  'https://vote.nyc/sites/default/files/pdf/election_results/2026/20261103General%20Election/00000500000Citywide%20Governor%20Lieutenant%20Governor%20Citywide%20EDLevel.csv';
export const NYC_DCP_ED =
  'https://data.cityofnewyork.us/resource/wwxk-38u4.json?' +
  new URLSearchParams({ $select: 'elect_dist', $order: 'elect_dist', $limit: '6000' }).toString();
// The geometry is validated separately. The prior mayoral returns corroborate the district, never a party member.
export const NYC_DCP_SHAPES =
  'https://data.cityofnewyork.us/resource/wwxk-38u4.json?' +
  new URLSearchParams({
    $select: 'elect_dist,the_geom',
    $order: 'elect_dist',
    $limit: '6000',
  }).toString();
export const MANHATTAN_BOE_2025 =
  'https://vote.nyc/sites/default/files/pdf/election_results/2025/20251104General%20Election/00100100000New%20York%20Mayor%20Citywide%20EDLevel.csv';
const counties = new Map([
  ['New York', '36061'],
  ['Bronx', '36005'],
  ['Kings', '36047'],
  ['Queens', '36081'],
  ['Richmond', '36085'],
]);
const digest = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');
const id = /^\d{5}$/u;
const district = z.strictObject({
  county: z.enum(['36061', '36005', '36047', '36081', '36085']),
  ad: z.string().regex(/^\d{2}$/u),
  ed: z.string().regex(/^\d{3}$/u),
  combined_into: z.string().regex(id).nullable(),
  on_map: z.boolean(),
});
// Lock this election and the November 2 DCP edition. Changes require review
// before any subsequent map could be compared to this election.
export const NycDistrictInventorySchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('ok'),
    election: z.literal('2026-11-03'),
    map_revision: z.literal('2026-11-02'),
    boe_sha256: z.literal('a29a184bede6ef5dcaa4b21f735be46ad64836c95e8e1f38bea2d235f8bbe524'),
    dcp_sha256: z.literal('f83ae1faaec8dfccacf8e8e7c73dbc27ef230aa7cf47d2959bf9597bd2c6ce43'),
    districts: z
      .array(district)
      .length(4285)
      .refine(
        (rows) =>
          digest(JSON.stringify(rows)) ===
          '7f1cced9be83673a985c30ac6172f5d6078d50d956b271df796c706b9320345b',
      ),
  }),
  z.strictObject({ kind: z.enum(['unavailable', 'refused', 'review']) }),
]);
type Inventory = z.infer<typeof NycDistrictInventorySchema>;

const header =
  'AD|ED|County|EDAD Status|Event|Party/Independent Body|Office/Position Title|District Key|VoteFor|Unit Name|Tally';

// Read just the published public-counter marker for each reporting unit. No
// candidate, write-in, tally or voter data is retained or returned on error.
function reportingUnits(csv: Uint8Array, maps: Uint8Array | 'manhattan-2025') {
  const earlier = maps === 'manhattan-2025';
  try {
    const map = earlier
      ? []
      : z
          .array(z.strictObject({ elect_dist: z.string().regex(id) }))
          .min(1)
          .max(5999)
          .parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(maps)));
    const geo = new Set(map.map((r) => r.elect_dist));
    if (geo.size !== map.length) return null;
    const all = new Map<string, string>(),
      seen = new Set<string>();
    const matched = new Map<string, z.infer<typeof district>>();
    const rows: string[][] = parse(Buffer.from(csv), {
      bom: true,
      skip_empty_lines: true,
      max_record_size: 8192,
    });
    for (const line of rows) {
      if (
        line.length !== 22 ||
        line.slice(0, 11).join('|') !== header ||
        (earlier && line[13] !== 'New York') ||
        line[15] !==
          (earlier ? 'General Election 2025 - 11/04/2025' : 'General Election 2026 - 11/03/2026') ||
        line[16] !== '' ||
        line[17] !== (earlier ? 'Mayor' : 'Governor/Lieutenant Governor') ||
        line[18] !== 'NYC' ||
        line[19] !== '1'
      )
        return null;
      const ad = line[11] ?? '',
        ed = line[12] ?? '',
        county = counties.get(line[13] ?? ''),
        status = line[14] ?? '';
      const key = ad + ed;
      const combined = /^COMBINED INTO (\d{3})\/(\d{2})$/u.exec(status);
      if (
        !county ||
        !/^\d{2}$/u.test(ad) ||
        !/^\d{3}$/u.test(ed) ||
        (!combined && status !== 'IN-PLAY')
      )
        return null;
      const signature = county + ':' + status;
      if (all.has(key) && all.get(key) !== signature) return null;
      all.set(key, signature);
      if (line[20] !== 'Public Counter') continue;
      if (seen.has(key)) return null;
      seen.add(key);
      matched.set(
        key,
        district.parse({
          ad,
          ed,
          county,
          combined_into: combined ? String(combined[2]) + String(combined[1]) : null,
          on_map: geo.has(key),
        }),
      );
    }
    if (all.size !== matched.size || [...geo].some((key) => !matched.has(key))) return null;
    for (const row of matched.values()) {
      if (!row.combined_into) continue;
      const target = matched.get(row.combined_into);
      if (!target || target.county !== row.county || target.combined_into !== null) return null;
    }
    return [...matched.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, r]) => r);
  } catch {
    return null;
  }
}

export function reconcileNycDistricts(csv: Uint8Array, maps: Uint8Array) {
  return reportingUnits(csv, maps);
}
export function priorManhattanReports(csv: Uint8Array) {
  const rows = reportingUnits(csv, 'manhattan-2025');
  return rows?.length ? new Map(rows.map((r) => [r.ad + r.ed, r.combined_into])) : null;
}

export async function readNycElectionFile(ctx: RunContext, url: string) {
  if (![NYC_BOE_ED, NYC_DCP_ED, MANHATTAN_BOE_2025, NYC_DCP_SHAPES].includes(url)) return 'refused';

  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NY',
      class: url === NYC_BOE_ED || url === MANHATTAN_BOE_2025 ? 'adapter' : 'api',
      transientStream: true,
      maxBytes:
        url === NYC_BOE_ED
          ? 16000000
          : url === MANHATTAN_BOE_2025
            ? 3500000
            : url === NYC_DCP_SHAPES
              ? 10000000
              : 256000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (
    result.kind === 'challenge' ||
    result.kind === 'disallowed' ||
    (result.kind === 'error' && result.status === 403)
  )
    return 'refused';
  if (
    result.kind !== 'streamed' ||
    result.status !== 200 ||
    result.aborted ||
    result.finalUrl !== url
  )
    return 'unavailable';
  return Buffer.concat(parts);
}

export async function readNycDistrictInventory(ctx: RunContext): Promise<Inventory> {
  try {
    const map = await readNycElectionFile(ctx, NYC_DCP_ED);
    if (typeof map === 'string') return { kind: map };
    const dcp_sha256 = digest(map);
    if (dcp_sha256 !== NycDistrictInventorySchema.options[0].shape.dcp_sha256.value)
      return { kind: 'review' };
    const csv = await readNycElectionFile(ctx, NYC_BOE_ED);
    if (typeof csv === 'string') return { kind: csv };
    const checked = NycDistrictInventorySchema.safeParse({
      kind: 'ok',
      election: '2026-11-03',
      map_revision: '2026-11-02',
      boe_sha256: digest(csv),
      dcp_sha256,
      districts: reconcileNycDistricts(csv, map),
    });
    return checked.success ? checked.data : { kind: 'review' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function nycDistrictCounts(
  inventory: Inventory,
  offices: readonly Pick<
    BOffice,
    'office_type_id' | 'district_key' | 'jurisdiction_key' | 'placeholder'
  >[],
): Record<string, number> {
  if (inventory.kind !== 'ok') return { [inventory.kind]: 1 };
  const current = new Set<string>();
  const old = new Set<string>(),
    city = new Set(counties.values());
  let placeholders = 0;
  for (const office of offices) {
    const county = vtdCounty(office.district_key);
    if (
      office.office_type_id !== 'party-precinct-committee' ||
      !county ||
      !city.has(county) ||
      !office.jurisdiction_key.startsWith('party:NY:' + county + ':')
    )
      continue;
    if (cityEd(office.district_key)) current.add(office.district_key);
    else old.add(office.district_key);
    if (office.placeholder) placeholders++;
  }
  const rows = inventory.districts;
  return {
    vtd_2020: old.size,
    ...(current.size ? { mapped_2026: current.size } : {}),
    placeholder_rows: placeholders,
    ed_2026: rows.length,
    distinct_ad: new Set(rows.map((r) => r.ad)).size,
    reporting_on_map: rows.filter((r) => r.on_map && !r.combined_into).length,
    reporting_without_map: rows.filter((r) => !r.on_map && !r.combined_into).length,
    combined_on_map: rows.filter((r) => r.on_map && r.combined_into).length,
    combined_without_map: rows.filter((r) => !r.on_map && r.combined_into).length,
  };
}
