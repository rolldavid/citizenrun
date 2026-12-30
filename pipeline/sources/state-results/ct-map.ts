// Connecticut ElectionStats reports district numbers separately. A district contained
// in one town can also carry that town's name in the reporting-place field.
import { novemberElectionDay } from '@citizenrun/rules';
import type { ElectionKind } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest } from './contest.ts';
import { senateClassOfYear } from './contest-maps/senate.ts';
import { bindGeneral } from './legislative-contest.ts';
import { bindSingleGeneral, bindWholePlace, singleSeatVotes } from './whole-place.ts';
import type { ContestTally } from './types.ts';

// General Assembly 2021 redistricting plans and congressional plan adopted 2022-02-10.
const districts = new Map([
  [
    'State Representative',
    { type: 'state-house', layer: 'sldl', last: 151, title: 'State Representative, District' },
  ],
  [
    'State Senator',
    { type: 'state-senate', layer: 'sldu', last: 36, title: 'State Senator, District' },
  ],
  [
    'Representative in Congress',
    {
      type: 'us-house',
      layer: 'cd',
      last: 5,
      title: 'U.S. Representative, Congressional District',
    },
  ],
]);

const statewide = new Map<string, readonly [string, string]>([
  ['Governor', ['governor', 'Governor of Connecticut']],
  ['Governor and Lieutenant Governor', ['governor', 'Governor of Connecticut']],
  ['Lieutenant Governor', ['statewide-executive-other', 'Lieutenant Governor of Connecticut']],
  ['Secretary of the State', ['secretary-of-state', 'Secretary of the State of Connecticut']],
  ['Treasurer', ['state-treasurer', 'Treasurer of Connecticut']],
  ['Comptroller', ['state-treasurer', 'Comptroller of Connecticut']],
  ['Attorney General', ['attorney-general', 'Attorney General of Connecticut']],
]);

// Reviewed Connecticut statewide primary dates (CGS § 9-423).
const primaryDates = new Set([
  '2018-08-14',
  '2020-08-11',
  '2022-08-09',
  '2024-08-13',
  '2026-08-11',
]);

function ctParty(label: string | null): 'democratic' | 'republican' | null {
  if (label === 'Democratic') return 'democratic';
  if (label === 'Republican') return 'republican';
  return null;
}

// The Secretary's November municipal election calendars (CGS §§ 9-164, 9-173).
// ElectionStats calls the 2023 municipal ballot General. Do not accept a
// different date, including a town's separate May ballot, from the label alone.
const municipalDates = new Map([
  ['2019-11-05', 'Municipal'],
  ['2021-11-02', 'Municipal'],
  ['2023-11-07', 'General'],
  ['2025-11-04', 'Municipal'],
]);

// Only whole-town, single-seat offices (CGS §§ 9-188, 9-189). The board of
// selectmen and registrars have different counting rules.
const townOffices = new Map([
  ['First Selectman', 'First selectman'],
  ['First Selectwoman', 'First selectman'],
  ['First Selectperson', 'First selectman'],
  ['City/Town Treasurer', 'Town treasurer'],
  ['Town Treasurer', 'Town treasurer'],
  ['Treasurer', 'Town treasurer'],
  ['Tax Collector', 'Collector of taxes'],
  ['Collector of Taxes', 'Collector of taxes'],
  ['Collector of Revenue', 'Collector of taxes'],
  ['City/Town Clerk', 'Town clerk'],
  ['Town Clerk', 'Town clerk'],
]);

const citySingleSeatOffices = new Map([
  ['City Clerk', 'City clerk'],
  ['City/Town Clerk', 'City clerk'],
  ['City Treasurer', 'City treasurer'],
  ['City/Town Treasurer', 'City treasurer'],
  ['Treasurer', 'City treasurer'],
  ['Tax Collector', 'Collector of taxes'],
  ['Collector of Taxes', 'Collector of taxes'],
  ['Collector of Revenue', 'Collector of taxes'],
]);

