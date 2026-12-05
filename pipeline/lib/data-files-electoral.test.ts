import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { ELECTORS_TOTAL, checkElectoralVotes, loadElectoralVotes } from './data-files.ts';
import type { ElectoralVotesFile } from './data-files.ts';
import { PIPELINE_STATES } from './states.ts';
import { DataFileError } from './yaml.ts';

const ALLOCATION = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'archives-electoral',
  'allocation.html',
);

/** A copy of the register with `change` applied to its rows. */
function withRows(
  file: ElectoralVotesFile,
  change: (rows: ElectoralVotesFile['states'][number][]) => void,
): ElectoralVotesFile {
  const rows = file.states.map((row) => ({ ...row }));
  change(rows);
  return { ...file, states: rows };
}

function rowOf(
  rows: { state: string; house_seats: number; electoral_votes: number }[],
  state: string,
) {
  const row = rows.find((r) => r.state === state);
  if (row === undefined) {
    throw new Error(`no row for ${state}`);
  }
  return row;
}

describe('data/electoral-votes.yaml', () => {
  it('the real register holds the 50 States and DC once and sums to 538', async () => {
    const file = await loadElectoralVotes();
    expect(file.states).toHaveLength(51);
    expect(new Set(file.states.map((row) => row.state))).toEqual(
      new Set(PIPELINE_STATES.map((row) => row.code)),
    );
    expect(file.states.reduce((sum, row) => sum + row.electoral_votes, 0)).toBe(ELECTORS_TOTAL);
    expect(ELECTORS_TOTAL).toBe(538);
    expect(file.states.reduce((sum, row) => sum + row.house_seats, 0)).toBe(435);
    expect(file.apportionment.census_year).toBe(2020);
    expect(checkElectoralVotes(file)).toEqual([]);
  });

  it('agrees row by row with the saved National Archives allocation page', async () => {
    const file = await loadElectoralVotes();
    const { bytes, meta } = await readSavedSample(ALLOCATION);
    expect(meta.url).toBe(file.apportionment.checked_against.source_url);
    const text = extractHtmlText(new TextDecoder('utf-8').decode(bytes));
    expect(text).toContain(file.apportionment.checked_against.quote);
    const byName = new Map<string, number>();
    for (const match of text.matchAll(/([A-Z][A-Za-z ]+?) - (\d+) votes/g)) {
      byName.set((match[1] ?? '').trim(), Number(match[2]));
    }
    expect(byName.size).toBe(51);
    for (const state of PIPELINE_STATES) {
      expect([state.code, byName.get(state.name)]).toEqual([
        state.code,
        rowOf([...file.states], state.code).electoral_votes,
      ]);
    }
  });

  it('refuses a row whose electoral votes are not its House seats plus two', async () => {
    const file = await loadElectoralVotes();
    const broken = withRows(file, (rows) => {
      rowOf(rows, 'TX').electoral_votes = 41;
    });
    expect(checkElectoralVotes(broken)).toEqual([
      'states[43] (TX): electoral_votes 41 is not house_seats 38 + 2',
      'states: the electors sum to 539, not 538',
    ]);
  });

  it('excepts the District at three electors and no House seat', async () => {
    const file = await loadElectoralVotes();
    expect(rowOf([...file.states], 'DC')).toEqual({
      state: 'DC',
      house_seats: 0,
      electoral_votes: 3,
    });
    const asState = withRows(file, (rows) => {
      const dc = rowOf(rows, 'DC');
      dc.house_seats = 1;
      dc.electoral_votes = 3;
    });
    expect(checkElectoralVotes(asState)).toEqual([
      'states[8] (DC): the District has no House seat and 3 electors',
    ]);
    const four = withRows(file, (rows) => {
      rowOf(rows, 'DC').electoral_votes = 4;
    });
    expect(checkElectoralVotes(four)).toContain(
      'states[8] (DC): the District has no House seat and 3 electors',
    );
  });

  it('refuses a missing or repeated State and a total other than 538', async () => {
    const file = await loadElectoralVotes();
    const repeated = withRows(file, (rows) => {
      rows[rows.length - 1] = { state: 'AL', house_seats: 7, electoral_votes: 9 };
    });
    expect(checkElectoralVotes(repeated)).toEqual([
      'states[50] (AL): the state is listed twice',
      'states: no row for WY',
      'states: the electors sum to 544, not 538',
    ]);
    const grown = withRows(file, (rows) => {
      const ca = rowOf(rows, 'CA');
      ca.house_seats = 53;
      ca.electoral_votes = 55;
    });
    expect(checkElectoralVotes(grown)).toEqual(['states: the electors sum to 539, not 538']);
  });

  it('loadElectoralVotes throws a DataFileError naming the file', async () => {
    const file = await loadElectoralVotes();
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-electoral-'));
    try {
      const broken = withRows(file, (rows) => {
        rowOf(rows, 'OH').electoral_votes = 18;
      });
      await writeFile(join(dir, 'electoral-votes.yaml'), stringify(broken));
      const failure = await loadElectoralVotes(dir).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(DataFileError);
      expect((failure as DataFileError).problems[0]).toBe(
        'data/electoral-votes.yaml: states[35] (OH): electoral_votes 18 is not house_seats 15 + 2',
      );
      await writeFile(
        join(dir, 'electoral-votes.yaml'),
        stringify({
          ...file,
          states: [{ state: 'AL', house_seats: 7, electoral_votes: 9, note: 'x' }],
        }),
      );
      await expect(loadElectoralVotes(dir)).rejects.toBeInstanceOf(DataFileError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
