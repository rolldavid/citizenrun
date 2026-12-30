import { createI18n, loadRecordCatalogs } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  HOUSE,
  SENATE,
  body,
  family,
  line,
  topic,
} from '@/features/record/view-models/record-fixture-builders';
import {
  COUNCIL_VOTES,
  HELD_VOTE,
  WORKED_OUT_VOTES,
} from '@/features/record/view-models/__fixtures__/vote-rows';

import { recordBodyNames } from '@/ui/present/present-record';
import type { RecordSectionT } from '@/ui/present/present-record';
import { presentTopicRow, presentVoteGlance, sortedLines } from '@/ui/present/present-votes-glance';

const t = createI18n().getFixedT(null, ['record', 'common']) as unknown as RecordSectionT;
const ONE_BODY = recordBodyNames([{ bodyKey: SENATE.key, name: SENATE.name }]);
const TWO_BODIES = recordBodyNames([
  { bodyKey: SENATE.key, name: SENATE.name },
  { bodyKey: HOUSE.key, name: HOUSE.name },
]);

beforeAll(loadRecordCatalogs);

describe('a topic as one row', () => {
  it('names the side, the number of votes, and draws the share of that side', () => {
    const row = presentTopicRow(
      topic({
        families: [family({ lines: [], category: 'mostly_for', kSide: 8, mCounted: 10 })],
        listedCount: 14,
      }),
      t,
      ONE_BODY,
    );
    expect(row.title).toBe('Fixture topic A');
    expect(row.figure).toBe('10 votes');
    expect(row.lines).toEqual([{ text: 'Mostly for fixture program A', quiet: false }]);
    expect(row.share).toBeCloseTo(0.8);
  });

  it('draws the share against where the words say against', () => {
    const row = presentTopicRow(
      topic({
        families: [family({ lines: [], category: 'mostly_against', kSide: 1, mCounted: 9 })],
      }),
      t,
      ONE_BODY,
    );
    expect(row.lines[0]?.text).toBe('Mostly against fixture program A');
    expect(row.share).toBeCloseTo(8 / 9);
  });

  it('gives no words of a side and no bar with too few votes', () => {
    const few = family({ lines: [], category: null, kSide: 2, mCounted: 2 });
    expect(presentTopicRow(topic({ families: [few], listedCount: 5 }), t, ONE_BODY)).toEqual({
      title: 'Fixture topic A',
      figure: '2 votes',
      lines: [],
      share: null,
    });
    expect(presentTopicRow(topic({ listedCount: 1 }), t, ONE_BODY).figure).toBe('1 vote');
  });

  it('never adds the counts of two measures', () => {
    const row = presentTopicRow(
      topic({
        families: [
          family({ lines: [], category: 'mostly_for', kSide: 5, mCounted: 6 }),
          family({ lines: [], body: HOUSE, category: 'mostly_against', kSide: 0, mCounted: 4 }),
        ],
        listedCount: 12,
      }),
      t,
      TWO_BODIES,
    );
    expect(row.figure).toBeNull();
    expect(row.share).toBeNull();
    expect(row.lines.map(({ text }) => text)).toEqual([
      'Mostly for fixture program A · 6 votes · Fixture Senate',
      'Mostly against fixture program A · 4 votes · Fixture House',
    ]);
  });

  it('names an earlier office under its words', () => {
    const row = presentTopicRow(
      topic({
        families: [
          family({
            lines: [],
            kind: 'prior_office_votes',
            category: 'mostly_for',
            kSide: 6,
            mCounted: 7,
          }),
        ],
      }),
      t,
      ONE_BODY,
    );
    expect(row.lines[1]).toEqual({ text: 'Fixture Senate', quiet: true });
  });
});

describe('a vote as one row', () => {
  it('has the title in plain words, the day, and the vote in a word', () => {
    const [vote] = COUNCIL_VOTES;
    if (vote === undefined) throw new Error('no vote');
    const row = presentVoteGlance(vote, t, 'en-US');
    expect(row?.title).toBe('Resurfacing contract for Fixture Avenue');
    expect(row?.figure).toBe('Yes');
    expect(row?.lines).toHaveLength(1);
  });

  it('says openly that a vote is worked out and not named', () => {
    const lines = WORKED_OUT_VOTES.flatMap((vote) => presentVoteGlance(vote, t, 'en-US') ?? []).map(
      (row) => row.lines.at(-1)?.text,
    );
    expect(lines).toContain('Worked out from the result');
  });

  it('draws no held vote', () => {
    expect(presentVoteGlance(HELD_VOTE, t, 'en-US')).toBeNull();
  });
});

it('says how many votes are sorted, and the body where more than one says it', () => {
  const lead = (name: string): ReturnType<typeof line> =>
    line('record.summary_lead', { count: 21, recorded: 640, sinceYear: 2023, body: name });
  const one = body({ summary: [lead(SENATE.name)] });
  expect(sortedLines([one], t)).toEqual(['21 of 640 votes since 2023 are sorted by topic']);
  expect(sortedLines([one, body({ body: HOUSE, summary: [lead(HOUSE.name)] })], t)[1]).toBe(
    'Fixture House: 21 of 640 votes since 2023 are sorted by topic',
  );
  expect(sortedLines([body()], t)).toEqual([]);
});
