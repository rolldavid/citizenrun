// The Alabama archive is a zip of county workbooks. Only bind a county-wide
// return when the title and the one reporting workbook identify the same county.
// New Mexico's statewide export groups by contest_id before summing divisions.
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { bindGeneral } from './legislative-contest.ts';
import type { ContestTally, ResultsState } from './types.ts';

// Regular cycles in data/templates/AL/{counties,courts}.yaml. Shared office
// types (notably clerk and coroner) require the full canonical title as well.
const roles = new Map([
  ['SHERIFF', { type: 'sheriff', first: 2026, every: 4 }],
  ['CORONER', { type: 'county-row-other', first: 2026, every: 4 }],
  ['CIRCUIT CLERK', { type: 'county-row-other', first: 2030, every: 6 }],
  ['JUDGE OF PROBATE', { type: 'trial-judge', first: 2030, every: 6 }],
  ['REVENUE COMMISSIONER', { type: 'county-assessor', first: 2026, every: 6 }],
  ['TAX ASSESSOR', { type: 'county-assessor', first: 2026, every: 6 }],
  ['TAX COLLECTOR', { type: 'county-treasurer', first: 2026, every: 6 }],
]);

// Measured primary and primary-runoff exports, excluding district specials.
const alPrimaries = new Map([
  ['2018-06-05', '2018-Primary'],
  ['2020-03-03', '2020-Primary'],
  ['2022-05-24', '2022-Primary'],
  ['2024-03-05', '2024-Primary'],
  ['2026-05-19', '2026_PRIMARY_ELECTION'],
]);
const alRunoffs = new Map([
  ['2018-07-17', '2018-Primary-Runoff'],
  ['2020-07-14', '2020-Primary-Runoff'],
  ['2022-06-21', '2022-Primary-Runoff'],
  ['2024-04-16', '2024-Primary-Runoff'],
  ['2026-06-16', '2026_PRIMARY_RUNOFF_ELECTION'],
]);

function foldAlCounty(name: string): string {
  return name.toUpperCase().replace(/\./gu, '').replace(/\s+/gu, ' ').trim();
}

