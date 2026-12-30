import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  VA_RESULTS_COLUMNS,
  VA_RESULTS_COLUMNS_30,
  VA_SEARCH_URL,
  detectVaCandidateIdCollisions,
  parseVaText,
  parseVaTextWithDiagnostics,
  vaDownloadUrl,
  vaEvents,
  vaResults,
  vaScopedCandidateId,
} from './va.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/va');
const DATE = '2025-11-04';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function find(list: readonly ContestTally[], name: string, district: string | null): ContestTally {
  const found = list.find((t) => t.contestName === name && t.districtText === district);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, number][] {
  return t.candidates.map((c) => [c.name, c.votes]);
}

describe('va-results parse', () => {
  it('reads the saved file', async () => {
    const list = await vaResults.parse(bytes('download_search-2025-11-04.csv'), DATE);
    expect(list).toHaveLength(5);
    // Hand-checked against the file: each contest's Locality rows summed; the count lines dropped.
    const governor = find(list, 'Governor', null);
    expect(governor).toMatchObject({
      jurisdictionText: null,
      electionLabel: 'General',
      magnitude: 1,
      writeInTotal: 6897,
    });
    expect(votes(governor)).toEqual([
      ['Abigail D. Spanberger', 1976857],
      ['Winsome Earle Sears', 1449586],
    ]);
    // The locality is the jurisdiction; the rest of the database's district name is the district.
    const board = find(list, 'Board of Supervisors', 'Jack Jouett District');
    expect(board).toMatchObject({ jurisdictionText: 'Albemarle County', writeInTotal: 144 });
    expect(votes(board)).toEqual([['Sally A. Duncan', 4690]]);
    const council = find(list, 'Town Council', 'Big Stone Gap');
    expect(council).toMatchObject({
      jurisdictionText: 'Wise County',
      magnitude: 4,
      writeInTotal: 19,
    });
    expect(votes(council)).toContainEqual(['Adam L. Harris', 881]);
  });

  it('a contest reported only by precinct is summed from its precincts', async () => {
    const list = await vaResults.parse(bytes('download_search-2025-11-04.csv'), DATE);
    const essex = find(list, 'Board of Supervisors', 'Essex County');
    expect(essex.jurisdictionText).toBeNull();
    expect(votes(essex)).toEqual([['J. Calvin Haile, Jr.', 3922]]);
    expect(essex.writeInTotal).toBe(150);
    expect(votes(find(list, 'Mayor', 'Buena Vista City'))).toEqual([
      ['Jesse D. Lineberry', 1109],
      ['Tyson T. Cooper', 924],
    ]);
  });

  it('rows of another date are not this export’s', async () => {
    expect(await vaResults.parse(bytes('download_search-2025-11-04.csv'), '2025-12-09')).toEqual(
      [],
    );
  });

  it('an unknown header fails', () => {
    const text = decodeText(bytes('download_search-2025-11-04.csv')).replace(
      'candidate_name',
      'name',
    );
    expect(() => parseVaText(text, DATE)).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    await expect(
      vaResults.parse(bytes('download_search-2025-11-04-truncated.csv'), DATE),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', () => {
    const [header] = decodeText(bytes('download_search-2025-11-04.csv')).split('\n');
    expect(header?.split(',')).toEqual(VA_RESULTS_COLUMNS);
  });

  it('accepts the 30-column hierarchy_* header format', () => {
    const lines = decodeText(bytes('download_search-2025-11-04.csv')).trimEnd().split(/\r?\n/u);
    const expanded = [
      VA_RESULTS_COLUMNS_30.join(','),
      ...lines.slice(1).map((line) => `${line},State,Virginia,Locality,Norfolk City`),
    ].join('\n');
    const list = parseVaText(expanded, DATE);
    expect(list).toHaveLength(5);
    expect(find(list, 'Governor', null).candidates).toHaveLength(2);
  });

  it('accepts a single trailing vendor error line, emits a warning, and keeps all preceding valid rows', () => {
    const validText = decodeText(bytes('download_search-2025-11-04.csv')).trimEnd();
    const withVendorError = `${validText}\nInternal Server Error: upstream stream terminated`;
    const warnings: { date: string; rowsKept: number }[] = [];

    const list = parseVaText(withVendorError, DATE, (info) => warnings.push(info));
    expect(list).toHaveLength(5);
    expect(find(list, 'Governor', null).candidates).toHaveLength(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.date).toBe(DATE);
    expect(warnings[0]?.rowsKept).toBeGreaterThan(0);

    // Two broken trailing lines or mid-file corruption still fail strictly.
    expect(() =>
      parseVaText(`${withVendorError}\nError: second trailing line`, DATE, () => {}),
    ).toThrow(ResultsFormatError);
  });
});

describe('va-results search page', () => {
  it('lists the database’s elections by date', () => {
    const events = vaEvents(decodeText(bytes('search-page.html')));
    expect(events).toHaveLength(16);
    expect(events).toContainEqual({ id: 540, date: '2025-11-04', label: 'General' });
    expect(events).toContainEqual({ id: 525, date: '2025-06-17', label: 'Primary Election' });
  });

  it('the download of a date’s elections is the one the saved file came from', () => {
    const meta = JSON.parse(
      readFileSync(join(DIR, 'download_search-2025-11-04.csv.meta.json'), 'utf8'),
    ) as {
      url: string;
    };
    expect(vaDownloadUrl([540])).toBe(meta.url);
  });

  it('a page without the list fails', () => {
    expect(() => vaEvents('<html><body></body></html>')).toThrow(ResultsFormatError);
  });

  it('lists election dates from 2018 onward from the search page', async () => {
    const { ctx } = tableContext({
      [VA_SEARCH_URL]: bytes('search-page.html'),
    });
    const dates = await vaResults.listDates(ctx);
    expect(dates).not.toBeNull();
    expect(dates).toContain('2025-11-04');
    expect(dates).toContain('2025-06-17');
    expect(dates?.every((d) => d >= '2018-01-01')).toBe(true);
  });
});

describe('va-results scoped candidate_id collision guard', () => {
  it('namespaces source candidate_id by issuer, election, contest, district, and term class so cross-election reuse never collides', () => {
    const id2024 = vaScopedCandidateId({
      election: '520',
      contest: '1001',
      district: 'Cedar District',
      termClass: 'General',
      candidateId: '4242',
    });
    const id2026 = vaScopedCandidateId({
      election: '540',
      contest: '2001',
      district: 'Pine District',
      termClass: 'General',
      candidateId: '4242',
    });
    expect(id2024).not.toBeNull();
    expect(id2026).not.toBeNull();
    expect(id2024).not.toBe(id2026);

    const crossElection = detectVaCandidateIdCollisions([
      {
        election: '520',
        contest: '1001',
        district: 'Cedar District',
        termClass: 'General',
        candidateId: '4242',
        candidateName: 'Jordan River',
      },
      {
        election: '540',
        contest: '2001',
        district: 'Pine District',
        termClass: 'General',
        candidateId: '4242',
        candidateName: 'Morgan Vale',
      },
    ]);
    expect(crossElection).toEqual([]);
  });

  it('holds incompatible names sharing the same scoped candidate_id within one contest while preserving clean candidates', () => {
    const csv = [
      VA_RESULTS_COLUMNS.join(','),
      '9001,540,2025-11-04,General,,,,10,Town Council,,501,Town,Cedar Town,7777,Jordan River,,,101,Locality,Cedar County,Total,true,2,1,Nonpartisan,412',
      '9001,540,2025-11-04,General,,,,10,Town Council,,501,Town,Cedar Town,7777,Morgan Vale,,,101,Locality,Cedar County,Total,true,2,1,Nonpartisan,390',
      '9001,540,2025-11-04,General,,,,10,Town Council,,501,Town,Cedar Town,8888,Casey Brooks,,,101,Locality,Cedar County,Total,true,2,1,Nonpartisan,510',
    ].join('\n');

    const { tallies, heldCollisions } = parseVaTextWithDiagnostics(csv, '2025-11-04');
    expect(heldCollisions).toHaveLength(1);
    expect(heldCollisions[0]?.names).toEqual(['Jordan River', 'Morgan Vale']);
    expect(tallies).toHaveLength(1);
    const tally = tallies[0];
    expect(tally).toBeDefined();
    if (tally !== undefined) {
      expect(votes(tally)).toEqual([['Casey Brooks', 510]]);
    }
  });
});
