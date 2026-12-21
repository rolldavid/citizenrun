// Private evidence review only. No publication path or district-site fetch.
// A reported website still needs ownership and terms review. A headcount never
// establishes capacity, method (numbered, ward or district-wide) or vacancies.
import {
  BJurisdictionSchema,
  BOfficeSchema,
  type BJurisdiction,
  type BOffice,
} from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  ASK_URL,
  SCHOOL_URL,
  readAskTed,
  type AskTedDistrict,
} from '../../sources/state-local-rosters/tx-askted.ts';
import { texasBoards } from '../../sources/tx-school-boards.ts';
import {
  OFFICE_REFS_FILE,
  OfficeRefRowSchema,
  type OfficeRefRow,
} from '../../stages/shared/office-ref.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';

type Inventory = {
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  offices: readonly BOffice[];
};
function unique<K, V>(map: Map<K, V | null>, key: K, value: V) {
  map.set(key, map.has(key) ? null : value);
}

// Census TIGER unified district GEOID is the state + LEA identifier (Appendix P-3).
// Require the independent TEA name and county witnesses too. A mismatch remains
// a research lead with no office identity, even if it has a unique name.
export function texasBoardQueue(input: Inventory, districts: readonly AskTedDistrict[]) {
  const units = new Map<string, BJurisdiction | null>();
  for (const u of input.units)
    if (u.state === 'TX' && u.census_active) unique(units, u.source_key, u);
  const counties = new Map<string, string | null>();
  const boundaries = new Map<string, OfficeRefRow | null>();
  const boardUnits = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    const u = units.get(ref.jurisdiction_key);
    if (ref.jurisdiction_kind === 'county' && u?.kind === 'county' && ref.county_geoid) {
      const fips = ref.county_geoid;
      if (!counties.has(fips) || counties.get(fips) !== u.source_key)
        unique(counties, fips, u.source_key);
    }
    if (ref.jurisdiction_kind === 'school_district' && ref.office_type_id === 'school-board') {
      unique(boundaries, ref.district_key, ref);
      unique(boardUnits, ref.jurisdiction_key, ref);
    }
  }
  const offices = new Map<string, BOffice | null>();
  for (const o of input.offices) unique(offices, o.slug, o);
  const nces = new Map<string, AskTedDistrict | null>();
  for (const d of districts) if (d.nces) unique(nces, d.nces, d);
  const queue = districts.map((d) => {
    const ref = d.nces && nces.get(d.nces) === d ? boundaries.get('tiger:unsd:' + d.nces) : null;
    const unit = ref && units.get(ref.jurisdiction_key);
    const county = ref?.county_geoid && counties.get(ref.county_geoid);
    const record = ref && offices.get(ref.slug);
    const exact =
      ref &&
      ref.origin === 's04-expand' &&
      unit?.kind === 'school_district' &&
      boardUnits.get(unit.source_key) === ref &&
      unit.name.toUpperCase().replace(/ INDEPENDENT SCHOOL DISTRICT$/, ' ISD') === d.name &&
      county &&
      units.get(county)?.name.toUpperCase() === d.county &&
      record?.office_type_id === 'school-board' &&
      record.jurisdiction_key === unit.source_key &&
      record.district_key === ref.district_key;
    const target = exact ? ref : null;
    const b = texasBoards.find(
      (t) =>
        t.district === d.id &&
        target?.jurisdiction_key === t.pid &&
        target.template_key === t.key &&
        t.tiger === target.district_key &&
        target.county_geoid === t.fips &&
        t.county === d.countyId &&
        t.countyName === d.county &&
        target.seats === 7 &&
        target.body_size === 7 &&
        target.term_years === 3 &&
        target.template_seats === 7 &&
        record?.placeholder === false &&
        record.title === t.name + ' Independent School District Board of Trustees' &&
        record.seats === 7 &&
        record.body_size === 7 &&
        record.term_years === 3,
    );
    const action = !target
      ? 'verify-geography'
      : b
        ? 'review-source-rights'
        : record?.placeholder === false
          ? 'review-board-evidence'
          : d.website
            ? 'verify-site-and-election-method'
            : 'find-district-source';
    return {
      action,
      teaDistrict: d.id,
      name: d.name,
      teaCounty: d.countyId,
      county: d.county,
      nces: d.nces,
      unit: target?.jurisdiction_key ?? null,
      office: target?.slug ?? null,
      reportedHost: d.website,
      records: d.records,
      currentTerms: d.currentTerms,
      verifiedPendingRights: b ? d.pending.length : 0,
      methodSource: b?.source ?? null,
      termSource: ASK_URL,
      siteSource: SCHOOL_URL,
    };
  });
  const order = [
    'verify-site-and-election-method',
    'find-district-source',
    'verify-geography',
    'review-board-evidence',
    'review-source-rights',
  ];
  return queue.sort(
    (a, b) =>
      order.indexOf(a.action) - order.indexOf(b.action) ||
      b.currentTerms - a.currentTerms ||
      a.teaDistrict.localeCompare(b.teaDistrict),
  );
}

/** Operator-only entry point with a read-only stage bucket and ordinary policy fetcher.
 * Returns counts and public institution identifiers only. Never reuse a stale queue. */
export async function reviewTexasBoards(ctx: RunContext) {
  const units = await loadStageRows(ctx, 's01-base', 'TX', 'jurisdictions', BJurisdictionSchema);
  const refs = await loadStageRows(ctx, 's04-expand', 'TX', OFFICE_REFS_FILE, OfficeRefRowSchema);
  const offices = await loadStageRows(ctx, 's04-expand', 'TX', 'offices', BOfficeSchema);
  if (!units?.length || !refs?.length || !offices?.length) return null;
  const districts = await readAskTed(ctx);
  return districts
    ? {
        checkedAt: ctx.now.toISOString(),
        queue: texasBoardQueue({ units, refs, offices }, districts),
      }
    : null;
}
