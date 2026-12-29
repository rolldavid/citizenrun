// Election schedules can corroborate office labels. They do not establish service,
// a vacancy, current electoral boundaries, or even the cycle of an undated export.
import { addDays } from '@citizenrun/rules';
import type { BOffice, BJurisdiction } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { scheduledYearUrl } from '../../collect/recipes/named/aspnet.ts';
import { SnapshotSidecarSchema } from '../../crawlers/archiver.ts';
import { bodySha256, indexRawFilings, snapshotsOfDay } from '../../filings/raw-snapshot.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';

import { washingtonPrecinct } from '../../sources/wa-precincts.ts';
import { precinctDistrictKey } from '../../sources/precinct-keys.ts';
import { PRECINCT_OFFICE_TYPE as precinct, vtdCounty } from '../expand/precincts.ts';
type Office = Pick<
  BOffice,
  | 'slug'
  | 'district_key'
  | 'jurisdiction_key'
  | 'title'
  | 'office_type_id'
  | 'placeholder'
  | 'seats'
  | 'term_years'
  | 'party_selection'
>;
type Unit = Pick<BJurisdiction, 'source_key' | 'state' | 'name' | 'kind'>;
// Expansion supplies both forms for the precinct ramp. A county alternative
// and the voting districts of the same party must never be counted together.
function withPrecincts(offices: readonly Office[]) {
  const units = new Set<string>();
  for (const office of offices) {
    if (office.office_type_id === precinct && precinctDistrictKey(office.district_key))
      units.add(office.jurisdiction_key);
  }
  return units;
}

export function partyInventory(offices: readonly Office[]) {
  const expanded = withPrecincts(offices);
  const counts = {
    placeholder: 0,
    county_approx: 0,
    precinct_vtd: 0,
    other_precinct: 0,
    other_party: 0,
  };
  for (const o of offices) {
    if (o.office_type_id !== precinct && o.office_type_id !== 'party-committee') continue;
    if (
      o.office_type_id === precinct &&
      o.district_key === 'county_approx:' + o.jurisdiction_key &&
      expanded.has(o.jurisdiction_key)
    )
      continue;
    if (o.placeholder) counts.placeholder++;
    else if (o.office_type_id !== precinct) counts.other_party++;
    else if (o.district_key.startsWith('county_approx:')) counts.county_approx++;
    else if (precinctDistrictKey(o.district_key)) counts.precinct_vtd++;
    else counts.other_precinct++;
  }
  return counts;
}

const source = 'wa-scheduled-races',
  url = 'https://voter.votewa.gov/ScheduledRaces.aspx';
const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const header = ['District', 'Lead County', 'County', 'Office', 'Term', 'Incumbent', 'Filing Fee'];
const role = ' Precinct Committee Officer, Precinct ';

function insert(map: Map<string, string | null>, key: string, value: string) {
  map.set(key, map.has(key) ? null : value);
}

