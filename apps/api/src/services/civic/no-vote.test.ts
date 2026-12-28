import { afterEach, describe, expect, it, vi } from 'vitest';
import { resultNoVote as read } from './no-vote.ts';

type Row = Parameters<typeof read>[0];

const warn = vi.fn();
const resultNoVote = (row: Row) => read(row, { warn });

afterEach(() => {
  warn.mockClear();
});

const LAW = {
  seats: 1,
  law: 'Fixture Election Code 10.515',
  law_url: 'https://law.example.test/fixture-code',
};
const declared = (name: string) => ({ name, party: null, votes: 0, winner: true });
const ROW: Row = {
  id: 'fixture-result',
  contested: false,
  totalVotes: null,
  candidates: [declared('Fixture Winner')],
  sourceUrl: 'https://clerk.example.test/fixture-declared',
  noVote: LAW,
};

describe('resultNoVote', () => {
  it('sends the seats and the law of a race that no vote decided', () => {
    expect(resultNoVote(ROW)).toEqual({
      seats: 1,
      law: 'Fixture Election Code 10.515',
      lawUrl: 'https://law.example.test/fixture-code',
    });
    expect(resultNoVote({ ...ROW, noVote: { ...LAW, law_url: null } })?.lawUrl).toBeNull();
    // An address that holds personal data is not sent; the law is still named.
    expect(
      resultNoVote({
        ...ROW,
        noVote: { ...LAW, law_url: 'https://law.example.test/fixture@example.test' },
      }),
    ).toMatchObject({ law: LAW.law, lawUrl: null });
  });

  it('sends nothing without a law, or where the row does not bear it out', () => {
    const cases: [string, Partial<Row>][] = [
      ['no law', { noVote: null }],
      ['no column', { noVote: undefined }],
      ['somebody else ran', { contested: true }],
      ['not known whether anybody else ran', { contested: null }],
      ['votes on file', { totalVotes: 1200 }],
      ['no paper', { sourceUrl: null }],
      ['nobody named', { candidates: [] }],
      ['names not known', { candidates: null }],
      ['votes of a person', { candidates: [{ ...declared('Fixture Winner'), votes: 7 }] }],
      ['a person who lost', { candidates: [{ ...declared('Fixture Winner'), winner: false }] }],
      ['more names than seats', { candidates: [declared('Fixture A'), declared('Fixture B')] }],
    ];
    for (const [name, change] of cases) {
      expect(resultNoVote({ ...ROW, ...change }), name).toBeNull();
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads a total of 0 as no votes on file', () => {
    expect(resultNoVote({ ...ROW, totalVotes: 0 })?.law).toBe(LAW.law);
  });

  it('leaves out a key added later, and says the rest', () => {
    expect(resultNoVote({ ...ROW, noVote: { ...LAW, rule_key: 'fixture' } })).toEqual({
      seats: 1,
      law: LAW.law,
      lawUrl: LAW.law_url,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs a value that cannot be read by the id of its result, and names nobody', () => {
    for (const noVote of [{ ...LAW, seats: 0 }, { seats: 1, law: '' }, 'Fixture text', [LAW]]) {
      warn.mockClear();
      expect(resultNoVote({ ...ROW, noVote })).toBeNull();
      expect(warn.mock.calls).toEqual([['civic.no_vote_invalid', { resultId: 'fixture-result' }]]);
    }
  });
});
