import { expect, it } from 'vitest';
import { repeatedResults } from './index.ts';
import type { ResolvedResultContest } from './contest.ts';

it('rejects both parts of a resolved duplicate even when one would later be excluded', () => {
  const base: ResolvedResultContest = {
    officeSlug: 'county-office',
    kind: 'general',
    party: null,
    electionKey: null,
  };
  const second = { ...base, party: 'democratic', electionKey: 'other' };
  const primary = { ...base, kind: 'primary' as const, party: 'democratic' };
  const other = { ...primary, party: 'republican' };
  const rows = [base, second, primary, other, { ...base, officeSlug: 'county-office-two' }];
  const repeated = repeatedResults(
    '2026-11-03',
    rows.map((contest) => ({ contest })),
  );
  expect(rows.map(repeated)).toEqual([true, true, false, false, false]);
});

it('holds back colliding same-office same-date contests until a database seat column lands', () => {
  const board = (seatKey?: string): ResolvedResultContest => ({
    officeSlug: 'va-spotsylvania-county-board-of-supervisors',
    kind: 'general',
    party: null,
    electionKey: null,
    ...(seatKey !== undefined ? { seatKey } : {}),
  });
  const rows = [
    board('chancellor'),
    board('courtland'),
    board('livingston'),
    board('salem'),
    board('at-large'),
    board('short-term'),
    board(),
    board(),
  ];
  const repeated = repeatedResults(
    '2023-11-07',
    rows.map((contest) => ({ contest })),
  );
  // Every row shares the 4-part database contest key (office, date, kind, party), so all are held.
  expect(rows.map(repeated)).toEqual([true, true, true, true, true, true, true, true]);
});
