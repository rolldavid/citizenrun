// RI BOE long files name both the chamber and the district in the contest title.
// The precincts can all lie in one town, which does not make the race municipal.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { ResolvedResultContest } from '../contest.ts';
import { bindGeneral } from '../legislative-contest.ts';
import type { ContestTally } from '../types.ts';
import { senateSeatOfYear } from './senate.ts';

const RI_STATE_KEY = 'state:RI';

const RI_STATEWIDE: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['governor', ['governor', 'governor of rhode island']],
  ['lieutenant governor', ['statewide-executive-other', 'lieutenant governor of rhode island']],
  ['secretary of state', ['secretary-of-state', 'secretary of state of rhode island']],
  ['attorney general', ['attorney-general', 'attorney general of rhode island']],
  ['general treasurer', ['state-treasurer', 'general treasurer of rhode island']],
]);

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** Federal and statewide executive contests of `ri-boe-results` (Congress >= 2022-01-01). */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'RI') return null;
  const text = normaliseOfficeText(row.office_text);
  if (text === 'senator in congress' || text === 'united states senator') {
    const seats = parse.offices.filter(
      (o) => !o.placeholder && o.jurisdictionKey === RI_STATE_KEY && o.officeTypeId === 'us-senate',
    );
    return pickOne(seats, row, parse) ?? senateSeatOfYear(row, parse);
  }
  const cd = /^representative in congress district ([12])$/u.exec(text);
  if (cd?.[1] !== undefined) {
    if (row.election_date < '2022-01-01') return null;
    const districtKey = `tiger:cd:440${cd[1]}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === RI_STATE_KEY &&
          o.officeTypeId === 'us-house' &&
          o.districtKey === districtKey &&
          o.seats === 1,
      ),
      row,
      parse,
    );
  }
  const sw = RI_STATEWIDE.get(text);
  if (sw === undefined) return null;
  const [officeTypeId, title] = sw;
  return pickOne(
    parse.offices.filter(
      (o) =>
        o.jurisdictionKey === RI_STATE_KEY &&
        o.officeTypeId === officeTypeId &&
        o.seats === 1 &&
        normaliseOfficeText(o.title) === title,
    ),
    row,
    parse,
  );
}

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