export function compareWaSchedule(
  bytes: Uint8Array,
  offices: readonly Office[],
  units: readonly Unit[],
) {
  const byKey = new Map<string, string | null>(),
    byName = new Map<string, string | null>();
  for (const u of units) {
    const m = /^party:WA:53\d{3}:(democratic|republican)$/u.exec(u.source_key);
    if (!m || u.kind !== 'party' || u.state !== 'WA') continue;
    const suffix = m[1] === 'democratic' ? ' County Democratic Party' : ' County Republican Party';
    if (!u.name.endsWith(suffix)) continue;
    insert(byKey, u.source_key, u.name);
    insert(byName, norm(u.name.slice(0, -suffix.length)) + ':' + String(m[1]), u.source_key);
  }
  const expanded = withPrecincts(offices);
  const labels = new Map<string, string | null>(),
    standins = new Set<string>(),
    districts = new Map<string, string | null>();
  for (const o of offices) {
    const name = byKey.get(o.jurisdiction_key);
    if (
      !name ||
      o.placeholder ||
      o.office_type_id !== precinct ||
      o.seats !== 1 ||
      o.term_years !== 2 ||
      o.party_selection !== 'primary_ballot'
    )
      continue;
    if (o.district_key === 'county_approx:' + o.jurisdiction_key) {
      if (!expanded.has(o.jurisdiction_key)) standins.add(o.jurisdiction_key);
      continue;
    }
    if (
      vtdCounty(o.district_key) !== o.jurisdiction_key.split(':')[2] ||
      (!/^tiger:vtd:53\d{3}[a-zA-Z0-9]{6}$/u.test(o.district_key) &&
        !washingtonPrecinct(o.district_key)) ||
      !o.title.startsWith(name + role)
    )
      continue;
    const label = norm(o.title.slice((name + role).length));
    if (!label) continue;
    const district = o.jurisdiction_key + ':' + o.district_key;
    insert(districts, district, o.slug);
    insert(labels, o.jurisdiction_key + ':' + label, district);
  }
  let rows: string[][];
  try {
    rows = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
      skip_empty_lines: true,
      max_record_size: 8192,
    });
  } catch {
    return null;
  }
  const first = rows.shift();
  if (first?.length !== header.length || !header.every((s, i) => first[i] === s)) return null;
  const seen = new Map<string, string | null>();
  const counts = {
    source_rows: 0,
    invalid: 0,
    duplicate_rows: 0,
    duplicate_keys: 0,
    county_approx: 0,
    ambiguous: 0,
    unmatched: 0,
    exact_labels: 0,
  };
  for (const row of rows) {
    const [district = '', lead = '', county = '', office = '', term = '', , fee = ''] = row.map(
      (value, i) => (i === 5 ? '' : norm(value)),
    );
    const m =
      /^(?:precinct committee officer *- *(democratic|republican)|(democrat(?:ic)?|republican) precinct committee officer)$/u.exec(
        office.replace(/[–—\u2011]/gu, '-'),
      );
    if (!m) continue;
    counts.source_rows++;
    const party = (m[1] ?? m[2]) === 'republican' ? 'republican' : 'democratic';
    const unit = byName.get(county + ':' + party);
    if (!unit || !district) {
      counts.invalid++;
      continue;
    }
    const key = unit + ':' + district;
    if (seen.has(key)) counts.duplicate_rows++;
    insert(
      seen,
      key,
      lead === county && term === '2-year regular term, partisan' && fee === '$0.00' ? unit : '',
    );
  }
  for (const [key, unit] of seen) {
    const district = labels.get(key);
    if (unit === null) counts.duplicate_keys++;
    else if (!unit) counts.invalid++;
    else if (standins.has(unit)) counts.county_approx++;
    else if (district === undefined) counts.unmatched++;
    else if (!district || !districts.get(district)) counts.ambiguous++;
    else counts.exact_labels++;
  }
  return counts.source_rows ? counts : null;
}

const STEM_PART_RE = /^(\d{6}Z)(?:-(\d{4}))?$/u;

function parseWaScheduleStem(
  stem: string,
): { readonly time: string; readonly year: number | null } | null {
  const match = STEM_PART_RE.exec(stem);
  if (match?.[1] === undefined) return null;
  const year = match[2] !== undefined ? Number(match[2]) : null;
  if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) return null;
  return { time: match[1], year };
}

function isValidWaScheduleUrl(metaUrl: string, stemYear: number | null): boolean {
  if (stemYear !== null) {
    return metaUrl === scheduledYearUrl(url, stemYear);
  }
  if (metaUrl === url) return true;
  try {
    const parsed = new URL(metaUrl);
    if (
      parsed.origin + parsed.pathname !== url ||
      [...parsed.searchParams.keys()].join(',') !== 'y'
    ) {
      return false;
    }
    const y = parsed.searchParams.get('y') ?? '';
    return /^\d{4}$/u.test(y) && Number(y) >= 2000 && Number(y) <= 2100;
  } catch {
    return false;
  }
}