// The 54 statutory Probate Districts (Conn. Gen. Stat. § 45a-2(1)-(54)), verified
// against data/templates/ct/courts.yaml and the Secretary's 2022/2025 exports.
type ProbateSpec =
  | { readonly scope: 'statewide'; readonly title: string }
  | { readonly scope: 'local'; readonly unitName: string; readonly place: string };

const probateDistricts = new Map<number, ProbateSpec>([
  [1, { scope: 'local', unitName: 'Hartford city', place: 'Hartford' }],
  [2, { scope: 'local', unitName: 'West Hartford town', place: 'West Hartford' }],
  [3, { scope: 'statewide', title: 'Judge of probate, Tobacco Valley Probate District' }],
  [4, { scope: 'statewide', title: 'Judge of probate, Greater Windsor Probate District' }],
  [5, { scope: 'local', unitName: 'East Hartford town', place: 'East Hartford' }],
  [6, { scope: 'statewide', title: 'Judge of probate, Glastonbury-Hebron Probate District' }],
  [7, { scope: 'statewide', title: 'Judge of probate, Newington Probate District' }],
  [8, { scope: 'statewide', title: 'Judge of probate, Berlin Probate District' }],
  [9, { scope: 'statewide', title: 'Judge of probate, Simsbury Regional Probate District' }],
  [10, { scope: 'statewide', title: 'Judge of probate, Farmington Regional Probate District' }],
  [11, { scope: 'statewide', title: 'Judge of probate, North Central CT Probate District' }],
  [12, { scope: 'statewide', title: 'Judge of probate, Ellington Probate District' }],
  [13, { scope: 'statewide', title: 'Judge of probate, Greater Manchester Probate District' }],
  [14, { scope: 'statewide', title: 'Judge of probate, Region #14 Probate District' }],
  [15, { scope: 'statewide', title: 'Judge of probate, Middletown Probate District' }],
  [16, { scope: 'local', unitName: 'Meriden city', place: 'Meriden' }],
  [17, { scope: 'local', unitName: 'Wallingford town', place: 'Wallingford' }],
  [18, { scope: 'statewide', title: 'Judge of probate, Cheshire-Southington Probate District' }],
  [19, { scope: 'statewide', title: 'Judge of probate, Bristol-Plymouth Probate District' }],
  [20, { scope: 'statewide', title: 'Judge of probate, Waterbury Probate District' }],
  [21, { scope: 'statewide', title: 'Judge of probate, Naugatuck Probate District' }],
  [22, { scope: 'statewide', title: 'Judge of probate, Region #22 Probate District' }],
  [23, { scope: 'statewide', title: 'Judge of probate, Torrington Area Probate District' }],
  [24, { scope: 'statewide', title: 'Judge of probate, Litchfield Hills Probate District' }],
  [25, { scope: 'statewide', title: 'Judge of probate, Tolland-Mansfield Probate District' }],
  [26, { scope: 'statewide', title: 'Judge of probate, Northeast Probate District' }],
  [
    27,
    {
      scope: 'statewide',
      title: 'Judge of probate, Plainfield-Killingly Regional Probate District',
    },
  ],
  [28, { scope: 'statewide', title: 'Judge of probate, Windham-Colchester Probate District' }],
  [29, { scope: 'statewide', title: 'Judge of probate, Norwich Probate District' }],
  [
    30,
    { scope: 'statewide', title: 'Judge of probate, Southeastern CT Regional Probate District' },
  ],
  [31, { scope: 'statewide', title: 'Judge of probate, New London Probate District' }],
  [32, { scope: 'statewide', title: 'Judge of probate, Niantic Regional Probate District' }],
  [33, { scope: 'statewide', title: 'Judge of probate, Saybrook Probate District' }],
  [34, { scope: 'statewide', title: 'Judge of probate, Madison-Guilford Probate District' }],
  [35, { scope: 'statewide', title: 'Judge of probate, Branford-North Branford Probate District' }],
  [36, { scope: 'statewide', title: 'Judge of probate, East Haven-North Haven Probate District' }],
  [37, { scope: 'statewide', title: 'Judge of probate, Hamden-Bethany Probate District' }],
  [38, { scope: 'local', unitName: 'New Haven city', place: 'New Haven' }],
  [39, { scope: 'local', unitName: 'West Haven city', place: 'West Haven' }],
  [40, { scope: 'statewide', title: 'Judge of probate, Milford-Orange Probate District' }],
  [41, { scope: 'statewide', title: 'Judge of probate, Derby Probate District' }],
  [42, { scope: 'local', unitName: 'Shelton city', place: 'Shelton' }],
  [43, { scope: 'local', unitName: 'Danbury city', place: 'Danbury' }],
  [44, { scope: 'statewide', title: 'Judge of probate, Housatonic Probate District' }],
  [
    45,
    { scope: 'statewide', title: 'Judge of probate, Northern Fairfield County Probate District' },
  ],
  [46, { scope: 'statewide', title: 'Judge of probate, Trumbull Probate District' }],
  [47, { scope: 'local', unitName: 'Stratford town', place: 'Stratford' }],
  [48, { scope: 'local', unitName: 'Bridgeport city', place: 'Bridgeport' }],
  [49, { scope: 'local', unitName: 'Fairfield town', place: 'Fairfield' }],
  [50, { scope: 'statewide', title: 'Judge of probate, Westport Probate District' }],
  [51, { scope: 'statewide', title: 'Judge of probate, Norwalk-Wilton Probate District' }],
  [52, { scope: 'statewide', title: 'Judge of probate, Darien-New Canaan Probate District' }],
  [53, { scope: 'local', unitName: 'Stamford city', place: 'Stamford' }],
  [54, { scope: 'local', unitName: 'Greenwich town', place: 'Greenwich' }],
]);

