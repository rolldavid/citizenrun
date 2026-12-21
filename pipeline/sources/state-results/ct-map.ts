// Connecticut ElectionStats reports district numbers separately. A district contained
// in one town can also carry that town's name in the reporting-place field.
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
  ['Secretary of the State', ['secretary-of-state', 'Secretary of the State of Connecticut']],
  ['Treasurer', ['state-treasurer', 'Treasurer of Connecticut']],
  ['Comptroller', ['state-treasurer', 'Comptroller of Connecticut']],
  ['Attorney General', ['attorney-general', 'Attorney General of Connecticut']],
]);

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
  ['City/Town Treasurer', 'Town treasurer'],
  ['Tax Collector', 'Collector of taxes'],
  ['City/Town Clerk', 'Town clerk'],
]);

function bindCtCityMayor(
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
  const name = place + ' city';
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
    unit.kind !== 'city' ||
    unit.name !== name ||
    !/^census:\d{6}$/u.test(unit.key)
  )
    return null;
  const title = 'Mayor, ' + name;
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

export function resolveCtGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (tally.contestName === 'Mayor') {
    return bindCtCityMayor(tally, electionDate, parse);
  }
  const role = townOffices.get(tally.contestName);
  if (role) {
    const place = tally.jurisdictionText;
    if (
      !place ||
      tally.districtText !== place ||
      !tally.electionLabel ||
      municipalDates.get(electionDate) !== tally.electionLabel ||
      // Earlier exports reuse the same clerk label for distinct offices in one town.
      (role === 'Town clerk' && electionDate !== '2025-11-04')
    )
      return null;
    return bindWholePlace(tally, electionDate, parse, {
      state: 'CT',
      place,
      officeType: role === 'First selectman' ? 'township-board' : 'township-officer',
      title: role + ', ' + place + ' town',
    });
  }
  if (
    parse.state === 'CT' &&
    tally.electionLabel === 'General' &&
    tally.partyText === null &&
    tally.districtText === null &&
    tally.jurisdictionText === null &&
    (tally.magnitude === null || tally.magnitude === 1)
  ) {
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
      return office && matches.length === 1 ? bindGeneral(office.slug, electionDate, parse) : null;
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
      return office && matches.length === 1 ? bindGeneral(office.slug, electionDate, parse) : null;
    }
  }
  const race = districts.get(tally.contestName);
  const number = tally.districtText;
  if (
    parse.state !== 'CT' ||
    electionDate < '2022-11-08' ||
    tally.electionLabel !== 'General' ||
    tally.partyText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1) ||
    !race ||
    (race.type !== 'state-house' && tally.jurisdictionText !== null) ||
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
    office.title !== race.title + ' ' + number
  )
    return null;
  return bindGeneral(office.slug, electionDate, parse);
}