/**
 * Selects the stem to verify for Washington precinct committee officers on `day`.
 *
 * When a day holds per-year captures (`<HHMMSS>Z-2026`..`-2032`), prefer the newest capture batch's
 * nearest even-year export (`>= now.getUTCFullYear()`, since WA PCOs are elected on even years),
 * falling back to another even-year export or the legacy bare `<HHMMSS>Z` stem.
 */
function selectWaScheduleStem(stems: readonly string[], now: Date): string | undefined {
  if (stems.length === 0) return undefined;
  const parsed = stems
    .map((stem) => ({ stem, info: parseWaScheduleStem(stem) }))
    .filter(
      (
        entry,
      ): entry is {
        readonly stem: string;
        readonly info: { readonly time: string; readonly year: number | null };
      } => entry.info !== null,
    );
  if (parsed.length === 0) return [...stems].sort().at(-1);

  const latestTime = [...new Set(parsed.map((p) => p.info.time))].sort().at(-1);
  const latestBatch = parsed.filter((p) => p.info.time === latestTime);
  const bare = latestBatch.find((p) => p.info.year === null);
  const yearEntries = latestBatch
    .filter(
      (
        p,
      ): p is {
        readonly stem: string;
        readonly info: { readonly time: string; readonly year: number };
      } => p.info.year !== null,
    )
    .sort((a, b) => a.info.year - b.info.year);

  if (yearEntries.length === 0) return bare?.stem;

  const currentYear = now.getUTCFullYear();
  const evenUpcoming = yearEntries.find((p) => p.info.year % 2 === 0 && p.info.year >= currentYear);
  if (evenUpcoming !== undefined) return evenUpcoming.stem;
  const anyEven = [...yearEntries].reverse().find((p) => p.info.year % 2 === 0);
  return anyEven?.stem ?? bare?.stem ?? yearEntries[yearEntries.length - 1]?.stem;
}

// Only the newest capture is eligible. A broken or missing newest copy must not
// silently select older observations. Resolve the archiver's unchanged pointer by hash.
export async function waSchedule(
  bucket: DataBucket,
  now: Date,
  offices: readonly Office[],
  units: readonly Unit[],
): Promise<Record<string, number>> {
  const index = await indexRawFilings(bucket, 'WA', source);
  const day = [...index.keys()].sort().at(-1);
  if (!day || day < addDays(now.toISOString().slice(0, 10), -7)) return { unavailable: 1 };
  const invalid = { invalid_capture: 1 };
  const entry = index.get(day);
  const stem = entry && selectWaScheduleStem([...entry.sidecars.keys()], now);
  const key = stem && entry.sidecars.get(stem);
  if (!key || !stem) return invalid;
  const stemInfo = parseWaScheduleStem(stem);
  if (stemInfo === null) return invalid;
  try {
    const meta = await bucket.getJson(key, SnapshotSidecarSchema);
    if (
      !meta ||
      meta.status !== 200 ||
      !isValidWaScheduleUrl(meta.url, stemInfo.year) ||
      meta.fetched_at.slice(0, 10) !== day ||
      meta.fetched_at.slice(11, 19).replaceAll(':', '') + 'Z' !== stemInfo.time ||
      Date.parse(meta.fetched_at) > now.getTime() ||
      meta.bytes > 20_000_000
    )
      return invalid;
    const snapshots = await snapshotsOfDay(bucket, index, day);
    const snap = snapshots.find(
      (candidate) =>
        candidate.url === meta.url &&
        candidate.fetchedAt === meta.fetched_at &&
        candidate.sha256 === meta.sha256 &&
        candidate.bodyKey.endsWith('.csv'),
    );
    if (!snap) return invalid;
    const bytes = await bucket.getBytes(snap.bodyKey);
    if (!bytes || bytes.length !== meta.bytes || bodySha256(bytes) !== meta.sha256) return invalid;
    return compareWaSchedule(bytes, offices, units) ?? { format: 1 };
  } catch (error) {
    if (error instanceof BucketJsonError) return invalid;
    throw error;
  }
}
