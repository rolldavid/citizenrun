import { describe, expect, it } from 'vitest';
import type { LinearModelFile } from '../model-file.ts';
import { NAME_PAIR_NICKNAMES, NAME_PAIRS } from './__fixtures__/name-pairs.fixtures.ts';
import type { NamePairFixture } from './__fixtures__/name-pairs.fixtures.ts';
import { middleConflict, suffixConflict } from './conflicts.ts';
import { decideFilingMatch, matchFeatures, QUEUE_MIN } from './match.ts';
import type { MatchCandidate, MatchDecision, QueueReason } from './match.ts';
import { nameKey } from './name-key.ts';
import { nicknameHit } from './nickname.ts';
import { parseName } from './parse.ts';
import { trigramSimilarity } from './trigram.ts';

// TEST-filing-matcher, unit part: the decision over the name-pair fixture (D-291).

const PAIRS: ReadonlySet<string> = new Set(NAME_PAIR_NICKNAMES);

function sim(a: string | null, b: string | null): number {
  return trigramSimilarity(a ?? '', b ?? '');
}

/** The candidate a fixture row's person is, with similarities of the name keys. */
function candidateOf(fixture: NamePairFixture, personId: string): MatchCandidate {
  const filing = parseName(fixture.filing);
  const person = parseName(fixture.person ?? '');
  const filingLast = nameKey(null, filing.last);
  const personLast = nameKey(null, person.last);
  const filingFirst = nameKey(filing.first, null);
  const personFirst = nameKey(person.first, null);
  return {
    personId,
    sameOffice: fixture.sameOffice,
    sameJurisdiction: true,
    nameSim: sim(nameKey(filing.first, filing.last), nameKey(person.first, person.last)),
    lastSim: sim(filingLast, personLast),
    firstSim: sim(filingFirst, personFirst),
    sameLast: filingLast !== null && filingLast === personLast,
    sameFirstInitial:
      filingFirst !== null &&
      personFirst !== null &&
      filingFirst.charAt(0) === personFirst.charAt(0),
    nicknameHit: nicknameHit(filing.first, person.first, filing.nickname, null, PAIRS),
    suffixConflict: suffixConflict(filing.suffix, person.suffix),
    middleConflict: middleConflict(filing.middle, person.middle),
    aliasHit: false,
    partyMatch: null,
    notSamePerson: fixture.notSamePerson,
  };
}

function candidatesOf(fixture: NamePairFixture): MatchCandidate[] {
  if (fixture.person === null) {
    return [];
  }
  const first = candidateOf(fixture, `person-${String(fixture.id)}-a`);
  return fixture.twoPeople
    ? [first, candidateOf(fixture, `person-${String(fixture.id)}-b`)]
    : [first];
}

function fixtureRow(id: number): NamePairFixture {
  const found = NAME_PAIRS.find((pair) => pair.id === id);
  if (found === undefined) {
    throw new Error('No such fixture row.');
  }
  return found;
}

