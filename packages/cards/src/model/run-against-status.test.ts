import type { OfficeSummary, ResultView } from '@citizenrun/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  FIXTURE_CTX,
  FIXTURE_OFFICE,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import type { FeedCanvasOptions } from '../feed.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { t } from '../regions/testing/support.ts';
import { buildOfficeHeroModel } from './office-hero.ts';
import {
  altText,
  altTextSentences,
  buildRunAgainstModel,
  deadlineAltSentence,
  payAltSentence,
  titleAltSentence,
} from './run-against.ts';
import type { RunAgainstData } from './run-against.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const STICKER: FeedCanvasOptions = { stickerAllowed: true, photoHrefFor: () => null };
const NO_STICKER: FeedCanvasOptions = { stickerAllowed: false, photoHrefFor: () => null };

/** A stage result of the fixture office: contested, certified, with no margin. */
const RESULT: ResultView = {
  id: 'fixture-result-1',
  electionDate: '2024-11-05',
  kind: 'general',
  party: null,
  seat: null,
  noVote: null,
  turnoutClass: 'midterm_general',
  totalVotes: null,
  turnoutPct: null,
  winnerVotes: null,
  marginVotes: null,
  contested: true,
  candidates: null,
  certified: true,
  sourceUrl: null,
  checkedAt: null,
  retention: null,
};

/** A race whose winner has every vote. */
const ALONE = { contested: false, totalVotes: 4_210, winnerVotes: 4_210 } as const;

function dataWith(
  office: Partial<OfficeSummary>,
  lastResult: Partial<ResultView> | null,
): RunAgainstData {
  const merged = { ...FIXTURE_OFFICE, ...office };
  return {
    office: merged,
    featuredPerson: merged.featuredOfficeholder,
    lastResult: lastResult === null ? null : { ...RESULT, ...lastResult },
  };
}

const HOLDER = 'Held by Carol Wynn since 2019.';

