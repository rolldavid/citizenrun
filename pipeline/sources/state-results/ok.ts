// Oklahoma publishes three views of the same election. Only the statewide race file supplies
// tallies. The county and precinct ZIPs are supporting evidence, never additional votes.
import { parse as parseCsv } from 'csv-parse/sync';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const SOURCE_ID = 'ok-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;
const HEADER =
  'elec_date,entity_description,race_number,race_description,race_party,tot_race_prec,race_prec_reporting,cand_number,cand_name,cand_party,cand_absmail_votes,cand_early_votes,cand_elecday_votes,cand_tot_votes,race_county_owner';

function invalid(reason: string): never {
  throw new ResultsFormatError(SOURCE_ID, reason);
}

function requiredCount(cell: string | undefined): number {
  const n = countCell(SOURCE_ID, cell);
  if (n === null || n < 0) invalid('missing or negative count');
  return n;
}

function races(raw: Uint8Array, date: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(decodeText(raw), {
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    invalid('malformed statewide CSV');
  }
  const header = rows.shift();
  if (header?.length !== 15 || header.join(',') !== HEADER || rows.length === 0)
    invalid('expected the statewide race export');
  const [year, month, day] = date.split('-');
  const expected = String(Number(month)) + '/' + String(Number(day)) + '/' + String(year);
  const byId = new Map<string, ContestAccumulator>();
  const metadata = new Map<string, string>();
  const seen = new Set<string>();
  const labels = new Set<string>();
  for (const row of rows) {
    // Some unowned races end with an extra empty field.
    if (row.length !== 15 && !(row.length === 16 && row[14] === '' && row[15] === ''))
      invalid('unexpected race columns');
    const [when, entity, race, title, party, total, reported, number, name, affiliation] =
      row.map(cleanCell);
    if (
      when !== expected ||
      !entity ||
      !race ||
      !title ||
      !number ||
      !name ||
      party ||
      !/^\d+$/u.test(race) ||
      !/^\d+$/u.test(number)
    )
      invalid('unrecognized general election row');
    const precincts = requiredCount(total);
    const votes = requiredCount(row[13]);
    if (
      !precincts ||
      precincts !== requiredCount(reported) ||
      votes !== requiredCount(row[10]) + requiredCount(row[11]) + requiredCount(row[12])
    )
      invalid('incomplete or inconsistent totals');
    const key = race + ':' + number;
    if (seen.has(key)) invalid('duplicate candidate row');
    seen.add(key);
    const identity = JSON.stringify([title, entity, row[14], precincts]);
    if (metadata.has(race) && metadata.get(race) !== identity) invalid('conflicting race identity');
    metadata.set(race, identity);
    // Propositions and judicial retention yes/no questions do not identify candidates.
    if (!title.startsWith('FOR ')) continue;
    const place = entity === 'FEDERAL, STATE AND COUNTY' ? null : entity;
    let contest = byId.get(race);
    if (!contest) {
      const label = JSON.stringify([title, place]);
      if (labels.has(label)) invalid('two race IDs have an indistinguishable label');
      labels.add(label);
      contest = new ContestAccumulator(title, {
        districtText: null,
        partyText: null,
        electionLabel: null,
      });
      byId.set(race, contest);
    }
    if (contest.candidates.has(name)) invalid('ambiguous candidate identity');
    contest.add({
      choice: name,
      namedWriteIn: null,
      partyText: affiliation || null,
      votes,
      place,
      magnitude: null,
    });
  }
  return sortTallies([...byId.values()].map((c) => c.tally(SOURCE_ID)));
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'OK',
  status: 'robots',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,
  listDates() {
    return Promise.resolve(null);
  },
  fetchDate() {
    return Promise.resolve(null);
  },
  parse(raw, date) {
    return Promise.resolve().then(() => races(raw, date));
  },
};