describe('decideFilingMatch', () => {
  it('the fixture holds 24 rows', () => {
    expect(NAME_PAIRS.map((pair) => pair.id)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
  });

  describe('every fixture pair', () => {
    for (const fixture of NAME_PAIRS) {
      it(`row ${String(fixture.id)}: ${fixture.filing} is ${fixture.expected}`, () => {
        const candidates = candidatesOf(fixture);
        const decision = decideFilingMatch(candidates);
        expect(decision.decision).toBe(fixture.expected);
        if (decision.decision === 'match') {
          expect(decision.personId).toBe(candidates[0]?.personId);
          expect(decision.confidence).toBe(candidates[0]?.nameSim);
        }
        if (decision.decision === 'queue') {
          for (const suggestion of decision.suggested) {
            expect(suggestion.reasons).toEqual(fixture.reasons);
          }
        } else {
          expect(fixture.reasons).toEqual([]);
        }
        // No matcher, however it is left out, is the same decision.
        expect(decideFilingMatch(candidates, undefined)).toEqual(decision);
        expect(decideFilingMatch(candidates, null)).toEqual(decision);
      });
    }
  });

  it('a nickname never auto-matches', () => {
    const row19 = candidateOf(fixtureRow(19), 'p1');
    expect(row19.nicknameHit).toBe(true);
    const otherOffice = { ...row19, nameSim: 0.95, sameOffice: false };
    const decision = decideFilingMatch([otherOffice]);
    expect(decision).toEqual({
      decision: 'queue',
      suggested: [
        {
          personId: 'p1',
          score: 0.95,
          reasons: ['name_similar_in_jurisdiction', 'nickname_same_last'],
        },
      ],
    });
    // The same similarity on the same office is an auto-match: only sameOffice is missing above.
    expect(decideFilingMatch([{ ...otherOffice, sameOffice: true }]).decision).toBe('match');
  });

  it('two auto candidates are ambiguous', () => {
    const decision = decideFilingMatch(candidatesOf(fixtureRow(22)));
    expect(decision).toEqual({
      decision: 'queue',
      suggested: [
        { personId: 'person-22-a', score: 1, reasons: ['ambiguous'] },
        { personId: 'person-22-b', score: 1, reasons: ['ambiguous'] },
      ],
    });
  });

  it('queue suggestions are ordered by nameSim, then personId', () => {
    const base = candidateOf(fixtureRow(13), 'x');
    const decision = decideFilingMatch([
      { ...base, personId: 'b', nameSim: 0.7 },
      { ...base, personId: 'c', nameSim: 0.65 },
      { ...base, personId: 'a', nameSim: 0.7 },
      { ...base, personId: 'd', nameSim: 0.3, sameOffice: false, sameLast: false },
    ]);
    expect(decision.decision).toBe('queue');
    if (decision.decision === 'queue') {
      expect(decision.suggested.map((s) => [s.personId, s.score])).toEqual([
        ['a', 0.7],
        ['b', 0.7],
        ['c', 0.65],
      ]);
    }
  });

  it('a split pair is left out before any rule', () => {
    const exact = candidateOf(fixtureRow(1), 'p1');
    expect(decideFilingMatch([{ ...exact, notSamePerson: true }])).toEqual({ decision: 'new' });
    expect(
      decideFilingMatch([
        { ...exact, notSamePerson: true },
        { ...exact, personId: 'p2' },
      ]),
    ).toEqual({ decision: 'match', personId: 'p2', confidence: 1 });
  });
});

// p = 1 / (1 + e^-(10 * name_sim - 5)).
const TEST_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -5,
  features: [
    { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

// As TEST_MATCHER, and an alias hit adds 3 to the raw score.
const ALIAS_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -5,
  features: [
    { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 3, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

// p is about 2e-9 for every candidate.
const LOW_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -20,
  features: [
    { name: 'name_sim', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

const BASE: MatchCandidate = {
  personId: '00000000-0000-7000-8000-00000000000a',
  sameOffice: true,
  sameJurisdiction: true,
  nameSim: 0.5,
  lastSim: 0.5,
  firstSim: 0.5,
  sameLast: false,
  sameFirstInitial: false,
  nicknameHit: false,
  suffixConflict: false,
  middleConflict: false,
  aliasHit: false,
  partyMatch: null,
  notSamePerson: false,
};

const SIMILAR: QueueReason = 'name_similar_in_jurisdiction';
const TOLERANCE = 1e-12;

function expectClose(actual: number | undefined, expected: number): void {
  expect(Math.abs((actual ?? NaN) - expected)).toBeLessThanOrEqual(TOLERANCE);
}

/** What a decision says, without its numbers. */
function outcomeOf(decision: MatchDecision): unknown {
  switch (decision.decision) {
    case 'match':
      return { decision: 'match', personId: decision.personId };
    case 'queue':
      return {
        decision: 'queue',
        suggested: decision.suggested.map((s) => ({ personId: s.personId, reasons: s.reasons })),
      };
    case 'new':
      return { decision: 'new' };
  }
}

/** The number behind each person a decision names: a match's confidence, a suggestion's score. */
function scoresOf(decision: MatchDecision): { personId: string; score: number }[] {
  switch (decision.decision) {
    case 'match':
      return [{ personId: decision.personId, score: decision.confidence }];
    case 'queue':
      return decision.suggested.map((s) => ({ personId: s.personId, score: s.score }));
    case 'new':
      return [];
  }
}

/** The one-candidate queue decision with these reasons and this score. */
function expectQueued(decision: MatchDecision, reasons: QueueReason[], score: number): void {
  expect(outcomeOf(decision)).toEqual({
    decision: 'queue',
    suggested: [{ personId: BASE.personId, reasons }],
  });
  expectClose(scoresOf(decision)[0]?.score, score);
}

function expectMatched(decision: MatchDecision, confidence: number): void {
  expect(outcomeOf(decision)).toEqual({ decision: 'match', personId: BASE.personId });
  expectClose(scoresOf(decision)[0]?.score, confidence);
}

describe('decideFilingMatch with a matcher', () => {
  it('with a matcher the fixture pairs decide by p', () => {
    const changed = new Map<number, QueueReason[]>([
      [12, [SIMILAR]],
      [13, [SIMILAR, 'same_office_last_similar']],
      [14, [SIMILAR, 'same_office_last_similar']],
      [15, [SIMILAR]],
    ]);
    for (const fixture of NAME_PAIRS) {
      const label = `row ${String(fixture.id)}`;
      const candidates = candidatesOf(fixture);
      const decision = decideFilingMatch(candidates, TEST_MATCHER);
      const reasons = changed.get(fixture.id);
      expect(outcomeOf(decision), label).toEqual(
        reasons === undefined
          ? outcomeOf(decideFilingMatch(candidates))
          : { decision: 'queue', suggested: [{ personId: candidates[0]?.personId, reasons }] },
      );
      for (const { personId, score } of scoresOf(decision)) {
        const candidate = candidates.find((c) => c.personId === personId);
        const r = Math.round((candidate?.nameSim ?? NaN) * 10_000) / 10_000;
        expectClose(score, 1 / (1 + Math.exp(-(10 * r - 5))));
      }
    }
  });

  it('either side of 0.92', () => {
    const above = { ...BASE, nameSim: 0.75 };
    expectMatched(decideFilingMatch([above], TEST_MATCHER), 0.9241418199787566);
    expectQueued(decideFilingMatch([above]), [SIMILAR], 0.75);
    expectQueued(
      decideFilingMatch([{ ...BASE, nameSim: 0.74 }], TEST_MATCHER),
      [SIMILAR],
      0.9168273035060777,
    );
  });

  it('either side of 0.60', () => {
    const above = { ...BASE, nameSim: 0.55 };
    expectQueued(decideFilingMatch([above], TEST_MATCHER), [SIMILAR], 0.6224593312018546);
    expect(decideFilingMatch([above])).toEqual({ decision: 'new' });
    expect(decideFilingMatch([{ ...BASE, nameSim: 0.54 }], TEST_MATCHER)).toEqual({
      decision: 'new',
    });
  });

  it('auto needs the same office', () => {
    expectQueued(
      decideFilingMatch([{ ...BASE, nameSim: 0.95, sameOffice: false }], TEST_MATCHER),
      [SIMILAR],
      0.9890130573694068,
    );
  });

  it('a conflict blocks auto', () => {
    for (const conflict of [{ suffixConflict: true }, { middleConflict: true }]) {
      expectQueued(
        decideFilingMatch([{ ...BASE, nameSim: 1, ...conflict }], TEST_MATCHER),
        [SIMILAR, 'conflict_on_exact_match'],
        0.9933071490757153,
      );
    }
  });

  it('the conflict rule keeps the name similarity', () => {
    const conflicted = { ...BASE, nameSim: 0.95, middleConflict: true };
    expectQueued(
      decideFilingMatch([conflicted], LOW_MATCHER),
      ['conflict_on_exact_match'],
      2.0611536181902037e-9,
    );
    expect(decideFilingMatch([{ ...conflicted, middleConflict: false }], LOW_MATCHER)).toEqual({
      decision: 'new',
    });
  });

  it('a nickname hit never auto-matches with a matcher', () => {
    const nickname = { ...BASE, nicknameHit: true, sameLast: true };
    expectQueued(
      decideFilingMatch([{ ...nickname, nameSim: 0.95 }], TEST_MATCHER),
      [SIMILAR, 'nickname_same_last'],
      0.9890130573694068,
    );
    expectQueued(
      decideFilingMatch([{ ...nickname, nameSim: 0.6, aliasHit: true }], ALIAS_MATCHER),
      [SIMILAR, 'nickname_same_last'],
      0.9820137900379085,
    );
  });

  it('an exact name in the same place is queued however low its p', () => {
    const elsewhere = { ...BASE, nameSim: 1, sameOffice: false };
    const decision = decideFilingMatch([elsewhere], LOW_MATCHER);
    expect(outcomeOf(decision)).toMatchObject({ decision: 'queue' });
    expect(scoresOf(decision)[0]?.score).toBeLessThan(QUEUE_MIN);
    // Any other name still goes by p alone.
    expect(decideFilingMatch([{ ...elsewhere, nameSim: 0.99 }], LOW_MATCHER)).toEqual({
      decision: 'new',
    });
    // A person ruled out by hand stays out.
    expect(decideFilingMatch([{ ...elsewhere, notSamePerson: true }], LOW_MATCHER)).toEqual({
      decision: 'new',
    });
  });

  it('an alias hit can carry a pair past 0.92', () => {
    const alias = { ...BASE, nameSim: 0.7, aliasHit: true };
    expectMatched(decideFilingMatch([alias], ALIAS_MATCHER), 0.9933071490757153);
    expectQueued(decideFilingMatch([alias]), [SIMILAR], 0.7);
  });

  it('a split pair never matches', () => {
    const split = { ...BASE, nameSim: 1, notSamePerson: true };
    expect(decideFilingMatch([split], TEST_MATCHER)).toEqual({ decision: 'new' });
    const other = { ...BASE, personId: '00000000-0000-7000-8000-00000000000b', nameSim: 0.3 };
    expect(decideFilingMatch([split, other], TEST_MATCHER)).toEqual({ decision: 'new' });
  });

  it('two auto candidates are ambiguous', () => {
    const a = { ...BASE, nameSim: 1 };
    const b = { ...a, personId: '00000000-0000-7000-8000-00000000000b' };
    const decision = decideFilingMatch([b, a], TEST_MATCHER);
    expect(outcomeOf(decision)).toEqual({
      decision: 'queue',
      suggested: [
        { personId: a.personId, reasons: ['ambiguous'] },
        { personId: b.personId, reasons: ['ambiguous'] },
      ],
    });
    for (const { score } of scoresOf(decision)) {
      expectClose(score, 0.9933071490757153);
    }
  });

  it('suggestions are ordered by p', () => {
    const other = { ...BASE, sameOffice: false };
    const decision = decideFilingMatch(
      [
        { ...other, personId: 'x', nameSim: 0.62 },
        { ...other, personId: 'y', nameSim: 0.9 },
        { ...other, personId: 'z', nameSim: 0.65, aliasHit: true },
      ],
      ALIAS_MATCHER,
    );
    expect(decision.decision).toBe('queue');
    const scores = scoresOf(decision);
    expect(scores.map((s) => s.personId)).toEqual(['z', 'y', 'x']);
    expectClose(scores[0]?.score, 0.9890130573694068);
    expectClose(scores[1]?.score, 0.9820137900379085);
    expectClose(scores[2]?.score, 0.7685247834990175);
  });
});

describe('matchFeatures', () => {
  const KEYS = [
    'name_sim',
    'same_office',
    'same_place',
    'alias_hit',
    'party_match',
    'last_sim',
    'first_sim',
    'nickname_hit',
    'suffix_conflict',
  ];

  it('row 1 gives the nine keys in order', () => {
    const features = matchFeatures(candidateOf(fixtureRow(1), 'p1'));
    expect(Object.keys(features)).toEqual(KEYS);
    expect(features).toEqual({
      name_sim: 1,
      same_office: true,
      same_place: true,
      alias_hit: false,
      party_match: null,
      last_sim: 1,
      first_sim: 1,
      nickname_hit: false,
      suffix_conflict: false,
    });
  });

  it('row 12 rounds the similarities to 4 decimals', () => {
    const candidate = candidateOf(fixtureRow(12), 'p1');
    const features = matchFeatures({ ...candidate, partyMatch: false, aliasHit: true });
    expect(Object.keys(features)).toEqual(KEYS);
    expect(features).toEqual({
      name_sim: 0.5714,
      same_office: true,
      same_place: true,
      alias_hit: true,
      party_match: false,
      last_sim: 0.3333,
      first_sim: 1,
      nickname_hit: false,
      suffix_conflict: false,
    });
  });
});
