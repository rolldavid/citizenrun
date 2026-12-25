// Florida Division of Elections tab-delimited results export reader for official public
// statewide and multi-county contest returns.
import { novemberElectionDay } from '@citizenrun/rules';
import { choiceRole } from './aggregate.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['fl-dos-results'] as const;

const SOURCE_ID = 'fl-dos-results';

export const FL_RESULTS_HEADER = [
  'ElectionDate',
  'PartyCode',
  'PartyName',
  'RaceCode',
  'OfficeDesc',
  'CountyCode',
  'CountyName',
  'Juris1num',
  'Juris2num',
  'Precincts',
  'PrecinctsReporting',
  'CanNameLast',
  'CanNameFirst',
  'CanNameMiddle',
  'CanVotes',
] as const;

const NON_PARTY_CODES: ReadonlySet<string> = new Set(['', 'NOP', 'NPA', 'WRI']);

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'YES FOR APPROVAL',
  'NO FOR REJECTION',
]);

function parseFlDate(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isNovemberGeneral(electionDate: string): boolean {
  const iso = parseFlDate(electionDate);
  if (iso === null) return false;
  const year = Number(iso.slice(0, 4));
  return year % 2 === 0 && novemberElectionDay(year) === iso;
}

function flPartyText(partyCode: string, partyName: string): string | null {
  if (NON_PARTY_CODES.has(partyCode.toUpperCase()) || partyName === '') return null;
  return partyName;
}

function flDistrictText(juris1: string, juris2: string): string | null {
  if (juris1 !== '' && juris2 !== '') return `${juris1}-${juris2}`;
  if (juris1 !== '') return juris1;
  if (juris2 !== '') return juris2;
  return null;
}

function flCandidateName(first: string, middle: string, last: string): string {
  return [first, middle, last].filter(Boolean).join(' ').replace(/\s+/gu, ' ');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses a Florida Division of Elections tab-delimited results export into contest tallies.
 * County rows are summed per contest; ballot measures and YES/NO retention questions are skipped.
 */
export function parseFlText(text: string): readonly ContestTally[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const headerLine = lines[0];
  if (headerLine === undefined) {
    throw new ResultsFormatError(SOURCE_ID, 'the results file is empty');
  }
  const header = headerLine.split('\t');
  if (
    header.length !== FL_RESULTS_HEADER.length ||
    !header.every((cell, index) => cell === FL_RESULTS_HEADER[index])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the results file has an unexpected header');
  }

  const contests = new Map<string, { contest: ContestAccumulator; choices: Set<string> }>();
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    if (cells.length !== FL_RESULTS_HEADER.length) {
      throw new ResultsFormatError(SOURCE_ID, 'a row does not match the header column count');
    }
    const electionDate = cleanCell(cells[0]);
    const partyCode = cleanCell(cells[1]);
    const partyName = cleanCell(cells[2]);
    const raceCode = cleanCell(cells[3]);
    const officeDesc = cleanCell(cells[4]);
    const countyName = cleanCell(cells[6]);
    const juris1 = cleanCell(cells[7]);
    const juris2 = cleanCell(cells[8]);
    const canLast = cleanCell(cells[11]);
    const canFirst = cleanCell(cells[12]);
    const canMiddle = cleanCell(cells[13]);
    const votes = countCell(SOURCE_ID, cells[14]) ?? 0;

    if (officeDesc === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    // Constitutional amendments carry an AM* race code and are not candidate contests.
    if (/^AM\d*$/iu.test(raceCode)) continue;

    const general = isNovemberGeneral(electionDate);
    const partyKey = general ? '' : partyCode.toUpperCase();
    const contestParty = general ? null : flPartyText(partyCode, partyName);
    const candidateParty = flPartyText(partyCode, partyName);
    const districtText = flDistrictText(juris1, juris2);

    const key = `${raceCode}\u0000${officeDesc}\u0000${partyKey}\u0000${juris1}\u0000${juris2}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(officeDesc, {
          districtText,
          partyText: contestParty,
          electionLabel: null,
        }),
        choices: new Set<string>(),
      };
      contests.set(key, entry);
    }

    const name = flCandidateName(canFirst, canMiddle, canLast);
    if (name !== '') {
      entry.choices.add(name.toUpperCase());
    }
    const isNamedWriteIn =
      partyCode.toUpperCase() === 'WRI' && name !== '' && choiceRole(name) === 'candidate';
    entry.contest.add({
      choice: name,
      namedWriteIn: isNamedWriteIn ? name : null,
      partyText: candidateParty,
      votes,
      place: countyName || null,
      magnitude: null,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { contest, choices } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => QUESTION_CHOICES.has(choice))) {
      continue;
    }
    tallies.push(contest.tally(SOURCE_ID));
  }
  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'FL',
  // Keep disabled for automated fetching until listDates and fetchDate are wired.
  status: 'terms',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseFlText(decodeText(raw)));
  },
};
