// Connecticut ElectionStats reports district numbers separately. A district contained
// in one town can also carry that town's name in the reporting-place field.
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest } from './contest.ts';
import { bindGeneral } from './legislative-contest.ts';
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

export function resolveCtGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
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
