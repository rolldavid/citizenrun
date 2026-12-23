import { describe, expect, it } from 'vitest';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../types.ts';
import { writeEaseFile, writeMatcherFile, writeSearchFile, writeVotesFile } from './export-civic.ts';
import type { FinishedFile, NdjsonGzWriter } from './export-writer.ts';

// The civic writers against a stand-in database that answers each query with the next prepared
// result, in order. The queries themselves run against Postgres in export.int.test.ts.

type Fake = { ctx: JobContext; queries: () => number; touches: () => number };

function fakeContext(results: readonly unknown[][], aborted = false): Fake {
  const pending = [...results];
  let queries = 0;
  let touches = 0;
  const controller = new AbortController();
  if (aborted) {
    controller.abort();
  }
  const ctx = {
    signal: controller.signal,
    touch: () => {
      touches += 1;
      return Promise.resolve();
    },
    db: {
      execute: () => {
        queries += 1;
        const next = pending.shift();
        if (next === undefined) {
          return Promise.reject(new Error('No prepared result left for this query.'));
        }
        return Promise.resolve(next);
      },
    },
  } as unknown as JobContext;
  return { ctx, queries: () => queries, touches: () => touches };
}

function recordingWriter(): { writer: NdjsonGzWriter; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = [];
  const writer: NdjsonGzWriter = {
    write: (line) => {
      lines.push({ ...line });
      return Promise.resolve();
    },
    finish: () => Promise.resolve({} as FinishedFile),
  };
  return { writer, lines };
}

const OFFICE = '0190a000-0000-7000-8000-000000000001';
const ELECTION_A = '0190a000-0000-7000-8000-000000000002';
const ELECTION_B = '0190a000-0000-7000-8000-000000000003';
const ELECTION_C = '0190a000-0000-7000-8000-000000000004';
const PERSON_NEW = '0190a000-0000-7000-8000-000000000005';
const PERSON_HELD = '0190a000-0000-7000-8000-000000000006';

describe('the civic export files', () => {
  it('votes lines carry the result, office and district columns and not the row id', async () => {
    const fake = fakeContext([
      [
        {
          id: '0190a000-0000-7000-8000-0000000000aa',
          officeId: OFFICE,
          officeTypeId: 'city_council',
          state: 'KS',
          electionDate: '2024-11-05',
          kind: 'general',
          turnoutClass: 'presidential',
          electorateKind: 'district',
          totalVotes: 1200,
          winnerVotes: 700,
          marginVotes: 200,
          contested: true,
          certified: true,
          seats: 1,
          seatsUpNext: 1,
          electorate: 5000,
          population: 9000,
          population18: 7000,
          geometryQuality: 'exact',
        },
      ],
    ]);
    const { writer, lines } = recordingWriter();
    expect(await writeVotesFile(fake.ctx, writer)).toBe(1);
    expect(lines).toEqual([
      {
        office_id: OFFICE,
        office_type_id: 'city_council',
        state: 'KS',
        election_date: '2024-11-05',
        kind: 'general',
        turnout_class: 'presidential',
        electorate_kind: 'district',
        total_votes: 1200,
        winner_votes: 700,
        margin_votes: 200,
        contested: true,
        certified: true,
        seats: 1,
        seats_up_next: 1,
        electorate: 5000,
        population: 9000,
        population_18: 7000,
        geometry_quality: 'exact',
      },
    ]);
    expect(fake.touches()).toBe(1);
  });

  it('ease lines mark a newcomer win true, an officeholder win false and no winner null', async () => {
    const snapshot = (electionId: string) => ({
      officeId: OFFICE,
      electionId,
      takenOn: '2024-08-01',
      ease: '0.25',
      easeInputs: [],
      votesToWin: 600,
    });
    const fake = fakeContext([
      [snapshot(ELECTION_A), snapshot(ELECTION_B), snapshot(ELECTION_C)],
      [
        { electionId: ELECTION_A, personId: PERSON_NEW },
        { electionId: ELECTION_B, personId: PERSON_HELD },
      ],
      [{ officeId: OFFICE, personId: PERSON_HELD, takenOn: '2024-08-01' }],
    ]);
    const { writer, lines } = recordingWriter();
    expect(await writeEaseFile(fake.ctx, writer)).toBe(3);
    expect(lines.map((line) => line.newcomer_won)).toEqual([true, false, null]);
    expect(lines[0]).toEqual({
      office_id: OFFICE,
      election_id: ELECTION_A,
      taken_on: '2024-08-01',
      ease: 0.25,
      ease_inputs: [],
      votes_to_win: 600,
      newcomer_won: true,
    });
  });

  it('matcher lines hold the features and the resolution only', async () => {
    const fake = fakeContext([
      [{ id: '0190a000-0000-7000-8000-0000000000bb', features: { score: 0.9 }, resolution: 'matched' }],
    ]);
    const { writer, lines } = recordingWriter();
    expect(await writeMatcherFile(fake.ctx, writer)).toBe(1);
    expect(lines).toEqual([{ features: { score: 0.9 }, resolution: 'matched' }]);
  });

  it('search writes nothing and reads no rows when no query is frequent', async () => {
    const fake = fakeContext([[]]);
    const { writer, lines } = recordingWriter();
    expect(await writeSearchFile(fake.ctx, writer)).toBe(0);
    expect(lines).toEqual([]);
    expect(fake.queries()).toBe(1);
  });

  it('search lines carry the query, scores, results, click, day and re-rank inputs and not the row id', async () => {
    const fake = fakeContext([
      [{ q: 'fixture mayor' }],
      [
        {
          id: '41',
          query: 'Fixture Mayor',
          powerScores: null,
          resultOfficeIds: [OFFICE],
          clickedOfficeId: OFFICE,
          day: '2026-12-01',
        },
      ],
      [
        {
          office_id: OFFICE,
          level: 'local',
          district_population: 1_000,
          jurisdiction_population: 9_000,
        },
      ],
    ]);
    const { writer, lines } = recordingWriter();
    expect(await writeSearchFile(fake.ctx, writer)).toBe(1);
    expect(lines).toEqual([
      {
        query: 'Fixture Mayor',
        power_scores: null,
        result_office_ids: [OFFICE],
        clicked_office_id: OFFICE,
        day: '2026-12-01',
        best_power_score: 0,
        result_count: 1,
        question: 0,
        results: [
          {
            rules_rank: 0,
            office_level: 0,
            power_match: 0,
            power_relevance: 0,
            log10_population: 3,
            clicked: 1,
          },
        ],
      },
    ]);
  });

  it('a shutdown after a batch stops the file for a retry', async () => {
    const fake = fakeContext([[]], true);
    const { writer } = recordingWriter();
    await expect(writeMatcherFile(fake.ctx, writer)).rejects.toBeInstanceOf(RetryableJobError);
  });
});
