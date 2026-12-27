// A short legal name such as "Utility District" cannot establish which
// statute governs the board. Require independent, unique classifications
// from TCEQ and the Comptroller and the same active Census unit and county.
import { nameKey, type FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  districtNameKey,
  SdDistrictSchema,
  SdHolderRowSchema,
  SPDPID_BASE_URL,
  SPDPID_FILES,
} from '../../sources/sd-rosters.ts';
import { TX_WATER_PAGE, TexasWaterSchema, type TexasWaterRow } from '../../sources/tx-water.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { readRosterState, type RosterRead } from '../local/state.ts';
import { matchUnit } from './match.ts';
import type { ExpandUnit } from './units.ts';

const roster = z.strictObject({
  districts: z.array(SdDistrictSchema).max(50_000),
  holders: z.array(SdHolderRowSchema).max(200_000),
});
const MUD = 'Municipal Utility District';
const entity = SPDPID_BASE_URL + SPDPID_FILES.entity;
const board = SPDPID_BASE_URL + SPDPID_FILES.relatedParty;

function key(name: string) {
  // This is a spelling expansion, never a legal classification.
  return districtNameKey(name).replace(/\bud\b/gu, 'utility district');
}
function single<T>(rows: readonly T[], index: (row: T) => string) {
  const byKey = new Map<string, T | null>();
  for (const row of rows) {
    const k = index(row);
    if (k) byKey.set(k, byKey.has(k) ? null : row);
  }
  return byKey;
}
function current<T>(read: RosterRead<T>, source: RosterRead<T>['source'], now: Date) {
  const age = now.getTime() - Date.parse(read.read_at);
  return (
    read.state === 'TX' &&
    read.source === source &&
    read.read_at.slice(0, 10) === read.read_on &&
    age >= 0 &&
    age <= 14 * 86400000
  );
}

export type TexasWaterMatch = {
  readonly unit: string;
  readonly district: string;
  readonly county: string;
  readonly name: string;
  readonly index: number;
  readonly proof: FieldMetaRow;
};

function confirmedRule(out: TemplateOutput, now: Date) {
  if (out.state !== 'TX') return;
  const blocks = out.template.special_districts;
  const i = blocks.findIndex((b) => b.key === 'municipal-utility-district');
  const block = blocks[i],
    entry = block?.offices[0];
  if (
    !block ||
    !block.elected.value ||
    block.offices.length !== 1 ||
    !entry ||
    entry.key !== 'municipal-utility-district-directors' ||
    entry.placeholder === true ||
    entry.office_type !== 'water-district-board' ||
    entry.seats.arrangement !== 'at_large' ||
    entry.seats.count?.value !== 5 ||
    entry.body_size?.value !== 5 ||
    entry.term_years?.value !== 4 ||
    entry.district !== null ||
    entry.applies_to !== null
  )
    return;
  for (const part of [
    'enabling_statute',
    'elected',
    'offices.0.seats.count',
    'offices.0.body_size',
    'offices.0.term_years',
    'offices.0.partisan',
  ]) {
    const mark = out.grounded['special_districts.' + String(i) + '.' + part];
    if (
      !mark?.grounded ||
      (mark.reason !== 'grounded' && mark.reason !== 'carried') ||
      !mark.checked_at ||
      !mark.text_sha256
    )
      return;
    const age = now.getTime() - Date.parse(mark.checked_at);
    if (!Number.isFinite(age) || age < 0 || age >= 14 * 86400000) return;
  }
  return { index: i, functions: block.classifier.function_names };
}

type Sources = {
  water: RosterRead<TexasWaterRow[]>;
  reports: RosterRead<z.infer<typeof roster>>;
};

