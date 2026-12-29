import { sharedFixtures } from '@citizenrun/shared/testing';
import type { OfficeSummary, ResultView, SharedThing } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  officeStatement,
  personStatement,
  resultDigest,
  resultStatement,
  sameFact,
  voteDigest,
} from './share-statement.ts';

const things: [string, SharedThing][] = Object.entries(sharedFixtures);

const OFFICE = things.flatMap(([, thing]) =>
  thing.type === 'result' && thing.details !== null ? [thing.details.office] : [],
)[0] as OfficeSummary;
const RESULT = things.flatMap(([, thing]) =>
  thing.type === 'result' && thing.details !== null ? [thing.details.result] : [],
)[0] as ResultView;
const ONE_SEAT = { ...OFFICE, seats: 1, bodySize: null };

function candidate(name: string, winner: boolean): NonNullable<ResultView['candidates']>[number] {
  const [first] = RESULT.candidates ?? [];
  if (first === undefined) {
    throw new Error('The fixture result has no candidate.');
  }
  return { ...first, name, winner };
}

function result(over: Partial<ResultView>): ResultView {
  return { ...RESULT, contested: true, marginVotes: 312, retention: null, ...over };
}

describe('the statement of a share', () => {
  it('is the one each fixture of the shape carries', () => {
    let checked = 0;
    for (const [name, thing] of things) {
      if (thing.statement === null) {
        continue;
      }
      if (thing.type === 'office' && thing.details !== null) {
        expect(officeStatement(thing.details.office), name).toEqual(thing.statement);
        checked += 1;
      } else if (thing.type === 'person' && thing.details !== null) {
        expect(personStatement(thing.details.person), name).toEqual(thing.statement);
        checked += 1;
      } else if (thing.type === 'result' && thing.details !== null) {
        const { office, result: view } = thing.details;
        expect(resultStatement(office, view), name).toEqual(thing.statement);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('names no single winner where several won, nobody did or it is not known', () => {
    const two = [candidate('Fixture One', true), candidate('Fixture Two', true)];
    expect(resultStatement(ONE_SEAT, result({ candidates: two }))).toMatchObject({
      template: 'share.result_decided',
      values: { count: 312 },
    });
    const none = [candidate('Fixture One', false), candidate('Fixture Two', false)];
    expect(resultStatement(ONE_SEAT, result({ candidates: none })).template).toBe(
      'share.result_in',
    );
    expect(resultStatement(ONE_SEAT, result({ marginVotes: null })).template).toBe(
      'share.result_in',
    );
    const alone = result({ contested: false, candidates: two });
    expect(resultStatement(ONE_SEAT, alone)).toMatchObject({
      template: 'share.result_unopposed',
      values: { winner: null },
    });
  });

  it('says of a race with one name whether the votes bear out that nobody else ran', () => {
    const only = [{ ...candidate('Fixture One', true), votes: 900 }];
    const alone = (totalVotes: number): ResultView =>
      result({ contested: false, winnerVotes: 900, totalVotes, candidates: only });
    expect(resultStatement(ONE_SEAT, alone(900)).values).toMatchObject({ nobodyElseRan: true });
    expect(resultStatement(ONE_SEAT, alone(940)).values).toMatchObject({ nobodyElseRan: false });
  });
});

describe('whether a result was corrected', () => {
  const won = (name: string, over: Partial<ResultView> = {}): string =>
    resultDigest(
      result({ candidates: [candidate(name, true), candidate('Fixture Loser', false)], ...over }),
    );
  const before = won('Fixture One');

  it('is asked of a digest that says nothing by itself', () => {
    expect(before).toMatch(/^[0-9a-f]{64}$/u);
    expect(before).not.toBe(won('Fixture Two'));
  });

  it('takes a name spelled another way, or certified as it stood, for the same', () => {
    expect(sameFact(before, won('Fixture One', { certified: !RESULT.certified }))).toBe(true);
    for (const name of [
      'FIXTURE ONE',
      'One, Fixture A.',
      'F. One Jr.',
      'Fixture "Fix" \u00d3ne',
      'One',
      // A short name; and, more mildly, another person of the surname with the very same margin.
      'Gale One',
    ]) {
      expect(sameFact(before, won(name)), name).toBe(true);
      expect(sameFact(won(name), before), name).toBe(true);
    }
    expect(sameFact(won('William Smith'), won('Bill Smith'))).toBe(true);
  });

  it('takes another winner, count, day or kind of outcome for a correction', () => {
    const others: [string, string][] = [
      ['another surname', won('Fixture Two')],
      ['another count', won('Fixture One', { marginVotes: 311 })],
      ['another day', won('Fixture One', { electionDate: '2020-11-03' })],
      ['no opponent', won('Fixture One', { contested: false })],
      [
        'two winners',
        resultDigest(
          result({ candidates: [candidate('Fixture One', true), candidate('Fixture Two', true)] }),
        ),
      ],
      ['no winner', resultDigest(result({ candidates: [candidate('Fixture One', false)] }))],
    ];
    for (const [name, digest] of others) {
      expect(sameFact(before, digest), name).toBe(false);
    }
  });

  it('takes what is filled in for no correction', () => {
    const unnamed = resultDigest(result({ candidates: null }));
    expect(sameFact(unnamed, before)).toBe(true);
    expect(sameFact(unnamed, won('Fixture Two'))).toBe(true);
    expect(sameFact(unnamed, won('Fixture One', { marginVotes: 311 }))).toBe(false);
    // The margin came after the winner.
    expect(sameFact(won('Fixture One', { marginVotes: null }), before)).toBe(true);
    const alone = { contested: false } as const;
    expect(
      sameFact(resultDigest(result({ candidates: null, ...alone })), won('Fixture One', alone)),
    ).toBe(true);
    // That there was no opponent, learned later.
    const notSaid = won('Fixture One', { contested: null, marginVotes: null });
    expect(sameFact(notSaid, won('Fixture One', alone))).toBe(true);
    expect(sameFact(notSaid, won('Fixture Two', alone))).toBe(false);
    // A first round nobody won is known to have no winner.
    const undecided = resultDigest(result({ candidates: [candidate('Fixture One', false)] }));
    expect(sameFact(undecided, before)).toBe(false);
  });

  it('compares a retention by its outcome and its share', () => {
    const kept = (retained: boolean | null, yesPct: number): string =>
      resultDigest(result({ retention: { retained, yesPct, yesVotes: null, noVotes: null } }));
    expect(sameFact(kept(true, 61), kept(true, 61))).toBe(true);
    expect(sameFact(kept(true, 61), kept(true, 62))).toBe(false);
    expect(sameFact(kept(true, 61), kept(false, 61))).toBe(false);
    expect(sameFact(kept(null, 61), kept(true, 61))).toBe(true);
  });
});

describe('whether a vote was corrected', () => {
  it('compares how it was cast and on what', () => {
    type Vote = Parameters<typeof voteDigest>[0];
    const vote = (option: Vote['option'], key: string, onMotion = false): string =>
      voteDigest({ option, onMotion, measure: { key } } as Vote);
    expect(sameFact(vote('yes', 'measure-1'), vote('yes', 'measure-1'))).toBe(true);
    expect(sameFact(vote('yes', 'measure-1'), vote('no', 'measure-1'))).toBe(false);
    expect(sameFact(vote('yes', 'measure-1'), vote('yes', 'measure-2'))).toBe(false);
    expect(sameFact(vote('yes', 'measure-1'), vote('yes', 'measure-1', true))).toBe(false);
  });
});
