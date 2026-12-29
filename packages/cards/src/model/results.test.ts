import type { OfficeSummary, ResultView } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX, FIXTURE_OFFICE } from '../__fixtures__/office.fixtures.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import type { ResultsData } from './card-data.ts';
import { altText, altTextSentences, buildResultsModel } from './results.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const CANDIDATE = { name: 'Fixture Runner', party: null, votes: 1000, winner: false };

/** The fixture office's November 2026 result: contested, certified, three candidates. */
const RESULT: ResultView = {
  id: 'fixture-result-2',
  electionDate: '2026-11-03',
  kind: 'general',
  party: null,
  seat: null,
  noVote: null,
  turnoutClass: 'midterm_general',
  totalVotes: 9800,
  turnoutPct: 41,
  winnerVotes: 5502,
  marginVotes: 1204,
  contested: true,
  candidates: [
    { ...CANDIDATE, votes: 5502, winner: true },
    { ...CANDIDATE, votes: 4298 },
    CANDIDATE,
  ],
  certified: true,
  sourceUrl: 'https://www.sos.example/results',
  checkedAt: '2026-11-09T15:00:00Z',
  retention: null,
};

function data(result: Partial<ResultView> = {}, office: Partial<OfficeSummary> = {}): ResultsData {
  return { office: { ...FIXTURE_OFFICE, ...office }, result: { ...RESULT, ...result } };
}

/** One name with every vote. */
const ALONE: Partial<ResultView> = {
  contested: false,
  totalVotes: 5502,
  marginVotes: null,
  candidates: [{ ...CANDIDATE, name: 'Fixture Winner', votes: 5502, winner: true }],
};

function model(result: Partial<ResultView> = {}, office: Partial<OfficeSummary> = {}) {
  return buildResultsModel(data(result, office), t, FIXTURE_CTX);
}