const BAA_CONTEST =
  /^Board of Assessment Appeals(?: (?:(?:Full )?(?:(?:Two|Four) Year )?Term(?: (?:Two|Four) Years)?|(To Fill Vacancy(?: for (?:Two|Four) Years)?)))?$/u;
const SELECTMAN_CONTEST =
  /^(?:Board of Selectmen|Select(?:m[ae]n|wom[ae]n)(?: (?:Board of Selectm[ae]n|Select Board|(?:Full )?(?:Two|Four) Year Term|(To Fill Vacancy.*)))?)$/u;
const REGISTRAR_CONTEST = /^Registrars? of Voters(?: (To Fill Vacancy.*))?$/u;
const PROBATE_CONTEST = /^Judge of Probate(?: (To Fill Vacancy.*))?$/u;

function hasNamedVotes(tally: ContestTally): boolean {
  return (
    tally.candidates.some((c) => !c.writeIn && c.votes > 0) &&
    Number.isSafeInteger(tally.writeInTotal) &&
    tally.writeInTotal >= 0 &&
    tally.candidates.every((c) => Number.isSafeInteger(c.votes) && c.votes >= 0)
  );
}

function bindCtElection(
  officeSlug: string,
  electionDate: string,
  kind: ElectionKind,
  parse: ParseContext,
  party: 'democratic' | 'republican' | null = null,
): ResolvedResultContest | null {
  const calendar = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate,
  );
  if (party !== null) {
    const same = calendar.filter((e) => e.kind === kind && e.party === party);
    if (
      calendar.length &&
      (same.length !== 1 || !same[0]?.key || calendar.some((e) => e.kind !== kind || !e.party))
    )
      return null;
    return { officeSlug, kind, party, electionKey: same[0]?.key ?? null };
  }
  const [election] = calendar;
  if (
    calendar.length > 1 ||
    (election && (election.kind !== kind || election.party !== null || !election.key))
  )
    return null;
  return { officeSlug, kind, party: null, electionKey: election?.key ?? null };
}

