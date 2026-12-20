// RI BOE long files name both the chamber and the district in the contest title.
// The precincts can all lie in one town, which does not make the race municipal.
import type { ParseContext } from '../../../filings/types.ts';
import type { ResolvedResultContest } from '../contest.ts';
import { bindGeneral } from '../legislative-contest.ts';
import type { ContestTally } from '../types.ts';

export function resolveRiGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (
    // Earlier results require a historical district crosswalk.
    electionDate < '2022-01-01' ||
    parse.state !== 'RI' ||
    tally.electionLabel !== 'General Election' ||
    tally.partyText !== null ||
    tally.magnitude !== 1
  )
    return null;
  const match = /^(Representative|Senator) in General Assembly District ([1-9]\d?)$/u.exec(
    tally.contestName,
  );
  const number = match?.[2];
  if (!number || tally.districtText !== 'District ' + number) return null;
  const house = match[1] === 'Representative';
  const type = house ? 'state-house' : 'state-senate';
  const district = (house ? 'tiger:sldl:44' : 'tiger:sldu:44') + number.padStart(3, '0');
  const title = (house ? 'State Representative, ' : 'State Senator, ') + tally.districtText;
  const matches = parse.offices.filter(
    (office) =>
      office.jurisdictionKey === 'state:RI' &&
      office.officeTypeId === type &&
      office.districtKey === district,
  );
  const [office] = matches;
  if (!office || matches.length !== 1 || office.seats !== 1 || office.title !== title) return null;
  return bindGeneral(office.slug, electionDate, parse);
}