describe('buildResultsModel', () => {
  it('a certified result won by a margin', () => {
    expect(model()).toEqual({
      kicker: { issueId: 'property-taxes', label: 'Property taxes' },
      statement: 'Won by 1,204 votes.',
      second: null,
      office: 'County Treasurer',
      placeLine: 'Election Nov 3, 2026',
      districtName: 'Fixture Wren County',
      place: null,
      illustrationId: 'county-treasurer',
      facts: [
        {
          kind: 'figure',
          value: '41%',
          aboutWord: 'about',
          label: 'Turnout',
          flag: false,
          dateLine: null,
        },
        {
          kind: 'figure',
          value: '3',
          aboutWord: null,
          label: 'Candidates',
          flag: false,
          dateLine: null,
        },
      ],
      sources: ['Results: sos.example, Nov 9.', 'Certified results.'],
    });
  });

  it('the statement per result', () => {
    expect(model(ALONE).statement).toBe('Won with no opponent.');
    // Votes went to nobody on the list: more than that is not known.
    expect(model({ ...ALONE, totalVotes: 5600 }).statement).toBe('No other candidate listed.');
    // A total of 0 is no count.
    expect(model({ totalVotes: 0, marginVotes: 0, candidates: [] }).statement).toBe(
      'The results are in.',
    );
    expect(model({ marginVotes: 1 }).statement).toBe('Won by 1 vote.');
    expect(model({ marginVotes: null }).statement).toBe('The results are in.');
    // With the number of seats not known, nobody is said to have won alone (D-1111).
    expect(model({ marginVotes: 12 }, { seatsKnown: false }).statement).toBe(
      'Decided by 12 votes.',
    );
    expect(model(ALONE, { seatsKnown: false }).statement).toBe('Nobody else ran.');
    expect(model({ contested: null, marginVotes: null }).statement).toBe('The results are in.');
  });

  it('the second sentence only while unofficial', () => {
    expect(model({ certified: false }).second).toBe('These results are not final yet.');
    expect(model({ certified: true }).second).toBeNull();
  });

  it('the kicker without a lead issue', () => {
    expect(model({}, { headlineIssueId: null, issues: [] }).kicker).toEqual({
      issueId: null,
      label: 'Results',
    });
  });

  it('turnout with about, and unknown', () => {
    expect(model({ turnoutPct: null }).facts[0]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Turnout',
      dateLine: null,
    });
  });

  it('a race without a vote has no turnout to miss', () => {
    const noVote = { seats: 1, law: 'Fixture Election Code 10.515', lawUrl: null };
    const declared: Partial<ResultView> = {
      ...ALONE,
      totalVotes: null,
      winnerVotes: null,
      turnoutPct: null,
      candidates: [{ ...CANDIDATE, votes: 0, winner: true }],
      noVote,
    };
    expect(model(declared)).toMatchObject({
      statement: 'Won with no opponent.',
      facts: [{ kind: 'phrase', phrase: 'No vote held', label: 'Turnout' }, { value: '1' }],
    });
    expect(altTextSentences(data(declared), t, FIXTURE_CTX)).toContain('No vote was held.');
    expect(altText(data(), t, FIXTURE_CTX)).not.toContain('No vote');
  });

  it('candidates one, other and unknown', () => {
    expect(model({ candidates: [CANDIDATE] }).facts[1]).toMatchObject({
      kind: 'figure',
      value: '1',
      label: 'Candidate',
    });
    // A line of write-ins is nobody, and a list without a name says nothing.
    const writeIns = { ...CANDIDATE, name: 'Write-ins', votes: 40 };
    const withWriteIns: Partial<ResultView> = {
      ...ALONE,
      totalVotes: 1040,
      winnerVotes: 1000,
      candidates: [{ ...CANDIDATE, winner: true }, writeIns],
    };
    expect(model(withWriteIns)).toMatchObject({
      statement: 'No other candidate listed.',
      facts: [{}, { value: '1', label: 'Candidate' }],
    });
    expect(altText(data(withWriteIns), t, FIXTURE_CTX)).toContain('1 candidate');
    expect(altText(data(withWriteIns), t, FIXTURE_CTX)).not.toContain('2 candidates');
    expect(model({ candidates: [] }).facts[1]).toMatchObject({ phrase: 'not known yet' });
    expect(model({ candidates: null }).facts[1]).toEqual({
      kind: 'phrase',
      phrase: 'not known yet',
      label: 'Candidates',
      dateLine: null,
    });
  });

  it('the source lines', () => {
    expect(model({ sourceUrl: null }).sources).toEqual([
      'Results checked Nov 9.',
      'Certified results.',
    ]);
    expect(model({ certified: false }).sources).toEqual([
      'Results: sos.example, Nov 9.',
      'Unofficial results.',
    ]);
    // No date checked: line 1 is left off, and no date is invented.
    expect(model({ checkedAt: null, certified: false }).sources).toEqual(['Unofficial results.']);
    // A date checked in another year carries its year.
    expect(model({ checkedAt: '2025-12-01T00:00:00Z' }).sources[0]).toBe(
      'Results: sos.example, Dec 1, 2025.',
    );
  });

  it('the publisher is shortened so the date is never cut', () => {
    const [line] = model({
      sourceUrl: 'https://elections.fixture-county-board-of-canvassers.test/x',
    }).sources;
    expect(line).toBe('Results: fixture-county-board-…, Nov 9.');
    expect(Array.from(line ?? '')).toHaveLength(39);
  });

  it('the total of votes cast is never printed', () => {
    expect(JSON.stringify(model())).not.toContain('9,800');
  });
});

describe('results alt text', () => {
  it('every sentence', () => {
    expect(altTextSentences(data({ certified: false }), t, FIXTURE_CTX)).toEqual([
      'County Treasurer, Fixture Wren County, ZZ.',
      'Won by 1,204 votes.',
      'These results are not final yet.',
      'About 41 percent turnout.',
      '3 candidates.',
    ]);
    expect(altText(data(ALONE), t, FIXTURE_CTX)).toBe(
      'County Treasurer, Fixture Wren County, ZZ. Won with no opponent. About 41 percent turnout. ' +
        '1 candidate.',
    );
    expect(altTextSentences(data({ turnoutPct: null, candidates: null }), t, FIXTURE_CTX)).toEqual([
      'County Treasurer, Fixture Wren County, ZZ.',
      'Won by 1,204 votes.',
    ]);
  });
});
