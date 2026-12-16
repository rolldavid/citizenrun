import { describe, expect, it } from 'vitest';
import { createI18n } from '../i18n/index.ts';
import type { RenderedLine } from '../schemas/record.ts';
import { appendixMember } from './__fixtures__/appendix.ts';
import { countClaim, type CountedVote } from './claim-rule.ts';
import {
  compositionLines,
  familyLines,
  rowEffect,
  rowPlainWords,
  sideRule,
  type FamilyLinesInput,
} from './lines.ts';
import { renderLine } from './render-line.ts';
import { line, TEMPLATE_VALUES } from './templates.ts';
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

/** An earlier office as the service builds it from the membership. */
const PRIOR = { officeTitle: 'State senator', fromYear: 2019, toYear: 2024 };

/** A `prior_office_votes` family of the votes, in the earlier body. */
function prior(
  specs: readonly VoteSpec[],
  extra: Partial<Pick<FamilyLinesInput, 'notVoting' | 'relatedRows'>> = {},
): FamilyLinesInput {
  return {
    ...input(specs, PLAIN, 'Fixture Senate', { ...extra, kind: 'prior_office_votes' }),
    priorOffice: PRIOR,
  };
}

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

  it('a prior office family reads "As a state senator"', () => {
    const family = prior([
      ...repeat(6, { yesMeans: 'advances', vote: 'yes', bodyPassed: true }),
      { yesMeans: 'advances', vote: 'no', bodyPassed: true },
    ]);
    expect(familyLines(family)).toEqual([
      {
        template: 'record.prior_office',
        values: {
          office: 'State senator',
          fromYear: 2019,
          toYear: 2024,
          x: 6,
          count: 7,
          phrase: PLAIN.effect,
        },
      },
      { template: 'record.body_line', values: { body: 'Fixture Senate', j: 7, count: 7 } },
    ]);
    expect(sideRule(family)).toBeNull();
  });

  it('a prior office family with both directions has the side line', () => {
    const family = prior([
      ...repeat(3, { yesMeans: 'advances', vote: 'yes' }),
      { yesMeans: 'reverses', vote: 'no', fastTrack: true },
    ]);
    expect(familyLines(family)).toEqual([
      {
        template: 'record.prior_office',
        values: {
          office: 'State senator',
          fromYear: 2019,
          toYear: 2024,
          x: 3,
          count: 3,
          phrase: PLAIN.effect,
        },
      },
      { template: 'record.body_line', values: { body: 'Fixture Senate', j: 0, count: 3 } },
      {
        template: 'record.prior_office',
        values: {
          office: 'State senator',
          fromYear: 2019,
          toYear: 2024,
          x: 0,
          count: 1,
          phrase: PLAIN.reverse,
        },
      },
      { template: 'record.fast_track_note', values: { count: 1 } },
      { template: 'record.body_line', values: { body: 'Fixture Senate', j: 0, count: 1 } },
      { template: 'record.side_line', values: { k: 4, count: 4, outcome: PLAIN.outcome } },
      { template: 'record.too_few', values: {} },
    ]);
    expect(sideRule(family)?.template).toBe('record.side_rule');
  });

  it('a prior office family of two votes reads one_or_two', () => {
    expect(
      familyLines(prior(repeat(2, { yesMeans: 'advances', vote: 'yes' }), { notVoting: 1 })),
    ).toEqual([
      { template: 'record.one_or_two', values: { count: 2 } },
      { template: 'record.absences', values: { count: 1 } },
    ]);
    expect(familyLines(prior([], { relatedRows: 2 }))).toEqual([
      { template: 'record.listed_only', values: { count: 2 } },
    ]);
  });

  it('a prior office family with a category shows it', () => {
    const family = prior(repeat(6, { yesMeans: 'advances', vote: 'yes' }));
    expect(family.counts.category).toBe('mostly_for');
    expect(templates(family)).toEqual([
      'record.prior_office',
      'record.body_line',
      'record.side_line',
      'record.category_for',
    ]);
  });

  it('a prior office family without its office throws', () => {
    const family = input(repeat(3, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', {
      kind: 'prior_office_votes',
    });
    expect(() => familyLines(family)).toThrow(RangeError);
    expect(() => sideRule(family)).toThrow(RangeError);
  });

  it('a votes family is unchanged', () => {
    // The office given to a votes family is never read: only an earlier office's family uses it.
    const votesFamily = {
      ...input(repeat(3, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House'),
      priorOffice: PRIOR,
    };
    expect(templates(votesFamily)).toEqual([
      'record.all_for',
      'record.body_line',
      'record.too_few',
    ]);
    for (let n = 1; n <= 6; n += 1) {
      const member = appendixMember(n);
      expect(
        familyLines({
          kind: 'votes',
          counts: countClaim(member.evidence, 'votes'),
          notVoting: member.notVoting,
          relatedRows: member.relatedRows,
          phrases: member.phrases,
          bodyName: member.bodyName,
          priorOffice: PRIOR,
        }),
      ).toEqual(
        familyLines({
          kind: 'votes',
          counts: countClaim(member.evidence, 'votes'),
          notVoting: member.notVoting,
          relatedRows: member.relatedRows,
          phrases: member.phrases,
          bodyName: member.bodyName,
          priorOffice: null,
        }),
      );
    }
  });

  it('a prior office line renders through the catalog', () => {
    const family = prior([
      ...repeat(6, { yesMeans: 'advances', vote: 'yes' }),
      { yesMeans: 'advances', vote: 'no' },
    ]);
    const [first] = familyLines({
      ...family,
      priorOffice: { ...PRIOR, officeTitle: 'state senator' },
    });
    expect(english(first === undefined ? [] : [first])).toEqual([
      'As a state senator (2019 to 2024): voted for 6 of 7 contested measures that would fixture effect.',
    ]);
  });

  it('every line carries exactly its template values', () => {
    const families = [
      input(repeat(9, { yesMeans: 'reverses', vote: 'yes', fastTrack: true }), ISRAEL, 'Senate'),
      input(
        [...repeat(2, { yesMeans: 'advances', vote: 'yes' }), { yesMeans: 'reverses', vote: 'no' }],
        PLAIN,
        'House',
        { notVoting: 1 },
      ),
      input(repeat(2, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', { notVoting: 1 }),
      input([], PLAIN, 'House', { relatedRows: 2 }),
      input(repeat(2, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', {
        kind: 'sponsorship',
      }),
    ];
    for (const family of families) {
      for (const line of familyLines(family)) {
        expect(Object.keys(line.values).sort(), line.template).toEqual(
          [...TEMPLATE_VALUES[line.template]].sort(),
        );
      }
    }
  });
});

const { t } = createI18n();

/** Each line as English text from the real catalog; a line with no key fails the test. */
function english(lines: readonly RenderedLine[]): string[] {
  return lines.map((line) => {
    const text = renderLine(line, t);
    if (text === null) {
      throw new Error(`no catalog key for ${line.template}`);
    }
    return text;
  });
}

function memberLines(n: number): string[] {
  const member = appendixMember(n);
  return english(
    familyLines({
      kind: 'votes',
      counts: countClaim(member.evidence, 'votes'),
      notVoting: member.notVoting,
      relatedRows: member.relatedRows,
      phrases: member.phrases,
      bodyName: member.bodyName,
      priorOffice: null,
    }),
  );
}

describe('the six members read as the appendix', () => {
  const FAST_TRACK_9 =
    '9 of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.';

  it('Fixture Member 1', () => {
    expect(memberLines(1)).toEqual([
      'Voted for all 9 contested measures that would block or cut weapons or military aid to Israel. (2024 to 2025, Senate)',
      FAST_TRACK_9,
      'The Senate passed 0 of these 9.',
      'Taken together: 0 of 9 votes on the side of weapons or military aid to Israel.',
      'Votes: mostly against weapons or military aid to Israel.',
    ]);
  });

  it('Fixture Member 2', () => {
    expect(memberLines(2)).toEqual([
      'Voted against all 9 contested measures that would block or cut weapons or military aid to Israel. (2024 to 2025, Senate)',
      FAST_TRACK_9,
      'The Senate passed 0 of these 9.',
      'Taken together: 9 of 9 votes on the side of weapons or military aid to Israel.',
      'Votes: mostly for weapons or military aid to Israel.',
    ]);
  });

  it('Fixture Member 3', () => {
    expect(memberLines(3)).toEqual([
      'Voted for all 6 contested measures that would direct the President to remove US forces from hostilities with Iran. (2026 to 2026, House)',
      'The House passed 0 of these 6.',
      'Taken together: 6 of 6 votes on the side of fixture outcome foreign-wars.remove-forces-iran.',
      'Votes: mostly for fixture outcome foreign-wars.remove-forces-iran.',
    ]);
  });

  it('Fixture Member 4', () => {
    expect(memberLines(4)).toEqual([
      'Voted for 4 of 6 contested measures that would direct the President to remove US forces from hostilities with Iran. (2026 to 2026, House)',
      'The House passed 0 of these 6.',
    ]);
  });

  it('Fixture Member 5', () => {
    expect(memberLines(5)).toEqual([
      'Voted for all 4 contested measures that would remove a limit on greenhouse-gas emissions. (2025 to 2025, House)',
      'The House passed 4 of these 4.',
      'Too few counted votes for a category.',
    ]);
  });

  it('Fixture Member 6', () => {
    expect(memberLines(6)).toEqual([
      'Voted for 1 of 3 contested measures that would provide weapons or military aid to Israel. (2024 to 2024, House)',
      'The House passed 2 of these 3.',
      'Too few counted votes for a category.',
    ]);
    expect(appendixMember(6).largerBills).toBe(1);
    expect(english([line('record.larger_bills', { count: 1 })])).toEqual([
      '1 larger or mixed bill touches this topic. It is listed, not counted.',
    ]);
  });

  it.each([
    [
      1,
      'Voted for all 9 contested measures that would block or cut weapons or military aid to Israel.',
    ],
    [
      3,
      'Voted for all 6 contested measures that would direct the President to remove US forces from hostilities with Iran.',
    ],
    [4, 'Voted for 4 of 6'],
    [
      5,
      'Voted for all 4 contested measures that would remove a limit on greenhouse-gas emissions.',
    ],
    [
      6,
      'Voted for 1 of 3 contested measures that would provide weapons or military aid to Israel.',
    ],
  ])("Fixture Member %i's first line starts with the appendix's sentence", (n, sentence) => {
    const first = memberLines(n)[0] ?? '';
    const prefix = first.slice(0, first.indexOf('.') + 1);
    expect(prefix.startsWith(sentence)).toBe(true);
  });
});

describe("the other cases read as the catalog's English", () => {
  it('M 0 with 3 related rows', () => {
    expect(english(familyLines(input([], PLAIN, 'House', { relatedRows: 3 })))).toEqual([
      'No votes counted under our rules. 3 related votes are listed below.',
    ]);
  });

  it('M 2 with one absence', () => {
    expect(
      english(
        familyLines(
          input(repeat(2, { yesMeans: 'advances', vote: 'yes' }), PLAIN, 'House', {
            notVoting: 1,
          }),
        ),
      ),
    ).toEqual(['Counted votes: 2. They are listed below.', 'Did not vote on 1 more.']);
  });

  it('a repeal-only family below 5', () => {
    const lines = english(
      familyLines(input(repeat(3, { yesMeans: 'reverses', vote: 'no' }), PLAIN, 'House')),
    );
    expect(lines).toEqual([
      'Voted against all 3 contested measures that would fixture reverse. (2025 to 2026, House)',
      'The House passed 0 of these 3.',
      'Too few counted votes for a category.',
    ]);
  });

  it('both directions below 5', () => {
    const lines = english(
      familyLines(
        input(
          [
            { yesMeans: 'advances', vote: 'yes' },
            ...repeat(2, { yesMeans: 'reverses', vote: 'no' }),
          ],
          PLAIN,
          'House',
        ),
      ),
    );
    expect(lines).toEqual([
      'Voted for 1 of 1 contested measure that would fixture effect. (2025 to 2026, House)',
      'The House passed 0 of these 1.',
      'Voted against all 2 contested measures that would fixture reverse. (2025 to 2026, House)',
      'The House passed 0 of these 2.',
      'Taken together: 3 of 3 votes on the side of fixture outcome.',
      'Too few counted votes for a category.',
    ]);
  });

  it('M 7 with 5 on the side', () => {
    const lines = english(
      familyLines(
        input(
          [
            ...repeat(5, { yesMeans: 'advances', vote: 'yes' }),
            ...repeat(2, { yesMeans: 'advances', vote: 'no' }),
          ],
          PLAIN,
          'House',
        ),
      ),
    );
    expect(lines).toEqual([
      'Voted for 5 of 7 contested measures that would fixture effect. (2025 to 2026, House)',
      'The House passed 0 of these 7.',
    ]);
  });

  it('a sponsorship family', () => {
    expect(
      english(
        familyLines(
          input([{ yesMeans: 'advances', vote: 'yes' }], PLAIN, 'House', { kind: 'sponsorship' }),
        ),
      ),
    ).toEqual(['Sponsored 1 measure that would fixture effect.']);
  });

  it('the side rule, the row lines and the composition lines', () => {
    const family = input(
      repeat(9, { yesMeans: 'reverses', vote: 'yes', fastTrack: true }),
      ISRAEL,
      'Senate',
    );
    expect(english([sideRule(family) ?? line('record.too_few', {})])).toEqual([
      'A vote is on this side when it is for a measure that would provide weapons or military aid to Israel or against a measure that would block or cut weapons or military aid to Israel.',
    ]);
    expect(
      english([
        rowPlainWords('killing', 'stopped_measure') ?? line('record.too_few', {}),
        rowPlainWords('procedure', 'none') ?? line('record.too_few', {}),
        rowEffect('advances', ISRAEL),
      ]),
    ).toEqual([
      'A yes vote stopped this measure.',
      'A vote on procedure, not on the measure itself.',
      'A measure that would provide weapons or military aid to Israel.',
    ]);
    expect(
      english(
        compositionLines({
          counted: 0,
          rBackedDOpposed: 0,
          dBackedROpposed: 0,
          both: 0,
          proceduralOnly: 2,
          sinceYear: 2023,
          bodyName: 'House',
        }),
      ),
    ).toEqual(['2 measures decided only on procedural votes are listed, not counted.']);
    expect(
      english(
        compositionLines({
          counted: 12,
          rBackedDOpposed: 5,
          dBackedROpposed: 4,
          both: 3,
          proceduralOnly: 0,
          sinceYear: 2023,
          bodyName: 'House',
        }),
      ),
    ).toEqual([
      'Of the 12 measures counted in the House since 2023, 5 were backed by most Republicans and opposed by most Democrats, 4 the reverse, and 3 had majorities of both.',
    ]);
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