function singleOffice(
  parse: ParseContext,
  districtKey: string,
  jurisdictionKey: string,
  districtName: string,
  match: (office: ContestOffice) => boolean,
): string | null {
  const districts = parse.districts.filter((d) => d.key === districtKey);
  if (
    districts.length !== 1 ||
    districts[0]?.jurisdictionKey !== jurisdictionKey ||
    districts[0].name !== districtName
  )
    return null;
  const offices = parse.offices.filter((o) => o.districtKey === districtKey && match(o));
  const [office] = offices;
  if (
    !office?.slug ||
    offices.length !== 1 ||
    office.jurisdictionKey !== jurisdictionKey ||
    office.placeholder ||
    office.seats !== 1 ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  return office.slug;
}

function primary(
  officeSlug: string,
  date: string,
  party: 'democratic' | 'republican',
  parse: ParseContext,
  kind: 'primary' | 'primary_runoff' = 'primary',
): ResolvedResultContest | null {
  const calendar = parse.elections.filter((e) => e.officeSlug === officeSlug && e.date === date);
  const exact = calendar.filter((e) => e.party === party);
  // Older returns can be outside the election window. Never borrow another
  // party's key or treat a different kind on the same day as a regular primary.
  if (
    calendar.length &&
    (calendar.some((e) => e.kind !== kind || !e.party) || exact.length !== 1 || !exact[0]?.key)
  )
    return null;
  return { officeSlug, kind, party, electionKey: exact[0]?.key ?? null };
}

function alCounty(
  tally: ContestTally,
  date: string,
  parse: ParseContext,
  inventory: InventoryResolveContext | null,
): ResolvedResultContest | null | undefined {
  const clerk = /^CIRCUIT CLERK, (.+) COUNTY$/u.exec(tally.contestName);
  const row = /^(.+) COUNTY (.+)$/u.exec(tally.contestName);
  const role = clerk ? 'CIRCUIT CLERK' : (row?.[2] ?? '');
  const spec = roles.get(role);
  if (!spec || (!clerk && role === 'CIRCUIT CLERK')) return undefined;
  const county = clerk?.[1] ?? row?.[1];
  const year = Number(date.slice(0, 4));
  if (
    !/^(?:2018|2020|2022|2024|2026)-\d{2}-\d{2}$/u.test(date) ||
    !county ||
    !inventory ||
    tally.districtText !== null ||
    tally.magnitude !== null ||
    !tally.jurisdictionText ||
    foldAlCounty(county) !== foldAlCounty(tally.jurisdictionText) ||
    (spec.first - year) % spec.every !== 0
  )
    return null;
  const units = inventory.units.filter(
    (unit) =>
      unit.active &&
      unit.kind === 'county' &&
      foldAlCounty(unit.name) === foldAlCounty(county) + ' COUNTY',
  );
  const [unit] = units;
  const fips = unit?.countyGeoids[0];
  if (
    !unit ||
    units.length !== 1 ||
    unit.countyGeoids.length !== 1 ||
    !fips ||
    !/^01\d{3}$/u.test(fips)
  )
    return null;
  const title =
    foldAlCounty(county) + ' COUNTY ' + (role === 'JUDGE OF PROBATE' ? 'PROBATE JUDGE' : role);
  const slug = singleOffice(
    parse,
    'tiger:county:' + fips,
    unit.key,
    unit.name,
    (o) => o.officeTypeId === spec.type && foldAlCounty(o.title) === title,
  );
  if (!slug) return null;
  if (
    tally.partyText === null &&
    tally.electionLabel === (year === 2026 ? '2026_GENERAL_ELECTION' : String(year) + '-General')
  )
    return bindGeneral(slug, date, parse);
  if (tally.partyText !== 'REP' && tally.partyText !== 'DEM') return null;
  const party = tally.partyText === 'REP' ? 'republican' : 'democratic';
  if (alPrimaries.get(date) === tally.electionLabel) {
    return primary(slug, date, party, parse, 'primary');
  }
  if (alRunoffs.get(date) === tally.electionLabel) {
    return primary(slug, date, party, parse, 'primary_runoff');
  }
  return null;
}

function nmLegislature(
  tally: ContestTally,
  date: string,
  parse: ParseContext,
): ResolvedResultContest | null | undefined {
  const upper = tally.contestName === 'State Senate' || tally.contestName === 'State Senator';
  if (!upper && tally.contestName !== 'State Representative') return undefined;
  const isGeneral = tally.electionLabel === 'General';
  const isPrimary = tally.electionLabel === 'Primary';
  if (
    !/^(?:2018|2020|2022|2024|2026)-\d{2}-\d{2}$/u.test(date) ||
    (!isPrimary && !isGeneral) ||
    tally.magnitude !== 1 ||
    !tally.districtText ||
    !/^[1-9]\d?$/u.test(tally.districtText) ||
    Number(tally.districtText) > (upper ? 42 : 70)
  )
    return null;
  // On the current 2021-redistricted lines. The Senate is not regularly up in 2022 or 2026,
  // except Senate District 33's November 3, 2026 vacancy election.
  const isSenate33Special2026 = upper && date === '2026-11-03' && tally.districtText === '33';
  if (isPrimary) {
    const housePrimary = date === '2022-06-07' || date === '2024-06-04' || date === '2026-06-02';
    const senatePrimary = date === '2024-06-04';
    if (
      (upper ? !senatePrimary : !housePrimary) ||
      (tally.partyText !== 'Democratic' && tally.partyText !== 'Republican')
    )
      return null;
  } else {
    if (
      date < '2022-11-08' ||
      (upper && date.slice(0, 4) !== '2024' && !isSenate33Special2026) ||
      tally.partyText !== null
    )
      return null;
  }
  const number = tally.districtText;
  const district = (upper ? 'tiger:sldu:35' : 'tiger:sldl:35') + number.padStart(3, '0');
  const name = (upper ? 'State Senate District ' : 'State House District ') + number;
  const type = upper ? 'state-senate' : 'state-house';
  const title =
    'New Mexico State ' + (upper ? 'Senator' : 'Representative') + ', District ' + number;
  const slug = singleOffice(
    parse,
    district,
    'state:NM',
    name,
    (o) => o.officeTypeId === type && o.title === title,
  );
  if (!slug) return null;
  if (isSenate33Special2026) {
    const special = parse.elections.filter(
      (e) => e.officeSlug === slug && e.date === date && e.kind === 'special' && e.party === null,
    );
    if (special.length === 1 && special[0]?.key) {
      return { officeSlug: slug, kind: 'special', party: null, electionKey: special[0].key };
    }
  }
  return isGeneral
    ? bindGeneral(slug, date, parse)
    : primary(slug, date, tally.partyText === 'Democratic' ? 'democratic' : 'republican', parse);
}

/** Undefined delegates other sources and offices. Null rejects conflicting evidence. */
export function resolveSouthernContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource | undefined,
  inventory: InventoryResolveContext | null = null,
): ResolvedResultContest | null | undefined {
  if (source?.id !== 'al-sos-results' && source?.id !== 'nm-sos-results') return undefined;
  if (
    state !== (source.id === 'al-sos-results' ? 'AL' : 'NM') ||
    parse.state !== state ||
    source.resolver !== 'inventory' ||
    source.severalPerDate === true ||
    electionDate > parse.today ||
    !tally.candidates.some((c) => !c.writeIn)
  )
    return null;
  return state === 'AL'
    ? alCounty(tally, electionDate, parse, inventory)
    : nmLegislature(tally, electionDate, parse);
}
