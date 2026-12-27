import { evaluateRosterTurnover, isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  GA_SHERIFFS,
  gaCurrent,
  gaMerged,
  gaSheriff,
} from '../../sources/state-local-rosters/ga-sheriffs.ts';
import {
  wvOffices,
  wvOfficeDay,
  wvOfficeHoldPeriod,
  wvOfficePostTerm,
  wvOfficeTermPeriod,
  wvOfficerFact,
} from '../../sources/state-local-rosters/wv-officers.ts';
import { GA_TAX, gaTaxFact, gaTaxPeriod } from '../../sources/state-local-rosters/ga-tax.ts';
import { GA_CLERKS, gaClerk, gaClerkParty } from '../../sources/state-local-rosters/ga-clerks.ts';
import {
  caCountySources,
  caCountyFact,
  caCountyHoldPeriod,
  caCountyPeriod,
  caCountyTermPeriod,
  caCountyTermWindow,
  type CaCountySource,
} from '../../sources/state-local-rosters/ca-county.ts';
import {
  VA_CIRCUIT,
  vaCircuitFact,
  vaCircuitPeriod,
} from '../../sources/state-local-rosters/va-circuit.ts';
import {
  VA_SHERIFFS,
  vaSheriffFact,
  vaSheriffHoldPeriod,
  vaSheriffPeriod,
  vaSheriffTermEnd,
  vaSheriffTermPeriod,
} from '../../sources/state-local-rosters/va-sheriffs.ts';
import { SC_DIRECTORY, scRule } from '../../sources/state-local-rosters/sc-county.ts';
import type { DirectoryRow } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

// Single-seat county offices where the public directory states the current
// holder but does not establish individual term dates. Rebuild each observation from
// its source-specific quote before joining on county name, GEOID and office.
const rules = [
  ...wvOffices.map((s) => ({
    ...s,
    period: (day: string) => wvOfficeTermPeriod(s, day),
    holdPeriod: (day: string) => wvOfficeHoldPeriod(s, day),
    allowHeldRead: true,
    termEnd: s.termEnd,
    fact: (parts: readonly string[], day: string) => wvOfficerFact(s, parts, day),
  })),
  {
    key: GA_TAX.key,
    template: 'tax-commissioner',
    type: 'county-treasurer',
    period: gaTaxPeriod,
    fact: gaTaxFact,
  },
  {
    key: GA_SHERIFFS.key,
    template: 'sheriff',
    type: 'sheriff',
    period: gaCurrent,
    fact: gaSheriff,
  },
  {
    key: GA_CLERKS.key,
    template: 'clerk-of-superior-court',
    type: 'county-row-other',
    period: gaCurrent,
    fact: gaClerk,
  },
  {
    key: VA_CIRCUIT.key,
    template: 'county-clerk-of-circuit-court',
    type: 'county-row-other',
    period: vaCircuitPeriod,
    fact: vaCircuitFact,
  },
  {
    key: VA_SHERIFFS.key,
    template: 'county-sheriff',
    type: 'sheriff',
    period: vaSheriffPeriod,
    fact: vaSheriffFact,
  },
  ...caCountySources.map((s) => ({
    ...s,
    period: (day: string) => caCountyTermPeriod(s, day),
    holdPeriod: (day: string) => caCountyHoldPeriod(s, day),
    allowHeldRead: true,
    termEnd: s.termEnd,
    fact: (parts: readonly string[], day: string) => caCountyFact(s, parts, day),
  })),
];
const wvOfficeByKey: ReadonlyMap<string, (typeof wvOffices)[number]> = new Map<
  string,
  (typeof wvOffices)[number]
>(wvOffices.map((s) => [s.key, s]));
const caCountyByKey = new Map<string, CaCountySource>(caCountySources.map((s) => [s.key, s]));
const known = new Map(rules.map((s) => [s.key, s]));
export const singleCountySource = (key: string) => key === SC_DIRECTORY.key || known.has(key);

export function singleCountyParty(row: DirectoryRow): 'democratic' | 'republican' | null {
  if (row.directory === GA_CLERKS.key) return gaClerkParty(row.party);
  if (row.directory === VA_SHERIFFS.key)
    return row.party === 'D' ? 'democratic' : row.party === 'R' ? 'republican' : null;
  return null;
}

