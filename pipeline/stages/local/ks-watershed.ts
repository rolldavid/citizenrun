// Places Kansas Watershed District directors from the contact-free owner-save
// directory projection onto verified active watershed-district-board offices
// (K.S.A. 24-1207, 24-1210). Matches each district to a single canonical office
// key by watershed number and name overlap, and tags every holding with one
// canonical directory key so duplicate keys never drop board members as over_seats.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  currentKsWatershed,
  ksWatershed,
  KsWatershedDistrictSchema,
} from '../../sources/state-local-rosters/ks-watershed.ts';
import type { KsWatershedReport } from '../../sources/state-local-rosters/ks-watershed.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const TRAILING_NUMBER_RE = /\b(?:no\.?\s*|#\s*)?(\d{1,3})\s*$/iu;
const STOP_WORDS = new Set([
  'watershed',
  'joint',
  'jt',
  'district',
  'dist',
  'no',
  'of',
  'the',
  'and',
  'creek',
  'creeks',
  'river',
  'drainage',
  'ks',
  'kansas',
]);

function unitWatershedNumber(name: string): number | null {
  const match = TRAILING_NUMBER_RE.exec(name.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 999 ? parsed : null;
}

function significantTokens(name: string): Set<string> {
  const cleaned = name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const out = new Set<string>();
  for (const token of cleaned.split(/\s+/u)) {
    if (token.length >= 2 && !/^\d+$/u.test(token) && !STOP_WORDS.has(token)) {
      out.add(token);
    }
  }
  return out;
}

function namesCompatible(directoryName: string, censusName: string): boolean {
  const a = significantTokens(directoryName);
  const b = significantTokens(censusName);
  if (a.size === 0 || b.size === 0) return false;
  for (const tok of a) {
    if (b.has(tok)) return true;
  }
  return false;
}

export function ksWatershedSeats(input: {
  readonly report: KsWatershedReport;
  readonly units: readonly Pick<
    BJurisdiction,
    'source_key' | 'kind' | 'state' | 'name' | 'census_active'
  >[];
  readonly refs: readonly OfficeRefRow[];
  readonly records: ReadonlyMap<
    string,
    Pick<
      BOffice,
      | 'title'
      | 'partisan'
      | 'seats'
      | 'body_size'
      | 'term_years'
      | 'placeholder'
      | 'district_key'
      | 'jurisdiction_key'
      | 'office_type_id'
    > &
      Partial<Pick<BOffice, 'seat_count_known'>>
  >;
  readonly duplicates: ReadonlySet<string>;
  readonly today: string;
  readonly now: Date;
}): RosterHolding[] {
  const { report } = input;
  if (!currentKsWatershed(report.captured_at, input.today, input.now)) return [];

  const activeUnits = input.units.filter(
    (u) => u.state === 'KS' && u.kind === 'special_district' && u.census_active === true,
  );
  const refByUnit = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (
      ref.office_type_id !== 'soil-water-conservation-board' ||
      ref.template_key !== 'watershed-district-board'
    ) {
      continue;
    }
    refByUnit.set(ref.jurisdiction_key, refByUnit.has(ref.jurisdiction_key) ? null : ref);
  }

  // Index active watershed units strictly by unique watershed number so each
  // district resolves to at most one canonical unit and office key.
  const unitByNumber = new Map<number, (typeof activeUnits)[number] | null>();
  for (const unit of activeUnits) {
    if (!refByUnit.has(unit.source_key)) continue;
    const num = unitWatershedNumber(unit.name);
    if (num === null) continue;
    unitByNumber.set(num, unitByNumber.has(num) ? null : unit);
  }

  const out: RosterHolding[] = [];
  const usedSlugs = new Set<string>();

  for (const rawDistrict of report.districts) {
    const parsedDistrict = KsWatershedDistrictSchema.safeParse(rawDistrict);
    if (!parsedDistrict.success) return [];
    const district = parsedDistrict.data;
    if (district.kind !== 'watershed') continue;

    const unit = unitByNumber.get(district.number) ?? null;
    if (!unit || !namesCompatible(district.name, unit.name)) continue;

    const ref = refByUnit.get(unit.source_key);
    if (
      !ref ||
      usedSlugs.has(ref.slug) ||
      input.duplicates.has(ref.slug) ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'special_district' ||
      ref.term_years !== 3 ||
      ref.schedule !== 'ks_district_conservation_meeting' ||
      ref.track_set !== 'ks_district_meeting' ||
      ref.partisan === true ||
      ref.party !== null
    ) {
      continue;
    }

    const record = input.records.get(ref.slug);
    if (
      !record ||
      record.placeholder ||
      record.title !== `${unit.name} Board` ||
      record.office_type_id !== 'soil-water-conservation-board' ||
      record.jurisdiction_key !== unit.source_key ||
      record.term_years !== 3 ||
      record.partisan !== ref.partisan ||
      record.district_key !== ref.district_key
    ) {
      continue;
    }

    const isUnsized = record.seat_count_known === false;
    if (!isUnsized && district.members.length > record.seats) {
      continue;
    }

    const seenNames = new Set<string>();
    const group: RosterHolding[] = [];
    let valid = true;
    for (const [full, role] of district.members) {
      const holder = holderName(full);
      const key = holder ? nameKey(holder.first, holder.last) : null;
      if (!holder || !key || holder.full !== full || seenNames.has(key)) {
        valid = false;
        break;
      }
      seenNames.add(key);
      group.push({
        kind: 'directory',
        directory: ksWatershed.key,
        officeKey: ref.slug,
        name: full,
        first: holder.first,
        last: holder.last,
        middle: holder.middle,
        suffix: holder.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: ksWatershed.url,
          confidence: 'medium',
          checked_at: report.captured_at,
          quote: [
            `${district.name} #${String(district.number)}`,
            `Board (${String(district.board_size)})`,
            full,
            role,
          ].join(' … '),
          rule_citation: ksWatershed.statute,
        },
      });
    }

    if (valid && group.length === district.members.length) {
      usedSlugs.add(ref.slug);
      out.push(...group);
    }
  }

  return out;
}
