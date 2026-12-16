import { describe, expect, it } from 'vitest';
import { NAME_PAIR_NICKNAMES, NAME_PAIRS } from './__fixtures__/name-pairs.fixtures.ts';
import type { NamePairFixture } from './__fixtures__/name-pairs.fixtures.ts';
import { middleConflict, suffixConflict } from './conflicts.ts';
import { decideFilingMatch, matchFeatures } from './match.ts';
import type { MatchCandidate } from './match.ts';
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
