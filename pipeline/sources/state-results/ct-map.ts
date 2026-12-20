// Connecticut ElectionStats reports district numbers separately. A district contained
// in one town can also carry that town's name in the reporting-place field.
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest } from './contest.ts';
import { bindGeneral } from './legislative-contest.ts';
import { bindWholePlace } from './whole-place.ts';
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

export function resolveCtGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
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
