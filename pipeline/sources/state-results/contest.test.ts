import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseContextFromFile } from '../../testing/filings.ts';
import { contestRow, kindFromLabel, resolveResultContest } from './contest.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import type { ContestTally, ResultsState } from './types.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/state-results');
const URL_OF = 'https://example.test/results-export';

function context(state: ResultsState) {
  return parseContextFromFile(join(FIXTURES, state.toLowerCase(), 'zz-parse-context.fixtures.ts'));
}

async function tallies(state: ResultsState, file: string, date: string) {
  return STATE_RESULTS_SOURCES[state].parse(
    new Uint8Array(readFileSync(join(FIXTURES, state.toLowerCase(), file))),
    date,
  );
}

function find(list: readonly ContestTally[], name: string, jurisdiction?: string): ContestTally {
  const found = list.find(
    (t) =>
      t.contestName === name && (jurisdiction === undefined || t.jurisdictionText === jurisdiction),
  );
  if (found === undefined) throw new Error(`no tally ${name}`);
  return found;
}

describe('resolveResultContest', () => {
  it('North Carolina: a municipal general on its expand election', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    expect(
      resolveResultContest(
        'NC',
        find(list, 'CITY OF CHARLOTTE MAYOR'),
        '2025-11-04',
        URL_OF,
        context('NC'),
      ),
    ).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'general',
      party: null,
      electionKey: 'nc-charlotte-city-mayor-of-charlotte|2025-11-04|general|',
    });
  });

  it('Washington: an August contest with no expand election is a top-two primary', async () => {
    const list = await tallies('WA', '20250805_AllCounties.csv', '2025-08-05');
    expect(
      resolveResultContest(
        'WA',
        find(list, 'Wahkiakum County Sheriff'),
        '2025-08-05',
        URL_OF,
        context('WA'),
      ),
    ).toEqual({
      officeSlug: 'wa-wahkiakum-county-sheriff',
      kind: 'primary',
      party: null,
      electionKey: null,
    });
  });

  it('Louisiana: a parish office on a date whose elections share one kind', async () => {
    const list = await tallies('LA', 'election-results-2026-06-27.xlsx', '2026-06-27');
    expect(
      resolveResultContest(
        'LA',
        find(list, 'Sheriff', 'Jackson'),
        '2026-06-27',
        URL_OF,
        context('LA'),
      ),
    ).toEqual({
      officeSlug: 'la-jackson-parish-sheriff',
      kind: 'primary_runoff',
      party: null,
      electionKey: null,
    });
  });

  it('Virginia: a statewide office on its expand election', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    expect(
      resolveResultContest('VA', find(list, 'Governor'), '2025-11-04', URL_OF, context('VA')),
    ).toEqual({
      officeSlug: 'va-virginia-governor',
      kind: 'general',
      party: null,
      electionKey: 'va-virginia-governor|2025-11-04|general|',
    });
  });

  it('an unknown contest is unmapped', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const unknown: ContestTally = { ...mayor, contestName: 'FIXTURE AUTHORITY OF NOWHERE' };
    expect(resolveResultContest('NC', unknown, '2025-11-04', URL_OF, context('NC'))).toBeNull();
  });

  it('a tally with only write-ins is unmapped', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const writeIns: ContestTally = {
      ...mayor,
      candidates: mayor.candidates.filter((candidate) => candidate.writeIn),
    };
    expect(resolveResultContest('NC', writeIns, '2025-11-04', URL_OF, context('NC'))).toBeNull();
  });

  it('kind from the source outside the window', async () => {
    const list = await tallies('NC', 'results_pct_20251104.zip', '2025-11-04');
    const mayor = find(list, 'CITY OF CHARLOTTE MAYOR');
    const primary: ContestTally = {
      ...mayor,
      contestName: 'CITY OF CHARLOTTE MAYOR (DEM)',
      partyText: 'DEM',
    };
    expect(resolveResultContest('NC', primary, '2015-09-15', URL_OF, context('NC'))).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const runoff: ContestTally = {
      ...primary,
      contestName: 'CITY OF CHARLOTTE MAYOR (SECOND PRIMARY)',
    };
    expect(resolveResultContest('NC', runoff, '2015-10-06', URL_OF, context('NC'))?.kind).toBe(
      'primary_runoff',
    );
    const general = resolveResultContest('NC', mayor, '2015-11-03', URL_OF, context('NC'));
    expect(general).toEqual({
      officeSlug: 'nc-charlotte-city-mayor-of-charlotte',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('Washington outside the window: November is the general, another month a special', async () => {
    const list = await tallies('WA', '20250805_AllCounties.csv', '2025-08-05');
    const sheriff = find(list, 'Wahkiakum County Sheriff');
    expect(resolveResultContest('WA', sheriff, '2025-11-04', URL_OF, context('WA'))?.kind).toBe(
      'general',
    );
    expect(resolveResultContest('WA', sheriff, '2025-04-22', URL_OF, context('WA'))?.kind).toBe(
      'special',
    );
  });

  it('Virginia outside the window: the database names the election', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    const governor = find(list, 'Governor');
    const primary: ContestTally = {
      ...governor,
      electionLabel: 'Primary Election',
      partyText: 'Democratic',
    };
    expect(resolveResultContest('VA', primary, '2025-06-17', URL_OF, context('VA'))).toEqual({
      officeSlug: 'va-virginia-governor',
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const unnamed: ContestTally = { ...governor, electionLabel: null };
    expect(resolveResultContest('VA', unnamed, '2025-06-17', URL_OF, context('VA'))).toBeNull();
  });
});

describe('kindFromLabel', () => {
  it('reads the source’s election types', () => {
    expect(kindFromLabel('General')).toBe('general');
    expect(kindFromLabel('General Election')).toBe('general');
    expect(kindFromLabel('Primary Election')).toBe('primary');
    expect(kindFromLabel('Special Election')).toBe('special');
    expect(kindFromLabel('Runoff')).toBe('general_runoff');
    expect(kindFromLabel('Primary Runoff')).toBe('primary_runoff');
    expect(kindFromLabel('Local Election')).toBe('general');
    expect(kindFromLabel('Constitutional Amendment')).toBeNull();
    expect(kindFromLabel(null)).toBeNull();
  });
});

describe('contestRow', () => {
  it('carries the office, district and jurisdiction texts the maps read', async () => {
    const list = await tallies('VA', 'download_search-2025-11-04.csv', '2025-11-04');
    const board = find(list, 'Board of Supervisors', 'Albemarle County');
    expect(contestRow('VA', board, '2025-11-04', URL_OF)).toMatchObject({
      office_text: 'Board of Supervisors',
      district_text: 'Jack Jouett District',
      jurisdiction_text: 'Albemarle County',
      name: 'Sally A. Duncan',
      election_date: '2025-11-04',
      source_url: URL_OF,
      status: 'filed',
    });
  });
});
