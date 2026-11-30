import { describe, expect, it } from 'vitest';
import { countClaim, type CountedVote } from './claim-rule.ts';
import {
  compositionLines,
  familyLines,
  rowEffect,
  rowPlainWords,
  sideRule,
  type FamilyLinesInput,
} from './lines.ts';
import type { ClaimKind, YesMeans } from './vocab.ts';

type VoteSpec = {
  yesMeans: YesMeans;
  vote: 'yes' | 'no';
  fastTrack?: boolean;
  bodyPassed?: boolean;
};

function votes(specs: readonly VoteSpec[]): CountedVote[] {
  return specs.map((spec, index) => ({
    rollCallKey: `senate:119:${index % 2 === 0 ? '1' : '2'}:${String(index + 1)}`,
    measureKey: `congress:119:hr:${String(index + 1)}`,
    date: index % 2 === 0 ? '2025-03-04' : '2026-05-06',
    vote: spec.vote,
    yesMeans: spec.yesMeans,
    fastTrack: spec.fastTrack ?? false,
    bodyPassed: spec.bodyPassed ?? false,
  }));
}

function repeat(count: number, spec: VoteSpec): VoteSpec[] {
  return Array.from({ length: count }, () => spec);
}

const ISRAEL = {
  effect: 'provide weapons or military aid to Israel',
  reverse: 'block or cut weapons or military aid to Israel',
  outcome: 'weapons or military aid to Israel',
};
/** Fixture phrases, except the effect phrase. */
const IRAN = {
  effect: 'direct the President to remove US forces from hostilities with Iran',
  reverse: 'fixture reverse phrase',
  outcome: 'fixture outcome',
};
/** Fixture phrases, except the reverse phrase. */
const CLIMATE = {
  effect: 'fixture effect phrase',
  reverse: 'remove a limit on greenhouse-gas emissions',
  outcome: 'fixture outcome',
};
const PLAIN = { effect: 'fixture effect', reverse: 'fixture reverse', outcome: 'fixture outcome' };

function input(
  specs: readonly VoteSpec[],
  phrases: FamilyLinesInput['phrases'],
  bodyName: string,
  extra: Partial<Pick<FamilyLinesInput, 'notVoting' | 'relatedRows'>> & { kind?: ClaimKind } = {},
): FamilyLinesInput {
  const kind = extra.kind ?? 'votes';
  return {
    kind,
    counts: countClaim(votes(specs), kind),
    notVoting: extra.notVoting ?? 0,
    relatedRows: extra.relatedRows ?? 0,
    phrases,
    bodyName,
    priorOffice: null,
  };
}

const YEARS = { firstYear: 2025, lastYear: 2026 };

