// Michigan's saved county TXT is a tab-delimited general election export. Its opening
// "turnout" figure counts all votes across questions and offices, not individual voters.
import { novemberElectionDay } from '@citizenrun/rules';
import { choiceRole } from './aggregate.ts';
import { ContestAccumulator, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const SOURCE_ID = 'mi-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

// The capitalization and the last column's spelling are part of the published format.
const HEADER = [
  'ElectionDate',
  'OfficeCode(text)',
  'DistrictCode(Text)',
  'StatusCode',
  'CountyCode',
  'CountyName',
  'OfficeDescription',
  'PartyOrder',
  'PartyDescription',
  'CandidateID',
  'CandidateLastName',
  'CandidateFirstName',
  'CandidateMiddleName',
  'CandidateFormerName',
  'CandidateVotes',
  'WriteIn(W)/Uncommitted(Z)',
  'Recount(*)',
  'Nomindated(N)/Elected(E)',
];

function invalid(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

function consistent(seen: Map<string, string>, key: string, value: string): void {
  if (seen.has(key) && seen.get(key) !== value) invalid('conflicting county or choice identity');
  seen.set(key, value);
}

type Race = {
  contest: ContestAccumulator;
  identities: Map<string, string>;
  choices: Map<string, string>;
  rows: Set<string>;
};

function countyText(raw: Uint8Array, date: string): readonly ContestTally[] {
  const year = Number(date.slice(0, 4));
  if (!/^20\d\d-11-\d\d$/u.test(date) || year % 2 !== 0 || novemberElectionDay(year) !== date) {
    invalid('expected a November general election date');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    invalid('invalid county export encoding');
  }
  const lines = text.replace(/\r?\n$/u, '').split(/\r?\n/u);
  const total = /^TOTAL VOTER TURNOUT: (\d{1,3}(?:,\d{3})*|\d+)$/u.exec(lines.shift() ?? '')?.[1];
  if (total === undefined || lines.shift() !== HEADER.join('\t'))
    invalid('unexpected county export header');
  const records = /^RECORDS: ([1-9]\d*)\tRESULTS: OFFICIAL$/u.exec(lines.pop() ?? '')?.[1];
  if (Number(records) !== lines.length) invalid('missing official footer or wrong record count');

  const counties = new Map<string, string>();
  const codes = new Map<string, string>();
  const races = new Map<string, Race>();
  const proposals = new Map<string, Set<string>>();
  let votes = 0;
  for (const line of lines) {
    const cells = line.split('\t');
    if (cells.length !== HEADER.length || cells.some((cell) => /\p{Cc}/u.test(cell)))
      invalid('unexpected county row layout');
    const [
      day,
      office,
      district,
      status,
      county,
      place,
      title,
      order,
      party,
      id,
      last,
      first,
      middle,
      ,
      count,
      flag,
      recount,
      elected,
    ] = cells.map((v) => v.trim());
    if (
      day !== date ||
      !office ||
      !district ||
      !status ||
      !county ||
      !place ||
      !title ||
      !order ||
      !id ||
      !last ||
      !count ||
      !/^[1-9]\d{0,7}$/u.test(office) ||
      !/^[0-9A-Z]{1,5}$/u.test(district) ||
      !/^\d{1,8}$/u.test(status) ||
      !/^[1-9]\d?$/u.test(county) ||
      Number(county) > 83 ||
      !/^-?[1-9]\d{0,11}$/u.test(id) ||
      !/^\d{1,9}$/u.test(count) ||
      (flag !== '' && flag !== 'Y' && flag !== 'W') ||
      (recount !== '' && recount !== '*') ||
      (elected !== '' && elected !== 'N' && elected !== 'E')
    ) {
      invalid('unexpected county result fields');
    }
    consistent(counties, county, place);
    consistent(codes, place.toUpperCase(), county);
    votes += Number(count);
    // Questions contribute to both file totals, never to a candidate tally.
    const key = JSON.stringify([office, district, status, title]);
    const isStateProposal = /^STATE PROPOSAL\s*-\s*\d+-\d+\b/iu.test(title);
    if (order === '99' || /^PROPOSAL\b/iu.test(title) || isStateProposal) {
      const answer = last.toUpperCase();
      if (isStateProposal) {
        if (first || middle || flag || (answer !== 'YES' && answer !== 'NO'))
          invalid('unexpected proposal row');
      } else if (
        !/^PROPOSAL \d+-\d+$/u.test(title) ||
        status !== office ||
        order !== '99' ||
        party ||
        first ||
        middle ||
        flag ||
        (answer !== 'YES' && answer !== 'NO')
      ) {
        invalid('unexpected proposal row');
      }
      const ballot = key + ':' + county;
      const answers = proposals.get(ballot) ?? new Set<string>();
      if (answers.has(answer)) invalid('duplicate proposal choice');
      answers.add(answer);
      proposals.set(ballot, answers);
      continue;
    }
    // District padding, status and the full title matter. A court can elect judges to both
    // full and partial terms under one set of codes.
    const seats =
      /\b(?:\d+ YEAR TERMS?|PARTIAL TERM ENDING \d+\/\d+\/\d+) \(([1-9]\d?)\) POSITIONS?(?:\s+FILES\s+(?:IN\s+.+\s+|WITH\s+)COUNTY)?$/iu.exec(
        title,
      )?.[1];
    if (!seats || !first || !party || !/^(?:[1-8]|97|999)$/u.test(order))
      invalid('unexpected candidate or position count');
    const isWriteIn = flag === 'Y' || flag === 'W' || order === '999';
    const partyText =
      party.toUpperCase() === 'WRITE-IN' || party.toUpperCase() === 'NON PARTISAN' ? null : party;
    const name = [first, middle, last].filter(Boolean).join(' ').replace(/\s+/gu, ' ');
    if (name.length > 200 || choiceRole(name) !== 'candidate')
      invalid('unexpected candidate label');
    let race = races.get(key);
    if (race === undefined) {
      race = {
        contest: new ContestAccumulator(title, {
          districtText: /^0+$/u.test(district) ? null : district,
          partyText: null,
          electionLabel: null,
        }),
        identities: new Map(),
        choices: new Map(),
        rows: new Set(),
      };
      races.set(key, race);
    }
    // The downstream accumulator uses names. Only sum rows after proving the name and
    // candidate ID correspond one to one in this contest and each county contributes once.
    consistent(race.identities, id, JSON.stringify([name, order, party, flag]));
    consistent(race.choices, name.normalize('NFC').toUpperCase(), id);
    const row = county + ':' + id;
    if (race.rows.has(row)) invalid('duplicate county result');
    race.rows.add(row);
    race.contest.add({
      choice: name,
      namedWriteIn: isWriteIn ? name : null,
      partyText,
      votes: Number(count),
      place,
      magnitude: Number(seats),
    });
  }
  if (!Number.isSafeInteger(votes) || votes !== Number(total.replaceAll(',', '')))
    invalid('inconsistent vote total');
  if (races.size === 0 || [...proposals.values()].some((answers) => answers.size !== 2))
    invalid('incomplete county export');
  const tallies: ContestTally[] = [];
  for (const { contest, rows, identities } of races.values()) {
    if (rows.size !== contest.places.size * identities.size)
      invalid('incomplete county candidate slate');
    tallies.push(contest.tally(SOURCE_ID));
  }
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MI',
  status: 'robots',
  resolver: 'inventory',
  // The footer identifies the file layout. Hand saves retain their provisional status.
  certifiedLabel: null,
  parserVersion: 2,

  listDates() {
    return Promise.resolve(null);
  },

  fetchDate() {
    return Promise.resolve(null);
  },

  parse(raw, date) {
    return Promise.resolve().then(() => countyText(raw, date));
  },
};