describe('run-against status', () => {
  it('open seat comes first', () => {
    const data = dataWith({ openSeat: 'vacant' }, { contested: false });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBe('Open seat');
    // A holder who is only likely to leave has no such sticker: the last race's result stands.
    const likely = dataWith({ openSeat: 'not_running' }, ALONE);
    expect(buildRunAgainstModel(likely, t, FIXTURE_CTX, STICKER).top.sticker).toBe(
      'Uncontested 2024',
    );
    // The holder sentence already says "Open seat."; the status adds no sentence.
    expect(altTextSentences(data, t, FIXTURE_CTX)).not.toContain('The 2024 race was uncontested.');
  });

  it('an uncontested race', () => {
    const race = { ...ALONE, electionDate: '2023-11-07' };
    const data = dataWith({ openSeat: null }, race);
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBe(
      'Uncontested 2023',
    );
    const sentences = altTextSentences(data, t, FIXTURE_CTX);
    expect(sentences[1]).toBe(HOLDER);
    expect(sentences[2]).toBe('The 2023 race was uncontested.');
    expect(sentences[3]).toBe('Pays $52,900 a year.');
  });

  it('leaves the line out where no votes are on file', () => {
    const data = dataWith({ openSeat: null }, { contested: false });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker ?? null).toBeNull();
    expect(altText(data, t, FIXTURE_CTX)).not.toMatch(/uncontested|unopposed|opponent/iu);
  });

  it('leaves the line out where votes went to names not listed', () => {
    const more = { contested: false, totalVotes: 4_210, winnerVotes: 4_000, candidates: null };
    const data = dataWith({ openSeat: null }, more);
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker ?? null).toBeNull();
    expect(altText(data, t, FIXTURE_CTX)).not.toMatch(/uncontested|unopposed|opponent/iu);
  });

  it('a race whose number of seats is not known was decided, not won', () => {
    const data = dataWith({ seatsKnown: false }, { marginVotes: 61, totalVotes: 4210 });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBe('Margin 61 votes');
    expect(altTextSentences(data, t, FIXTURE_CTX)[2]).toBe(
      'The last election was decided by 61 votes.',
    );
  });

  it('an office that does not say whether its seats are known reads as before', () => {
    const data = dataWith({}, { marginVotes: 61, totalVotes: 4210 });
    const { seatsKnown: _seats, ...older } = data.office;
    const model = buildRunAgainstModel(
      { ...data, office: older as OfficeSummary },
      t,
      FIXTURE_CTX,
      STICKER,
    );
    expect(model.top.sticker).toBe('Won by 61 votes');
  });

  it('won by a close margin', () => {
    const data = dataWith({}, { marginVotes: 61, totalVotes: 4210 });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBe('Won by 61 votes');
    expect(altTextSentences(data, t, FIXTURE_CTX)[2]).toBe(
      'The last election was won by 61 votes.',
    );
    const one = dataWith({}, { marginVotes: 1, totalVotes: 4210 });
    expect(buildRunAgainstModel(one, t, FIXTURE_CTX, STICKER).top.sticker).toBe('Won by 1 vote');
    expect(altTextSentences(one, t, FIXTURE_CTX)[2]).toBe('The last election was won by 1 vote.');
  });

  it('the ratio bound is exclusive', () => {
    const data = dataWith({}, { marginVotes: 50, totalVotes: 1000 });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBeNull();
    expect(altText(data, t, FIXTURE_CTX)).toBe(altText(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX));
  });

  it('a margin with no total is no status', () => {
    const noTotal = dataWith({}, { marginVotes: 61, totalVotes: null });
    const zeroTotal = dataWith({}, { marginVotes: 61, totalVotes: 0 });
    expect(buildRunAgainstModel(noTotal, t, FIXTURE_CTX, STICKER).top.sticker).toBeNull();
    expect(buildRunAgainstModel(zeroTotal, t, FIXTURE_CTX, STICKER).top.sticker).toBeNull();
    expect(altTextSentences(noTotal, t, FIXTURE_CTX)).toHaveLength(5);
    expect(altTextSentences(zeroTotal, t, FIXTURE_CTX)).toHaveLength(5);
  });

  it('not allowed means no sticker but the alt keeps the status', () => {
    const data = dataWith({}, { marginVotes: 61, totalVotes: 4210 });
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, NO_STICKER).top.sticker).toBeNull();
    expect(altTextSentences(data, t, FIXTURE_CTX)).toContain(
      'The last election was won by 61 votes.',
    );
  });

  it('the photo comes from photoHrefFor', () => {
    const href = 'data:image/jpeg;base64,AAAA';
    const photoHrefFor = vi.fn(() => href);
    const withPerson = buildRunAgainstModel(RUN_AGAINST_FIXTURES.known, t, FIXTURE_CTX, {
      stickerAllowed: false,
      photoHrefFor,
    });
    expect(withPerson.top.photoHref).toBe(href);
    expect(photoHrefFor).toHaveBeenCalledWith(FIXTURE_OFFICE.featuredOfficeholder);

    const unseen = vi.fn(() => href);
    const noPerson = buildRunAgainstModel(
      { ...RUN_AGAINST_FIXTURES.known, featuredPerson: null },
      t,
      FIXTURE_CTX,
      { stickerAllowed: false, photoHrefFor: unseen },
    );
    expect(noPerson.top.photoHref).toBeNull();
    expect(unseen).not.toHaveBeenCalled();
  });

  it('the hero never carries a sticker', () => {
    const data = dataWith(
      { featuredHolderSince: '2019-01-07' },
      { ...ALONE, electionDate: '2023-11-07' },
    );
    expect(buildRunAgainstModel(data, t, FIXTURE_CTX, STICKER).top.sticker).toBe(
      'Uncontested 2023',
    );
    expect(buildOfficeHeroModel(data, t, FIXTURE_CTX, STICKER).sticker).toBeNull();
  });

  it('the sentence exports match the alt text', () => {
    const data = RUN_AGAINST_FIXTURES.known;
    const sentences = altTextSentences(data, t, FIXTURE_CTX);
    expect(sentences).toHaveLength(5);
    expect(titleAltSentence(data.office, t)).toBe(sentences[0]);
    expect(payAltSentence(data.office, t, FIXTURE_CTX)).toBe(sentences[2]);
    expect(deadlineAltSentence(data.office, t, FIXTURE_CTX)).toBe(sentences[4]);
  });
});