export function singleCountySeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
  >;
}) {
  const result = new Map<
    DirectoryHolder,
    { unit: string; slug: string; party?: string; termEnd?: string }
  >();
  if (!input.refs || !input.records) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if ((unit.kind !== 'county' && unit.kind !== 'city') || unit.census_active !== true) continue;
    const key = unit.state + '|' + unit.kind + '|' + unit.name;
    units.set(key, units.has(key) ? null : unit.source_key);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (
      !ref.template_key ||
      (ref.jurisdiction_kind !== 'county' && ref.jurisdiction_kind !== 'city')
    )
      continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const r of input.rows) {
    if (!singleCountySource(r.directory)) continue;
    const id =
      r.directory +
      '|' +
      r.unit_name +
      (r.directory === SC_DIRECTORY.key ? '|' + (r.office_title ?? '') : '');
    unique.set(id, unique.has(id) ? null : r);
  }
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const rule =
      row.directory === SC_DIRECTORY.key ? scRule(row.office_title) : known.get(row.directory);
    const caSource = caCountyByKey.get(row.directory);
    const countyName = row.unit_name.replace(/ County$/u, '');
    const caTermEnd =
      caSource !== undefined ? caCountyTermWindow(caSource, countyName, row.as_of).termEnd : null;
    const wvOffice = wvOfficeByKey.get(row.directory);
    const isVaSheriff = row.directory === VA_SHERIFFS.key;
    const vaSheriffKind: 'county' | 'city' = row.unit_kind === 'city' ? 'city' : 'county';
    const datedTurnover =
      caSource !== undefined && caTermEnd !== null
        ? { termEnd: caTermEnd, readPeriod: (day: string) => caCountyPeriod(caSource, day) }
        : isVaSheriff
          ? { termEnd: vaSheriffTermEnd(vaSheriffKind), readPeriod: vaSheriffPeriod }
          : undefined;
    const turnover =
      datedTurnover !== undefined
        ? evaluateRosterTurnover({
            termEnd: datedTurnover.termEnd,
            today: input.today,
            asOf: row.as_of ?? null,
          })
        : null;
    const postTermDated =
      (turnover !== null &&
        turnover.status === 'current' &&
        turnover.reason === 'dated_after_term_end') ||
      (wvOffice !== undefined &&
        wvOfficeDay(input.today) &&
        wvOfficePostTerm(wvOffice, row.quote, row.first_seen_on ?? null));
    const inPeriod = (day: string): boolean =>
      caSource !== undefined
        ? caCountyTermPeriod(caSource, day, countyName, row.as_of)
        : isVaSheriff
          ? vaSheriffTermPeriod(vaSheriffKind, day)
          : rule !== undefined && rule !== null && rule.period(day);
    const inHold = (day: string): boolean =>
      caSource !== undefined
        ? caCountyHoldPeriod(caSource, day, 60, countyName, row.as_of)
        : isVaSheriff
          ? vaSheriffHoldPeriod(vaSheriffKind, day)
          : rule !== undefined && rule !== null && 'holdPeriod' in rule && rule.holdPeriod(day);
    const activeOrHeld =
      rule !== undefined &&
      rule !== null &&
      (postTermDated || inPeriod(input.today) || inHold(input.today));
    if (!rule || !activeOrHeld) continue;
    const fact = rule.fact(row.quote.split(' … '), row.read_on);
    const validReadOn =
      postTermDated && datedTurnover !== undefined
        ? datedTurnover.readPeriod(row.read_on)
        : postTermDated && wvOffice !== undefined
          ? wvOfficeDay(row.read_on)
          : isVaSheriff
            ? vaSheriffHoldPeriod(vaSheriffKind, row.read_on)
            : 'allowHeldRead' in rule && rule.allowHeldRead
              ? inHold(row.read_on)
              : inPeriod(row.read_on);
    if (
      !fact ||
      row.unit_kind !== fact.row.unit.kind ||
      (row.directory === VA_CIRCUIT.key &&
        (!row.as_of || Date.parse(input.today) - Date.parse(row.as_of) > 7 * 86400000)) ||
      (row.directory === VA_SHERIFFS.key &&
        (!row.as_of || Date.parse(input.today) - Date.parse(row.as_of) > 60 * 86400000)) ||
      row.unit_name !== fact.row.unit.name ||
      row.office_title !== fact.row.officeTitle ||
      row.source_url !== fact.row.sourceUrl ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      row.term_years !== null ||
      row.council_term !== undefined ||
      row.roster_party !== (singleCountyParty(fact.row) ?? undefined) ||
      row.as_of !== (fact.row.asOf ?? undefined) ||
      row.role !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.seat !== null ||
      !validReadOn ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = fact.holder;
    if (
      h.full !== row.name ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    // Only the Virginia directories also identify independent
    // cities by both county-equivalent code and place boundary.
    const place = 'place' in fact && typeof fact.place === 'string' ? fact.place : undefined;
    // Georgia's merged counties name their city unit, its key and its boundary.
    const merged =
      fact.row.unit.state === 'GA'
        ? [...gaMerged.values()].find((m) => m.name === fact.row.unit.name)
        : undefined;
    const kind = place || merged ? 'city' : 'county';
    if (
      row.unit_kind !== kind ||
      (place && row.directory !== VA_CIRCUIT.key && row.directory !== VA_SHERIFFS.key)
    )
      continue;
    const unit = units.get(fact.row.unit.state + '|' + kind + '|' + fact.row.unit.name);
    if (!unit || (merged && unit !== merged.unit)) continue;
    const template = merged
      ? 'consolidated-' + rule.template
      : place
        ? rule.template.replace(/^county-/u, 'city-')
        : rule.template;
    const ref = refs.get(unit + '|' + template);
    const boundary =
      merged?.district ?? (place ? 'tiger:place:' + place : 'tiger:county:' + fact.fips);
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== kind ||
      ref.office_type_id !== rule.type ||
      ref.county_geoid !== fact.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title === fact.row.unit.name + ' ' + row.office_title &&
      office.district_key === boundary
    ) {
      const party = office.partisan === true ? row.roster_party : null;
      const ruleTermEnd =
        caTermEnd !== null
          ? caTermEnd
          : isVaSheriff
            ? vaSheriffTermEnd(vaSheriffKind)
            : 'termEnd' in rule
              ? rule.termEnd
              : undefined;
      const termEnd = !postTermDated ? ruleTermEnd : undefined;
      result.set(row, {
        unit,
        slug: ref.slug,
        ...(party ? { party } : {}),
        ...(termEnd ? { termEnd } : {}),
      });
    }
  }
  return result;
}