describe('familyLines: the six members', () => {
  it('the senator who forced the arms-sale votes', () => {
    const lines = familyLines(
      input(repeat(9, { yesMeans: 'reverses', vote: 'yes', fastTrack: true }), ISRAEL, 'Senate'),
    );
    expect(lines).toEqual([
      {
        template: 'record.all_for',
        values: { count: 9, phrase: ISRAEL.reverse, ...YEARS, body: 'Senate' },
      },
      { template: 'record.fast_track_note', values: { count: 9 } },
      { template: 'record.body_line', values: { body: 'Senate', j: 0, count: 9 } },
      { template: 'record.side_line', values: { k: 0, count: 9, outcome: ISRAEL.outcome } },
      { template: 'record.category_against', values: { outcome: ISRAEL.outcome } },
    ]);
  });

  it('the senator who voted no on all nine', () => {
    const lines = familyLines(
      input(repeat(9, { yesMeans: 'reverses', vote: 'no', fastTrack: true }), ISRAEL, 'Senate'),
    );
    expect(lines).toEqual([
      {
        template: 'record.all_against',
        values: { count: 9, phrase: ISRAEL.reverse, ...YEARS, body: 'Senate' },
      },
      { template: 'record.fast_track_note', values: { count: 9 } },
      { template: 'record.body_line', values: { body: 'Senate', j: 0, count: 9 } },
      { template: 'record.side_line', values: { k: 9, count: 9, outcome: ISRAEL.outcome } },
      { template: 'record.category_for', values: { outcome: ISRAEL.outcome } },
    ]);
  });

  it('the member who voted yes on every Iran resolution', () => {
    const lines = familyLines(
      input(repeat(6, { yesMeans: 'advances', vote: 'yes' }), IRAN, 'House'),
    );
    expect(lines).toEqual([
      {
        template: 'record.all_for',
        values: { count: 6, phrase: IRAN.effect, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 0, count: 6 } },
      { template: 'record.side_line', values: { k: 6, count: 6, outcome: IRAN.outcome } },
      { template: 'record.category_for', values: { outcome: IRAN.outcome } },
    ]);
  });

  it('the member with 4 of 6', () => {
    const lines = familyLines(
      input(
        [
          ...repeat(4, { yesMeans: 'advances', vote: 'yes' }),
          ...repeat(2, { yesMeans: 'advances', vote: 'no' }),
        ],
        IRAN,
        'House',
      ),
    );
    expect(lines).toEqual([
      {
        template: 'record.direction_line',
        values: { x: 4, count: 6, phrase: IRAN.effect, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 0, count: 6 } },
    ]);
  });

  it('the member with four disapprovals', () => {
    const lines = familyLines(
      input(repeat(4, { yesMeans: 'reverses', vote: 'yes' }), CLIMATE, 'House'),
    );
    expect(lines).toEqual([
      {
        template: 'record.all_for',
        values: { count: 4, phrase: CLIMATE.reverse, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 0, count: 4 } },
      { template: 'record.too_few', values: {} },
    ]);
  });

  it('the party leader', () => {
    const lines = familyLines(
      input(
        [
          { yesMeans: 'advances', vote: 'yes', bodyPassed: true },
          { yesMeans: 'advances', vote: 'no', bodyPassed: true },
          { yesMeans: 'advances', vote: 'no' },
        ],
        ISRAEL,
        'House',
      ),
    );
    expect(lines).toEqual([
      {
        template: 'record.direction_line',
        values: { x: 1, count: 3, phrase: ISRAEL.effect, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 2, count: 3 } },
      { template: 'record.too_few', values: {} },
    ]);
  });
});

const templates = (i: FamilyLinesInput): string[] => familyLines(i).map((line) => line.template);