export function confirmTexasWater(
  units: readonly ExpandUnit[],
  out: TemplateOutput,
  now: Date,
  { water, reports }: Sources,
) {
  const result = new Map<string, TexasWaterMatch>();
  const rule = confirmedRule(out, now);
  if (!rule || !current(water, 'tx_water', now) || !current(reports, 'special_districts', now))
    return result;
  const authorities = single(water.payload, (r) => key(r.distict_name));
  const ids = single(water.payload, (r) => r.district_number);
  const districtByName = single(reports.payload.districts, (r) => key(r.name));
  const districtById = single(reports.payload.districts, (r) => r.district_id);
  const all = units.filter((u) => u.kind === 'special_district');
  const named = single(all, (u) => key(u.name));
  const countyNames = single(
    units.filter((u) => u.kind === 'county'),
    (u) => u.name.toUpperCase().replace(/ COUNTY$/u, ''),
  );
  const members = new Map<string, typeof reports.payload.holders>();
  for (const h of reports.payload.holders) {
    const list = members.get(h.district_id) ?? [];
    list.push(h);
    members.set(h.district_id, list);
  }
  for (const unit of all) {
    if (
      !unit.censusActive ||
      !unit.functionName ||
      !rule.functions.includes(unit.functionName) ||
      !unit.countyGeoid?.startsWith('48') ||
      !/^census:\d{6}$/u.test(unit.key) ||
      matchUnit(unit, out.template).kind !== 'none'
    )
      continue;
    const name = key(unit.name);
    if (!/\butility district(?: \d+)?$/u.test(name) || named.get(name) !== unit) continue;
    const t = authorities.get(name),
      d = districtByName.get(name);
    if (
      !t?.county ||
      !d ||
      t.activity_status !== 'Active' ||
      t.district_type !== MUD ||
      ids.get(t.district_number) !== t ||
      districtById.get(d.district_id) !== d ||
      d.kind !== MUD ||
      d.source_url !== entity ||
      d.source !== 'tx-spdpid' ||
      d.state !== 'TX' ||
      !d.report_year ||
      d.report_year > now.getUTCFullYear() ||
      d.report_year < now.getUTCFullYear() - 1 ||
      d.county_geoids?.length !== 1 ||
      d.county_geoids[0] !== unit.countyGeoid ||
      countyNames.get(t.county.toUpperCase())?.countyGeoid !== unit.countyGeoid ||
      districtNameKey(unit.name) !== districtNameKey(d.name)
    )
      continue;
    // The statute establishes five seats. The filing can veto a mismatch,
    // but the number of people reported can never establish board size.
    const directors = members.get(d.district_id) ?? [];
    if (
      directors.length !== 5 ||
      directors.some(
        (h) =>
          h.state !== 'TX' ||
          h.source !== 'tx-spdpid' ||
          h.source_url !== board ||
          h.district_name !== d.name ||
          h.report_year !== d.report_year ||
          h.read_on !== reports.read_on ||
          h.selection === 'appointed' ||
          h.seat !== null ||
          h.term_start !== null ||
          h.term_end !== null,
      )
    )
      continue;
    const names = new Set(directors.map((h) => nameKey(h.first_name, h.last_name)));
    if (names.size !== 5 || names.has(null)) continue;
    const checked_at = water.read_at < reports.read_at ? water.read_at : reports.read_at;
    result.set(unit.key, {
      unit: unit.key,
      district: unit.ownDistrictKey,
      county: unit.countyGeoid,
      name: unit.name,
      index: rule.index,
      proof: {
        source_url: TX_WATER_PAGE,
        second_source_url: d.source_url,
        checked_at,
        confidence: 'medium',
        quote: [
          t.district_number,
          t.distict_name,
          t.district_type,
          t.county,
          t.activity_status,
        ].join(' | '),
        rule_citation:
          'TCEQ ' +
          t.district_number +
          ', Comptroller ' +
          d.district_id +
          ' (' +
          String(d.report_year) +
          ')',
      },
    });
  }
  return result;
}

export async function texasWaterAssignments(
  ctx: RunContext,
  units: readonly ExpandUnit[],
  out: TemplateOutput,
) {
  const [water, reports] = await Promise.all([
    readRosterState(ctx, 'TX', 'tx_water', TexasWaterSchema),
    readRosterState(ctx, 'TX', 'special_districts', roster),
  ]);
  if (!water || !reports) return new Map<string, TexasWaterMatch>();
  const found = confirmTexasWater(units, out, ctx.now, { water, reports });
  ctx.log.info('expand.tx_water', {
    state: 'TX',
    confirmed: found.size,
    water: water.read_on,
    comptroller: reports.read_on,
  });
  return found;
}

/**
 * Identifies Census-inactive Texas special-district units (`censusActive === false`) that
 * unambiguously match an `Active` TCEQ water district in the same county and match no `Inactive`
 * TCEQ record in that county. Restores active Texas water districts hidden by the Census flag.
 */
export function findTxWaterReactivatedUnits(
  units: readonly ExpandUnit[],
  waterRows: readonly TexasWaterRow[],
): ReadonlySet<string> {
  if (waterRows.length === 0) return new Set();
  const countyByName = single(
    units.filter((u) => u.kind === 'county'),
    (u) => u.name.toUpperCase().replace(/ COUNTY$/u, ''),
  );
  const activeByKey = new Map<string, TexasWaterRow[]>();
  const inactiveByKey = new Map<string, TexasWaterRow[]>();
  for (const row of waterRows) {
    const k = key(row.distict_name);
    if (k === '') continue;
    const map = row.activity_status === 'Active' ? activeByKey : inactiveByKey;
    const list = map.get(k) ?? [];
    list.push(row);
    map.set(k, list);
  }
  const matchesRowCounty = (unitCounty: string | null, row: TexasWaterRow): boolean => {
    if (!unitCounty || !row.county) return false;
    return countyByName.get(row.county.toUpperCase())?.countyGeoid === unitCounty;
  };
  const reactivated = new Set<string>();
  for (const unit of units) {
    if (unit.kind !== 'special_district' || unit.censusActive !== false || !unit.countyGeoid) {
      continue;
    }
    const k = key(unit.name);
    if (k === '') continue;
    const inactiveMatches = (inactiveByKey.get(k) ?? []).filter((r) =>
      matchesRowCounty(unit.countyGeoid, r),
    );
    if (inactiveMatches.length > 0) continue;
    const activeMatches = (activeByKey.get(k) ?? []).filter((r) =>
      matchesRowCounty(unit.countyGeoid, r),
    );
    if (activeMatches.length === 1) {
      reactivated.add(unit.key);
    }
  }
  return reactivated;
}

/**
 * Reads the stored Texas TCEQ `tx_water` roster snapshot from the bucket without making network
 * requests and returns unit keys for Census-inactive Texas special districts that TCEQ lists as
 * Active in the same county.
 */
export async function txWaterReactivatedUnits(
  ctx: RunContext,
  units: readonly ExpandUnit[],
): Promise<ReadonlySet<string>> {
  const water = await readRosterState(ctx, 'TX', 'tx_water', TexasWaterSchema);
  if (!water) return new Set();
  const reactivated = findTxWaterReactivatedUnits(units, water.payload);
  ctx.log.info('expand.tx_water_reactivated', {
    state: 'TX',
    water: water.read_on,
    reactivatedUnits: reactivated.size,
  });
  return reactivated;
}