function findCtPlace(parse: ParseContext, place: string, expectedKind: 'city' | 'township' | null) {
  const places = parse.jurisdictions.filter(
    (j) =>
      (j.kind === 'city' || j.kind === 'township') &&
      j.name.replace(/ (town|city|borough)(?: \(balance\))?$/iu, '').toLowerCase() ===
        place.toLowerCase(),
  );
  const [unit] = places;
  if (
    !unit ||
    places.length !== 1 ||
    (expectedKind !== null && unit.kind !== expectedKind) ||
    !/^census:\d{6}$/u.test(unit.key)
  )
    return null;
  return unit;
}

function bindCtMultiSeat(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'CT' ||
    !parse.today ||
    electionDate > parse.today ||
    !tally.electionLabel ||
    !hasNamedVotes(tally)
  )
    return null;

  const primaryParty = tally.electionLabel === 'Primary' ? ctParty(tally.partyText) : null;
  if (tally.electionLabel === 'Primary' && primaryParty === null) return null;
  if (tally.electionLabel !== 'Primary' && tally.partyText !== null) return null;

  // Judge of Probate: 54 statutory districts on even-year generals, primaries, and odd-year vacancies.
  const probateMatch = PROBATE_CONTEST.exec(tally.contestName);
  if (probateMatch) {
    const isVacancy = probateMatch[1] !== undefined;
    const isPrimary = primaryParty !== null && primaryDates.has(electionDate) && !isVacancy;
    const validLabel =
      isPrimary ||
      tally.electionLabel === 'General' ||
      (isVacancy &&
        (tally.electionLabel === 'Special' ||
          municipalDates.get(electionDate) === tally.electionLabel));
    if (!validLabel || !tally.districtText || !singleSeatVotes(tally)) return null;
    const distMatch = /^0*([1-9]|[1-4]\d|5[0-4])$/u.exec(tally.districtText.trim());
    const num = distMatch?.[1] === undefined ? null : Number(distMatch[1]);
    const spec = num === null ? undefined : probateDistricts.get(num);
    if (!spec) return null;
    let matches;
    if (spec.scope === 'statewide') {
      matches = parse.offices.filter(
        (o) =>
          o.jurisdictionKey === 'state:CT' &&
          o.officeTypeId === 'trial-judge' &&
          o.title === spec.title &&
          o.seats === 1 &&
          !o.placeholder,
      );
    } else {
      if (
        tally.jurisdictionText !== null &&
        tally.jurisdictionText.toLowerCase() !== spec.place.toLowerCase()
      )
        return null;
      const title = 'Judge of probate, ' + spec.unitName;
      matches = parse.offices.filter(
        (o) =>
          o.officeTypeId === 'trial-judge' && o.title === title && o.seats === 1 && !o.placeholder,
      );
    }
    const [office] = matches;
    if (!office || matches.length !== 1) return null;
    return bindCtElection(
      office.slug,
      electionDate,
      isPrimary ? 'primary' : isVacancy ? 'special' : 'general',
      parse,
      isPrimary ? primaryParty : null,
    );
  }

  const place = tally.jurisdictionText;
  if (!place || place.trim() !== place) return null;

  // Registrar of Voters: every town (township-officer) and consolidated city (city-officer).
  const regMatch = REGISTRAR_CONTEST.exec(tally.contestName);
  if (regMatch) {
    const isVacancy = regMatch[1] !== undefined;
    const isPrimary = primaryParty !== null && primaryDates.has(electionDate) && !isVacancy;
    const validLabel =
      isPrimary ||
      tally.electionLabel === 'General' ||
      municipalDates.get(electionDate) === tally.electionLabel;
    if (!validLabel || tally.districtText !== place) return null;
    const unit = findCtPlace(parse, place, null);
    if (!unit) return null;
    const title = 'Registrar of voters, ' + unit.name;
    const expectedType = unit.kind === 'city' ? 'city-officer' : 'township-officer';
    const matches = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === unit.key &&
        o.officeTypeId === expectedType &&
        o.title === title &&
        !o.placeholder,
    );
    const [office] = matches;
    if (!office || matches.length !== 1) return null;
    return bindCtElection(
      office.slug,
      electionDate,
      isPrimary ? 'primary' : isVacancy ? 'special' : 'general',
      parse,
      isPrimary ? primaryParty : null,
    );
  }

  // Remaining offices below are regular November municipal elections (odd years).
  if (primaryParty !== null || municipalDates.get(electionDate) !== tally.electionLabel)
    return null;

  // Board of Assessment Appeals (towns, CGS § 9-199; excludes Alternates).
  const baaMatch = BAA_CONTEST.exec(tally.contestName);
  if (baaMatch && tally.districtText === place) {
    const unit = findCtPlace(parse, place, 'township');
    if (!unit || unit.name !== place + ' town') return null;
    const title = 'Board of assessment appeals member, ' + unit.name;
    const matches = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === unit.key &&
        o.officeTypeId === 'township-officer' &&
        o.title === title &&
        !o.placeholder,
    );
    const [office] = matches;
    if (!office || matches.length !== 1) return null;
    const kind: ElectionKind = baaMatch[1] !== undefined ? 'special' : 'general';
    return bindCtElection(office.slug, electionDate, kind, parse);
  }

  // Selectman / Board of Selectmen (towns under 10,000 pop, CGS § 9-188).
  const selectmanMatch = SELECTMAN_CONTEST.exec(tally.contestName);
  if (selectmanMatch && tally.districtText === place) {
    const unit = findCtPlace(parse, place, 'township');
    if (!unit || unit.name !== place + ' town') return null;
    const title = 'Selectman, ' + unit.name;
    const matches = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === unit.key &&
        o.officeTypeId === 'township-board' &&
        o.title === title &&
        !o.placeholder,
    );
    const [office] = matches;
    if (!office || matches.length !== 1) return null;
    const kind: ElectionKind = selectmanMatch[1] !== undefined ? 'special' : 'general';
    return bindCtElection(office.slug, electionDate, kind, parse);
  }

  // Hartford and Waterbury verified charter offices (non-placeholder in ct/municipal.yaml & ct/schools.yaml).
  if (place === 'Hartford' && tally.districtText === 'Hartford') {
    if (tally.contestName === 'Board of Education') {
      const matches = parse.offices.filter(
        (o) =>
          o.officeTypeId === 'school-board' &&
          o.title === 'Hartford Board of Education' &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
    const unit = findCtPlace(parse, 'Hartford', 'city');
    if (!unit || unit.name !== 'Hartford city') return null;
    let spec: readonly [string, string, boolean] | null = null;
    if (
      tally.contestName === 'City/Town Council' ||
      tally.contestName === 'Court of Common Council'
    ) {
      spec = ['city-council', 'Court of Common Council member, Hartford city', false];
    } else if (tally.contestName === 'City/Town Treasurer') {
      spec = ['city-officer', 'City treasurer, Hartford city', true];
    } else if (tally.contestName === 'Constable' || tally.contestName === 'Constables') {
      spec = ['city-officer', 'Constable, Hartford city', false];
    }
    if (spec) {
      const [officeTypeId, title, single] = spec;
      if (single && !singleSeatVotes(tally)) return null;
      const matches = parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === officeTypeId &&
          o.title === title &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
  }

  if (place === 'Waterbury') {
    if (tally.contestName === 'Board of Education' && tally.districtText === 'Waterbury') {
      const matches = parse.offices.filter(
        (o) =>
          o.officeTypeId === 'school-board' &&
          o.title === 'Waterbury Board of Education' &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
    const unit = findCtPlace(parse, 'Waterbury', 'city');
    if (!unit || unit.name !== 'Waterbury city') return null;
    if (tally.contestName === 'Board of Aldermen/women' && tally.districtText) {
      const dist = /^(?:Waterbury - )?0*([1-5])$/u.exec(tally.districtText.trim());
      if (!dist?.[1]) return null;
      const title = `Board of Aldermen member, Waterbury city District ${dist[1]}`;
      const matches = parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'city-council' &&
          o.title === title &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
    if (
      (tally.contestName === 'Sheriff' ||
        tally.contestName === 'Sheriff City Sheriff' ||
        tally.contestName === 'City Sheriff') &&
      tally.districtText === 'Waterbury' &&
      singleSeatVotes(tally)
    ) {
      const matches = parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'city-officer' &&
          o.title === 'City sheriff, Waterbury city' &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
    if (
      (tally.contestName === 'Town Clerk' || tally.contestName === 'City Clerk') &&
      tally.districtText === 'Waterbury' &&
      singleSeatVotes(tally)
    ) {
      const title =
        tally.contestName === 'Town Clerk'
          ? 'Town clerk, Waterbury city'
          : 'City clerk, Waterbury city';
      const matches = parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'city-officer' &&
          o.title === title &&
          !o.placeholder,
      );
      const [office] = matches;
      return office && matches.length === 1
        ? bindCtElection(office.slug, electionDate, 'general', parse)
        : null;
    }
  }

  return null;
}

function bindCtMayor(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  const place = tally.jurisdictionText;
  if (
    parse.state !== 'CT' ||
    !parse.today ||
    electionDate > parse.today ||
    !place ||
    place.trim() !== place ||
    tally.districtText !== place ||
    tally.partyText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1) ||
    !tally.electionLabel ||
    municipalDates.get(electionDate) !== tally.electionLabel ||
    !singleSeatVotes(tally)
  )
    return null;
  const places = parse.jurisdictions.filter(
    (j) =>
      (j.kind === 'city' || j.kind === 'township') &&
      j.name.replace(/ (town|city|borough)(?: \(balance\))?$/iu, '').toLowerCase() ===
        place.toLowerCase(),
  );
  const [unit] = places;
  if (
    !unit ||
    places.length !== 1 ||
    (unit.kind !== 'city' && unit.kind !== 'township') ||
    !/^census:\d{6}$/u.test(unit.key)
  )
    return null;
  const expectedName = unit.kind === 'city' ? place + ' city' : place + ' town';
  if (unit.name !== expectedName) return null;
  const title = 'Mayor, ' + unit.name;
  const matches = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === unit.key &&
      o.officeTypeId === 'mayor' &&
      o.title === title &&
      o.seats === 1 &&
      !o.placeholder,
  );
  const [office] = matches;
  if (!office || matches.length !== 1) return null;
  return bindSingleGeneral(office.slug, electionDate, parse);
}

function bindCtCitySingleSeat(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  role: string,
): ResolvedResultContest | null {
  const place = tally.jurisdictionText;
  if (
    parse.state !== 'CT' ||
    !parse.today ||
    electionDate > parse.today ||
    !place ||
    place.trim() !== place ||
    tally.districtText !== place ||
    tally.partyText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1) ||
    !tally.electionLabel ||
    municipalDates.get(electionDate) !== tally.electionLabel ||
    (role === 'City clerk' && electionDate !== '2025-11-04') ||
    !singleSeatVotes(tally)
  )
    return null;
  const unit = findCtPlace(parse, place, 'city');
  if (!unit || unit.name !== place + ' city') return null;
  const title = role + ', ' + unit.name;
  const matches = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === unit.key &&
      o.officeTypeId === 'city-officer' &&
      o.title === title &&
      o.seats === 1 &&
      !o.placeholder,
  );
  const [office] = matches;
  if (!office || matches.length !== 1) return null;
  return bindSingleGeneral(office.slug, electionDate, parse);
}

export function resolveCtGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (tally.contestName === 'Mayor') {
    return bindCtMayor(tally, electionDate, parse);
  }
  const role = townOffices.get(tally.contestName);
  if (role) {
    const place = tally.jurisdictionText;
    if (
      place &&
      tally.districtText === place &&
      tally.electionLabel &&
      municipalDates.get(electionDate) === tally.electionLabel &&
      // Earlier exports reuse the same clerk label for distinct offices in one town.
      (role !== 'Town clerk' || electionDate === '2025-11-04')
    ) {
      const townResult = bindWholePlace(tally, electionDate, parse, {
        state: 'CT',
        place,
        officeType: role === 'First selectman' ? 'township-board' : 'township-officer',
        title: role + ', ' + place + ' town',
      });
      if (townResult) return townResult;
    }
  }
  const cityRole = citySingleSeatOffices.get(tally.contestName);
  if (cityRole) {
    const cityResult = bindCtCitySingleSeat(tally, electionDate, parse, cityRole);
    if (cityResult) return cityResult;
  }
  const multi = bindCtMultiSeat(tally, electionDate, parse);
  if (multi) return multi;
  if (
    parse.state === 'CT' &&
    tally.districtText === null &&
    tally.jurisdictionText === null &&
    (tally.magnitude === null || tally.magnitude === 1)
  ) {
    const isGeneral = tally.electionLabel === 'General' && tally.partyText === null;
    const primaryParty =
      tally.electionLabel === 'Primary' && primaryDates.has(electionDate)
        ? ctParty(tally.partyText)
        : null;
    if (isGeneral || (primaryParty !== null && singleSeatVotes(tally))) {
      if (tally.contestName === 'United States Senator') {
        const cls = senateClassOfYear(Number(electionDate.slice(0, 4)));
        if (cls === null) return null;
        const matches = parse.offices.filter(
          (o) =>
            o.jurisdictionKey === 'state:CT' &&
            o.officeTypeId === 'us-senate' &&
            o.title === `U.S. Senator, Class ${String(cls)}` &&
            o.seats === 1 &&
            !o.placeholder,
        );
        const [office] = matches;
        if (!office || matches.length !== 1) return null;
        return isGeneral
          ? bindGeneral(office.slug, electionDate, parse)
          : bindCtElection(office.slug, electionDate, 'primary', parse, primaryParty);
      }
      const sw = statewide.get(tally.contestName);
      if (sw !== undefined) {
        const [type, title] = sw;
        const matches = parse.offices.filter(
          (o) =>
            o.jurisdictionKey === 'state:CT' &&
            o.officeTypeId === type &&
            o.title === title &&
            o.seats === 1 &&
            !o.placeholder,
        );
        const [office] = matches;
        if (!office || matches.length !== 1) return null;
        return isGeneral
          ? bindGeneral(office.slug, electionDate, parse)
          : bindCtElection(office.slug, electionDate, 'primary', parse, primaryParty);
      }
    }
  }
  const race = districts.get(tally.contestName);
  const number = tally.districtText;
  const year = Number(electionDate.slice(0, 4));
  const isRegularEvenGeneral =
    Number.isInteger(year) && year % 2 === 0 && electionDate === novemberElectionDay(year);
  const isSpecial =
    tally.electionLabel === 'Special' &&
    !isRegularEvenGeneral &&
    (race?.type === 'state-house' || race?.type === 'state-senate') &&
    electionDate >= '2022-03-01' &&
    electionDate <= parse.today &&
    singleSeatVotes(tally);
  if (
    parse.state !== 'CT' ||
    (!isSpecial && (electionDate < '2022-11-08' || tally.electionLabel !== 'General')) ||
    tally.partyText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1) ||
    !race ||
    (race.type !== 'state-house' && !isSpecial && tally.jurisdictionText !== null) ||
    !number ||
    !/^[1-9]\d{0,2}$/u.test(number) ||
    Number(number) > race.last
  )
    return null;
  const district =
    'tiger:' + race.layer + ':09' + number.padStart(race.layer === 'cd' ? 2 : 3, '0');
  const matches = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === 'state:CT' &&
      o.officeTypeId === race.type &&
      o.districtKey === district,
  );
  const [office] = matches;
  if (
    matches.length !== 1 ||
    !office ||
    office.seats !== 1 ||
    office.placeholder ||
    office.title !== race.title + ' ' + number
  )
    return null;
  return isSpecial
    ? bindCtElection(office.slug, electionDate, 'special', parse)
    : bindGeneral(office.slug, electionDate, parse);
}
