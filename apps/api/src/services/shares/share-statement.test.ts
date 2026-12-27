import { sharedFixtures } from '@citizenrun/shared/testing';
import type { OfficeSummary, ResultView, SharedThing } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  officeStatement,
  personStatement,
  resultStatement,
  shareDigest,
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

  it('digests the fact and not how it is spelled', () => {
    const won = result({ candidates: [candidate('Fixture One', true)] });
    const digest = (office: OfficeSummary, view: ResultView): string =>
      shareDigest(resultStatement(office, view), null);
    const before = digest(ONE_SEAT, won);
    expect(before).toMatch(/^[0-9a-f]{64}$/u);
    expect(digest({ ...ONE_SEAT, title: 'Another title' }, won)).toBe(before);
    expect(digest(ONE_SEAT, { ...won, certified: !won.certified })).toBe(before);
    for (const name of ['FIXTURE ONE', 'One, Fixture A.', 'F. One Jr.', 'Fixture "Fix" Óne']) {
      expect(digest(ONE_SEAT, { ...won, candidates: [candidate(name, true)] }), name).toBe(before);
    }
    expect(digest(ONE_SEAT, { ...won, marginVotes: 311 })).not.toBe(before);
    expect(digest(ONE_SEAT, { ...won, candidates: [candidate('Fixture Two', true)] })).not.toBe(
      before,
    );
    const vote = (option: 'yes' | 'no', name: string) =>
      shareDigest(
        { template: 'share.vote', values: { name, option, identifier: 'SB 12' } },
        'measure-1',
      );
    expect(vote('yes', 'Fixture One')).toBe(vote('yes', 'Fixture Two'));
    expect(vote('yes', 'Fixture One')).not.toBe(vote('no', 'Fixture One'));
  });
});
