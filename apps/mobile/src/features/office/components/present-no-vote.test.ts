import { createI18n } from '@citizenrun/shared';
import type { ResultView, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';

import { presentNoVote } from './present-no-vote';
import {
  presentResultPeople,
  presentResults,
  presentTurnoutNotKnown,
} from './present-office-scores';

// The presenters are pure; the parts their imports load draw only on a page or a phone.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));
vi.mock('./office-result-people', () => ({ OfficeResultPeople: (): null => null }));
vi.mock('./office-result-year', () => ({
  OfficeResultYear: (): null => null,
  OfficeResultWords: (): null => null,
  OfficeResultSeat: (): null => null,
}));

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

const vm = fixtures.officeNoVoteHeld;
if (vm.status !== 'ready') {
  throw new Error('the fixture is not a ready state');
}
const { office } = vm.data;
const [declared, uncounted, voted] = office.results;
if (declared === undefined || uncounted === undefined || voted === undefined) {
  throw new Error('the fixture has three results');
}

/** The declared result with this many names for this many seats. */
function filed(names: number, seats: number): ResultView {
  return {
    ...(declared as ResultView),
    candidates: Array.from({ length: names }, (_, at) => ({
      name: `Fixture Filer ${String(at + 1)}`,
      party: null,
      votes: 0,
      winner: true,
    })),
    noVote: { seats, law: 'Fixture Election Code 10.515', lawUrl: null },
  };
}

/** The footing that a press on the row of one result opens. */
function footingOf(result: ResultView): FieldProofProps {
  const openProof = vi.fn();
  const table = presentResults({ ...office, results: [result] }, t, ctx, {
    openProof,
    proofBind: () => ({ onReport: null, onClose: () => undefined }),
  });
  table?.rows[0]?.onPress?.();
  return openProof.mock.calls[0]?.[0] as FieldProofProps;
}

describe('a race that no vote decided', () => {
  it('says that the law declared the winner, by how many filed for how many seats', () => {
    const said = (names: number, seats: number) => presentNoVote(filed(names, seats), t)?.sentence;
    expect(said(1, 1)).toBe('Only one person filed. The law declares the winner without a vote.');
    expect(said(1, 3)).toBe('Only one person filed. The law declares the winner without a vote.');
    expect(said(3, 3)).toBe(
      'As many people filed as there are seats. The law declares the winners without a vote.',
    );
    expect(said(2, 3)).toBe(
      'Fewer people filed than there are seats. The law declares them the winners without a vote.',
    );
  });

  it('says nothing without a law on file, as in an answer of an older server', () => {
    expect(presentNoVote(uncounted, t)).toBeNull();
    const { noVote, ...older } = declared;
    expect(noVote).not.toBeNull();
    expect(presentNoVote(older as ResultView, t)).toBeNull();
    expect(presentNoVote({ ...declared, candidates: null }, t)).toBeNull();
    const footing = footingOf(uncounted);
    expect(footing.derived).toBeNull();
    expect(footing.sources).toHaveLength(1);
  });

  it('opens the law and the paper, each with its own address', () => {
    const footing = footingOf(declared);
    expect(footing.derived).toBe(
      'Only one person filed. The law declares the winner without a vote.',
    );
    expect(footing.sources).toMatchObject([
      {
        publisher: 'law.example.test',
        url: 'https://law.example.test/fixture-election-code-10-515',
        value: 'Fixture Election Code 10.515',
        checked: 'The law that says so',
      },
      {
        publisher: 'clerk.example.test',
        url: 'https://clerk.example.test/fixture-declared-elected-2026',
        value: 'The paper that names the winner',
      },
    ]);
    // A law with no address is named and leads nowhere.
    expect(footingOf(filed(2, 2)).sources).toMatchObject([
      { publisher: 'Fixture Election Code 10.515', url: null, value: null },
      { value: 'The paper that names the winners' },
    ]);
  });

  it('never prints 0 votes, with the law on file or without it', () => {
    const people = (result: ResultView) => presentResultPeople(office, result, t, ctx);
    expect(people(declared)).toMatchObject({
      rows: [{ name: 'Fixture Holder', outcome: 'Won', votes: null, share: null }],
      note: null,
    });
    expect(people(uncounted)).toMatchObject({
      rows: [{ votes: null, share: null }],
      note: 'The votes of everyone who ran are not known yet.',
    });
    expect(people({ ...uncounted, contested: true })).toMatchObject({
      rows: [{ votes: null }],
      note: 'The votes of everyone who ran are not known yet.',
    });
    expect(people(voted)).toMatchObject({ rows: [{ votes: '30,112 votes' }] });

    const page = { openProof: vi.fn(), proofBind: vi.fn() };
    const votesOf = (result: ResultView) =>
      presentResults({ ...office, results: [result] }, t, ctx, page)?.rows[0]?.cells['votes'];
    expect(votesOf(declared)).toEqual({ text: 'No vote held', about: false });
    expect(votesOf(uncounted)).toEqual({ text: null, about: false });
    expect(votesOf({ ...uncounted, totalVotes: 0 })).toEqual({ text: null, about: false });
    expect(votesOf(voted)).toEqual({ text: '30,112', about: false });
  });

  it('a count just begun has no votes yet, for nobody', () => {
    const begun: ResultView = {
      ...uncounted,
      contested: true,
      totalVotes: 0,
      winnerVotes: 0,
      marginVotes: 0,
      candidates: ['Fixture One', 'Fixture Two'].map((name) => ({
        name,
        party: null,
        votes: 0,
        winner: false,
      })),
    };
    expect(presentResultPeople(office, begun, t, ctx)).toMatchObject({
      rows: [{ votes: null }, { votes: null }],
      note: 'The votes of everyone who ran are not known yet.',
    });
    const page = { openProof: vi.fn(), proofBind: vi.fn() };
    const cells = presentResults({ ...office, results: [begun] }, t, ctx, page)?.rows[0]?.cells;
    expect(cells?.['votes']).toEqual({ text: null, about: false });
    expect(cells?.['margin']).toEqual({ text: null, about: false });
  });

  it('says that nobody else ran only where the votes bear it out', () => {
    const page = { openProof: vi.fn(), proofBind: vi.fn() };
    const marginOf = (result: ResultView) =>
      presentResults({ ...office, results: [result] }, t, ctx, page)?.rows[0]?.cells['margin'];
    expect(marginOf(voted)).toEqual({ text: 'Nobody else ran', about: false });
    expect(marginOf(declared)).toEqual({ text: 'Nobody else ran', about: false });
    // A winner with no votes and no law on file: who is listed is all that is known.
    expect(marginOf(uncounted)).toEqual({ text: 'No other candidate listed', about: false });
    const unmarked = (uncounted.candidates ?? []).map((one) => ({ ...one, winner: false }));
    for (const candidates of [unmarked, []]) {
      expect(marginOf({ ...uncounted, candidates })).toEqual({ text: null, about: false });
    }
    // Votes went to somebody the list does not name.
    expect(marginOf({ ...voted, totalVotes: 31000 })).toEqual({
      text: 'No other candidate listed',
      about: false,
    });
    // A total with no votes of anybody named.
    expect(presentResultPeople(office, { ...uncounted, totalVotes: 812 }, t, ctx).note).toBe(
      'The votes of everyone who ran are not known yet.',
    );
  });

  it('has no turnout to miss', () => {
    const turnout = {
      rateBp: 5000,
      basis: 'registered',
      disputed: null,
    } as unknown as NonNullable<(typeof vm.data.depth.results)[number]['turnout']>;
    const [first] = vm.data.depth.results;
    if (first === undefined) {
      throw new Error('the fixture has depth');
    }
    const depth = { ...vm.data.depth, results: [{ ...first, resultId: voted.id, turnout }] };
    expect(presentTurnoutNotKnown({ ...office, results: [declared, voted] }, t, ctx, depth)).toBe(
      null,
    );
    expect(presentTurnoutNotKnown({ ...office, results: [uncounted, voted] }, t, ctx, depth)).toBe(
      'Turnout is not known yet for 2024.',
    );
  });
});