describe('familyLines: the other cases', () => {
  it('M 0 with 3 related rows', () => {
    expect(familyLines(input([], PLAIN, 'House', { relatedRows: 3 }))).toEqual([
      { template: 'record.listed_only', values: { count: 3 } },
    ]);
  });

  it('M 0 with no related row', () => {
    expect(familyLines(input([], PLAIN, 'House', { notVoting: 2 }))).toEqual([]);
  });

  it('M 2 with one absence', () => {
    expect(
      familyLines(
        input(repeat(2, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', { notVoting: 1 }),
      ),
    ).toEqual([
      { template: 'record.one_or_two', values: { count: 2 } },
      { template: 'record.absences', values: { count: 1 } },
    ]);
  });

  it('a repeal-only family below 5', () => {
    expect(
      templates(
        input(
          [
            ...repeat(2, { yesMeans: 'reverses', vote: 'yes' }),
            { yesMeans: 'reverses', vote: 'no' },
          ],
          PLAIN,
          'House',
        ),
      ),
    ).toEqual(['record.direction_line', 'record.body_line', 'record.too_few']);
  });

  it('both directions present below 5', () => {
    const family = input(
      [
        ...repeat(2, { yesMeans: 'advances', vote: 'yes' }),
        { yesMeans: 'reverses', vote: 'no' },
        { yesMeans: 'reverses', vote: 'yes' },
      ],
      PLAIN,
      'House',
    );
    expect(familyLines(family)).toEqual([
      {
        template: 'record.all_for',
        values: { count: 2, phrase: PLAIN.effect, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 0, count: 2 } },
      {
        template: 'record.direction_line',
        values: { x: 1, count: 2, phrase: PLAIN.reverse, ...YEARS, body: 'House' },
      },
      { template: 'record.body_line', values: { body: 'House', j: 0, count: 2 } },
      { template: 'record.side_line', values: { k: 3, count: 4, outcome: PLAIN.outcome } },
      { template: 'record.too_few', values: {} },
    ]);
  });

  it('M 7 with 5 on the side', () => {
    expect(
      templates(
        input(
          [
            ...repeat(5, { yesMeans: 'advances', vote: 'yes' }),
            ...repeat(2, { yesMeans: 'advances', vote: 'no' }),
          ],
          PLAIN,
          'House',
          { notVoting: 2 },
        ),
      ),
    ).toEqual(['record.direction_line', 'record.body_line', 'record.absences']);
  });

  it('sponsorship', () => {
    expect(
      familyLines(
        input(
          [
            ...repeat(3, { yesMeans: 'advances', vote: 'yes' }),
            { yesMeans: 'reverses', vote: 'yes' },
          ],
          PLAIN,
          'House',
          { kind: 'sponsorship', notVoting: 2, relatedRows: 4 },
        ),
      ),
    ).toEqual([
      { template: 'record.sponsored', values: { count: 3, phrase: PLAIN.effect } },
      { template: 'record.sponsored', values: { count: 1, phrase: PLAIN.reverse } },
    ]);
    expect(
      familyLines(
        input(repeat(2, { yesMeans: 'reverses', vote: 'yes' }), PLAIN, 'House', {
          kind: 'sponsorship',
        }),
      ),
    ).toEqual([{ template: 'record.sponsored', values: { count: 2, phrase: PLAIN.reverse } }]);
  });

  it('prior_office_votes throws', () => {
    const family = input(repeat(3, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', {
      kind: 'prior_office_votes',
    });
    expect(() => familyLines(family)).toThrow(new RangeError('prior_office_votes'));
  });
});

describe('sideRule', () => {
  const families: FamilyLinesInput[] = [
    input(repeat(9, { yesMeans: 'reverses', vote: 'yes', fastTrack: true }), ISRAEL, 'Senate'),
    input(repeat(4, { yesMeans: 'reverses', vote: 'yes' }), CLIMATE, 'House'),
    input(
      [...repeat(2, { yesMeans: 'advances', vote: 'yes' }), { yesMeans: 'reverses', vote: 'no' }],
      PLAIN,
      'House',
    ),
    input([], PLAIN, 'House', { relatedRows: 2 }),
  ];

  it.each(families.map((family, index) => [index, family] as const))(
    'family %i: present exactly when the side line is',
    (_index, family) => {
      const hasSideLine = templates(family).includes('record.side_line');
      const rule = sideRule(family);
      expect(rule !== null).toBe(hasSideLine);
    },
  );

  it('carries the effect and reverse phrases', () => {
    expect(sideRule(families[0] ?? input([], PLAIN, 'House'))).toEqual({
      template: 'record.side_rule',
      values: { effect: ISRAEL.effect, reverse: ISRAEL.reverse },
    });
  });
});

describe('compositionLines', () => {
  const base = {
    counted: 0,
    rBackedDOpposed: 0,
    dBackedROpposed: 0,
    both: 0,
    proceduralOnly: 0,
    sinceYear: 2023,
    bodyName: 'House',
  };

  it('is empty with nothing counted and nothing procedural', () => {
    expect(compositionLines(base)).toEqual([]);
  });

  it('gives the composition and the procedural count', () => {
    expect(
      compositionLines({
        ...base,
        counted: 12,
        rBackedDOpposed: 5,
        dBackedROpposed: 4,
        both: 3,
        proceduralOnly: 2,
      }),
    ).toEqual([
      {
        template: 'record.composition',
        values: { count: 12, body: 'House', sinceYear: 2023, a: 5, b: 4, c: 3 },
      },
      { template: 'record.composition_procedural', values: { count: 2 } },
    ]);
    expect(compositionLines({ ...base, proceduralOnly: 1 })).toEqual([
      { template: 'record.composition_procedural', values: { count: 1 } },
    ]);
  });
});

describe('rowPlainWords and rowEffect', () => {
  it('gives the plain words of a row', () => {
    expect(rowPlainWords('killing', 'stopped_measure')).toEqual({
      template: 'record.yes_stopped_measure',
      values: {},
    });
    expect(rowPlainWords('procedure', 'none')).toEqual({
      template: 'record.procedural_vote',
      values: {},
    });
    expect(rowPlainWords('special_rule', 'none')).toEqual({
      template: 'record.procedural_vote',
      values: {},
    });
    expect(rowPlainWords('passage', 'for_measure')).toBeNull();
  });

  it('gives the effect phrase for the direction', () => {
    expect(rowEffect('reverses', ISRAEL)).toEqual({
      template: 'record.effect',
      values: { phrase: ISRAEL.reverse },
    });
    expect(rowEffect('advances', ISRAEL)).toEqual({
      template: 'record.effect',
      values: { phrase: ISRAEL.effect },
    });
  });
});
