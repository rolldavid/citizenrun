import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { limitLine } from '../funding/limit.ts';
import type { LimitLine } from '../funding/limit.ts';
import { medianLine } from '../funding/median.ts';
import type { MedianLine } from '../funding/median.ts';
import { ROLL_CALL_READ_FROM, VOTE_BASIS } from '../bundle/records-schemas.ts';
import { FORBIDDEN_RECORD_KEYS } from '../record/forbidden-keys.ts';
import { line } from '../record/templates.ts';
import type { RenderedLine } from '../record/templates.ts';
import {
  CLAIM_CATEGORIES,
  CLAIM_KINDS,
  CONTESTS,
  LABEL_STATUSES,
  MEMBER_VOTE_OPTIONS,
  NOT_COUNTED_REASONS,
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  TEXT_BASES,
  YES_MEANS,
  YES_RELATIONS,
} from '../record/vocab.ts';
import type { TopicMoneyLine as LogicTopicMoneyLine } from '../funding/topic-line.ts';
import * as record from './record.ts';
import {
  ClaimCategorySchema,
  ClaimKindSchema,
  ContestSchema,
  LabelStatusSchema,
  MONEY_TARGET_TYPES,
  MeasureDetailSchema,
  MeasureParamsSchema,
  MemberVoteOptionSchema,
  NotCountedReasonSchema,
  OverrideValueSchema,
  PersonRecordSchema,
  PersonRecordVotesQuerySchema,
  PutPersonReplyBodySchema,
  RecordReportInputSchema,
  RecordVoteRowSchema,
  RenderedLineSchema,
  RollCallKindSchema,
  RollCallNotCountedReasonSchema,
  RubricSchema,
  TextBasisSchema,
  YesMeansSchema,
  YesRelationSchema,
} from './record.ts';
import type {
  MeasureDetail,
  PersonRecord,
  RecordVoteRow,
  Rubric,
  TopicMoneyLine,
} from './record.ts';

/** Every property name a JSON Schema declares, at any depth. */
function propertyNames(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) {
    for (const item of node) {
      propertyNames(item, found);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) {
      if (key === 'properties' && typeof child === 'object' && child !== null) {
        for (const name of Object.keys(child)) {
          found.add(name);
        }
      }
      propertyNames(child, found);
    }
  }
  return found;
}

const REPORT = {
  targetType: 'money_row',
  targetKey: 'fixture:row:1',
  sourceUrl: 'https://www.fec.gov/data/receipts/',
  reason: 'wrong_value',
};

describe('record shapes', () => {
  it('a note is trimmed', () => {
    expect(RecordReportInputSchema.parse({ ...REPORT, note: '  the amount differs  ' })).toEqual({
      ...REPORT,
      note: 'the amount differs',
    });
    expect(RecordReportInputSchema.parse(REPORT)).toEqual(REPORT);
    expect(RecordReportInputSchema.parse({ ...REPORT, note: null }).note).toBeNull();
  });

  it('a note of 1,001 characters is refused', () => {
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: 'a'.repeat(1000) }).success).toBe(
      true,
    );
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: 'a'.repeat(1001) }).success).toBe(
      false,
    );
  });

  it('a note of spaces only is refused', () => {
    expect(RecordReportInputSchema.safeParse({ ...REPORT, note: '    ' }).success).toBe(false);
  });

  it('a target key of 301 characters is refused', () => {
    expect(
      RecordReportInputSchema.safeParse({ ...REPORT, targetKey: 'k'.repeat(300) }).success,
    ).toBe(true);
    expect(
      RecordReportInputSchema.safeParse({ ...REPORT, targetKey: 'k'.repeat(301) }).success,
    ).toBe(false);
  });

  it('a report drops unknown keys and keeps the target types of the one list', () => {
    expect(RecordReportInputSchema.parse({ ...REPORT, extra: 'x' })).not.toHaveProperty('extra');
    expect(RecordReportInputSchema.safeParse({ ...REPORT, targetType: 'vote' }).success).toBe(
      false,
    );
    expect(MONEY_TARGET_TYPES).toEqual([
      'money_row',
      'entity_link',
      'entity_platform',
      'finance_link',
      'funding_none',
    ]);
  });

  it('an unknown template is refused', () => {
    expect(
      RenderedLineSchema.safeParse({ template: 'money.fixture_unknown', values: {} }).success,
    ).toBe(false);
    expect(
      RenderedLineSchema.safeParse({
        template: 'record.correction_in_force',
        values: { date: '2026-11-16' },
      }).success,
    ).toBe(true);
  });

  it('a value holding an array is refused', () => {
    expect(
      RenderedLineSchema.safeParse({ template: 'money.not_shown', values: { count: [1, 2] } })
        .success,
    ).toBe(false);
    expect(
      RenderedLineSchema.safeParse({ template: 'money.not_shown', values: { count: { n: 1 } } })
        .success,
    ).toBe(false);
  });

  it('no record shape holds a forbidden key', () => {
    // A report's own body names `note`; the walk covers every shape a response may carry.
    const schemas: Array<[string, z.ZodType]> = [];
    for (const [name, value] of Object.entries(record)) {
      if (value instanceof z.ZodType && name !== 'RecordReportInputSchema') {
        schemas.push([name, value]);
      }
    }
    expect(schemas.length).toBeGreaterThan(10);
    const forbidden: readonly string[] = FORBIDDEN_RECORD_KEYS;
    for (const [name, schema] of schemas) {
      const names = propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));
      expect(
        [...names].filter((key) => forbidden.includes(key)),
        name,
      ).toEqual([]);
    }
    expect(propertyNames(z.toJSONSchema(RecordReportInputSchema)).has('note')).toBe(true);
  });

  it("the money logic's lines are rendered lines", () => {
    expectTypeOf<LimitLine>().toExtend<RenderedLine>();
    expectTypeOf<MedianLine>().toExtend<RenderedLine>();
    const limit = limitLine(
      {
        channel: 'direct',
        recipientKind: 'campaign',
        cycle: 2026,
        committeeName: 'Fixture Committee A PAC',
      },
      true,
    );
    const median = medianLine(
      {
        channel: 'earmarked_through',
        recipientKind: 'campaign',
        amountShown: true,
        cycle: 2026,
        committeeName: 'Fixture Committee A PAC',
      },
      'house',
      { campaigns: 10, medianCents: 250000 },
    );
    expect(limit).not.toBeNull();
    expect(median).not.toBeNull();
    expect(RenderedLineSchema.parse(limit)).toEqual(limit);
    expect(RenderedLineSchema.parse(median)).toEqual(median);
  });
});

describe('override values', () => {
  it('each money override parses', () => {
    const values = [
      { targetType: 'money_row', action: 'withdraw' },
      { targetType: 'money_row', action: 'set', amountNetCents: 250000, count: 3 },
      { targetType: 'money_row', action: 'set', amountNetCents: 0, count: null },
      { targetType: 'funding_none', action: 'under_review' },
      { targetType: 'entity_link', action: 'withdraw' },
      { targetType: 'entity_platform', action: 'set_platform' },
      { targetType: 'finance_link', action: 'withdraw' },
    ];
    for (const value of values) {
      expect(OverrideValueSchema.parse(value)).toEqual(value);
    }
  });

  it('each record override parses', () => {
    const values = [
      { targetType: 'measure_label', action: 'withdraw' },
      {
        targetType: 'measure_label',
        action: 'set',
        yesMeans: 'reverses',
        familyId: 'rent-housing.limit-rent-increases',
        clean: 'clean',
      },
      { targetType: 'member_vote', action: 'set', option: 'no' },
      { targetType: 'member_vote', action: 'withdraw' },
      { targetType: 'person_quote', action: 'withdraw' },
      { targetType: 'topic_line', action: 'under_review' },
      { targetType: 'entity_topic_link', action: 'withdraw' },
    ];
    for (const value of values) {
      expect(OverrideValueSchema.parse(value)).toEqual(value);
    }
  });

  it('a claim override is refused', () => {
    expect(OverrideValueSchema.safeParse({ targetType: 'claim', action: 'withdraw' }).success).toBe(
      false,
    );
  });

  it('a member vote set needs an option', () => {
    expect(
      OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set' }).success,
    ).toBe(false);
  });

  it('a label set with an unknown family form is refused', () => {
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'measure_label',
        action: 'set',
        yesMeans: 'advances',
        familyId: 'Rent',
        clean: 'clean',
      }).success,
    ).toBe(false);
  });

  it('the vote option and direction come from the vocabularies', () => {
    for (const option of MEMBER_VOTE_OPTIONS) {
      expect(
        OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set', option }).success,
        option,
      ).toBe(true);
    }
    for (const yesMeans of [...YES_MEANS, null]) {
      expect(
        OverrideValueSchema.safeParse({
          targetType: 'measure_label',
          action: 'set',
          yesMeans,
          familyId: null,
          clean: 'clean',
        }).success,
        String(yesMeans),
      ).toBe(true);
    }
  });

  it('a money row correction needs an amount', () => {
    expect(
      OverrideValueSchema.safeParse({ targetType: 'money_row', action: 'set', count: 1 }).success,
    ).toBe(false);
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'money_row',
        action: 'withdraw',
        amountNetCents: 1,
      }).success,
    ).toBe(false);
  });

  it('a negative amount is refused', () => {
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'money_row',
        action: 'set',
        amountNetCents: -1,
        count: null,
      }).success,
    ).toBe(false);
  });
});

// Fixture values only: no person, body, measure or page here is real.
const PERSON_ID = '01890a5d-ac96-774b-bcce-b302099a8057';
const QUOTE_ID = '01890a5d-ac96-774b-bcce-b302099a8058';
const CLAIM_KEY = 'fixture-person-1|us-house|rent-housing.fixture-family|votes';

const NOT_LIVE: TopicMoneyLine = {
  status: 'not_live',
  committees: [],
  window: null,
  through: null,
  checked: null,
  unchecked: null,
  uncheckedCommittees: [],
};

const PERSON_RECORD: PersonRecord = {
  personId: PERSON_ID,
  coverage: 'covered',
  coverageLine: null,
  minutesUrl: null,
  bodies: [
    {
      bodyKey: 'us-house',
      name: 'Fixture House',
      tier: 'congress',
      scope: 'US',
      relation: 'current',
      stage: 'directed',
      memberCoverage: 'covered',
      asOf: '2026-11-01',
      years: { from: 2023, to: 2026 },
      lines: [line('record.as_of', { date: '2026-11-01', body: 'Fixture House' })],
      summary: [
        line('record.summary_lead', {
          count: 12,
          recorded: 40,
          sinceYear: 2023,
          body: 'Fixture House',
        }),
      ],
      composition: [
        line('record.composition', {
          count: 30,
          body: 'Fixture House',
          sinceYear: 2023,
          a: 10,
          b: 12,
          c: 8,
        }),
      ],
    },
  ],
  topics: [
    {
      issueId: 'rent-housing',
      reportTarget: null,
      topicName: 'Fixture topic',
      families: [
        {
          claimKey: CLAIM_KEY,
          reportTarget: { targetType: 'claim', targetKey: CLAIM_KEY },
          bodyKey: 'us-house',
          familyId: 'rent-housing.fixture-family',
          kind: 'votes',
          outcomeName: 'fixture outcome',
          effectPhrase: 'fixture effect',
          reversePhrase: 'fixture reverse',
          advances: { for: 4, of: 5 },
          reverses: { for: 0, of: 1 },
          kSide: 5,
          mCounted: 6,
          notVoting: 1,
          fastTrack: { advances: 1, reverses: 0 },
          bodyPassed: { advances: 3, reverses: 1 },
          category: 'mostly_for',
          years: { from: 2023, to: 2026 },
          heldCount: 0,
          ruleVersion: 'r2',
          rubricVersion: '2026.1',
          lines: [
            line('record.direction_line', {
              x: 4,
              count: 5,
              phrase: 'fixture effect',
              firstYear: 2023,
              lastYear: 2026,
              body: 'Fixture House',
            }),
          ],
          sideRule: null,
        },
      ],
      listedCount: 7,
      largerCount: 0,
      lines: [],
      ownWords: {
        id: QUOTE_ID,
        issueId: 'rent-housing',
        topicName: 'Fixture topic',
        quote: 'Fixture statement.',
        sourceKind: 'official_site',
        sourceUrl: 'https://fixture.example.test/statements/1',
        sourceDomain: 'fixture.example.test',
        pageDate: '2026-01-15',
        checkedOn: '2026-11-01',
        current: true,
        line: line('record.has_said', {
          quote: 'Fixture statement.',
          source: 'fixture.example.test',
          date: '2026-01-15',
        }),
        underReview: false,
        itemUrl: '/c/fixture-person/record#q',
        reportTarget: { targetType: 'person_quote', targetKey: 'fixture-person-1|rent-housing|1' },
      },
      reply: {
        issueId: 'rent-housing',
        text: 'A fixture reply.',
        updatedAt: '2026-11-02T10:00:00.000Z',
      },
      moneyLine: NOT_LIVE,
      votesHref: '/c/fixture-person/record/rent-housing',
    },
  ],
  executive: null,
  footers: [line('record.footer_recorded_only', {}), line('record.footer_one_part', {})],
  itemUrl: '/c/fixture-person/record',
};

const VOTE_ROW: RecordVoteRow = {
  rollCallKey: 'house:200:1:5',
  reportTargets: [{ targetType: 'member_vote', targetKey: 'house:200:1:5|fixture-person-1' }],
  bodyKey: 'us-house',
  bodyName: 'Fixture House',
  date: '2026-03-04',
  measure: {
    key: 'congress:200:hr:5',
    slug: 'fixture-measure-5',
    identifier: 'H.R. 5',
    title: 'Fixture measure 5',
  },
  motion: 'On passage',
  kind: 'passage',
  plainWords: null,
  option: 'yes',
  voteBasis: 'named',
  tallyBasis: 'named',
  tallies: { yes: 60, no: 40, present: null, notVoting: null },
  partyTallies: [{ party: 'Democratic', yes: 30, no: 10 }],
  result: 'Passed',
  contest: 'contested',
  label: null,
  counted: null,
  notCountedReason: null,
  group: 'votes',
  textChanged: false,
  localLine: null,
  underReview: false,
  links: [
    {
      kind: 'roll_call',
      url: 'https://fixture.example.test/roll-calls/5',
      host: 'fixture.example.test',
    },
  ],
  readFrom: 'structured',
  sourceQuote: null,
  sourceLine: null,
  itemUrl: '/c/fixture-person/record/rent-housing#house:200:1:5',
};

const HELD_LABEL: MeasureDetail['labels'][number] = {
  versionCode: 'ih',
  issueId: 'rent-housing',
  topicName: 'Fixture topic',
  familyId: null,
  country: null,
  clean: null,
  cleanQuote: null,
  quote: null,
  quoteSource: null,
  method: 'two_pass',
  status: 'tagged',
  rubricVersion: null,
  model: null,
  checkedAt: '2026-11-01T00:00:00.000Z',
  effect: null,
  underReview: true,
  reportTarget: { targetType: 'measure_label', targetKey: 'congress:200:hr:5' },
};

const RUBRIC: Rubric = {
  ruleVersion: 'r2',
  thresholds: {
    directionLineMin: 3,
    categoryMin: 5,
    contestedShareBp: 1000,
    lopsidedBelowBp: 1000,
    completenessBp: 9500,
    wilsonZ: 1.959963984540054,
    smallestPassing: [{ of: 5, for: 5 }],
  },
  issues: [],
  motionRules: [],
  modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
};

describe('the record read shapes', () => {
  it('the logic vocabularies are built from record/vocab.ts', () => {
    const pairs: Array<[readonly string[], readonly string[]]> = [
      [RollCallKindSchema.options, ROLL_CALL_KINDS],
      [YesRelationSchema.options, YES_RELATIONS],
      [ContestSchema.options, CONTESTS],
      [RollCallNotCountedReasonSchema.options, ROLL_CALL_NOT_COUNTED_REASONS],
      [NotCountedReasonSchema.options, NOT_COUNTED_REASONS],
      [MemberVoteOptionSchema.options, MEMBER_VOTE_OPTIONS],
      [TextBasisSchema.options, TEXT_BASES],
      [YesMeansSchema.options, YES_MEANS],
      [LabelStatusSchema.options, LABEL_STATUSES],
      [ClaimKindSchema.options, CLAIM_KINDS],
      [ClaimCategorySchema.options, CLAIM_CATEGORIES],
    ];
    for (const [options, array] of pairs) {
      expect(options).toEqual(array);
    }
  });

  it("the topic line's schema is the logic's type", () => {
    expectTypeOf<TopicMoneyLine>().toEqualTypeOf<LogicTopicMoneyLine>();
  });

  it("a person's record parses", () => {
    expect(PersonRecordSchema.parse(PERSON_RECORD)).toEqual(PERSON_RECORD);
    const withListedBody = {
      ...PERSON_RECORD,
      bodies: [{ ...PERSON_RECORD.bodies[0], stage: 'off' }],
    };
    expect(PersonRecordSchema.safeParse(withListedBody).success).toBe(false);
  });

  it('an earlier office body parses', () => {
    const [current] = PERSON_RECORD.bodies;
    if (current === undefined) {
      throw new Error('the fixture has a body');
    }
    const earlier = {
      ...current,
      bodyKey: 'zz-senate',
      name: 'Fixture State Senate',
      tier: 'state' as const,
      scope: 'ZZ',
      relation: 'prior_office' as const,
      lines: [
        line('record.prior_office', {
          office: 'state senator',
          fromYear: 2019,
          toYear: 2024,
          x: 6,
          count: 7,
          phrase: 'expand fixture housing',
        }),
      ],
    };
    const withEarlier = { ...PERSON_RECORD, bodies: [current, earlier] };
    expect(PersonRecordSchema.parse(withEarlier)).toEqual(withEarlier);
    expect(
      PersonRecordSchema.safeParse({
        ...PERSON_RECORD,
        bodies: [{ ...earlier, relation: 'earlier' }],
      }).success,
    ).toBe(false);
  });

  it('a local row with its line parses', () => {
    const local = {
      ...VOTE_ROW,
      bodyKey: 'zz-fixture-council',
      contest: 'unanimous' as const,
      localLine: { template: 'record.approved_unanimous' as const, values: { yes: 9, no: 0 } },
    };
    expect(RecordVoteRowSchema.parse(local)).toEqual(local);
  });

  it('a documents-only record with its minutes link parses', () => {
    const documentsOnly = {
      ...PERSON_RECORD,
      coverage: 'documents_only' as const,
      coverageLine: line('record.documents_only', {}),
      minutesUrl: 'https://fixture.example.test/minutes',
      bodies: [],
      topics: [],
      footers: [],
    };
    expect(PersonRecordSchema.parse(documentsOnly)).toEqual(documentsOnly);
  });

  it('a minutes link over http is refused', () => {
    expect(
      PersonRecordSchema.safeParse({
        ...PERSON_RECORD,
        minutesUrl: 'http://fixture.example.test/minutes',
      }).success,
    ).toBe(false);
    expect(
      PersonRecordSchema.safeParse({ ...PERSON_RECORD, minutesUrl: 'not a link' }).success,
    ).toBe(false);
  });

  it('every vote row option parses and an unknown one is refused', () => {
    for (const option of [...MemberVoteOptionSchema.options, null]) {
      expect(RecordVoteRowSchema.safeParse({ ...VOTE_ROW, option }).success, String(option)).toBe(
        true,
      );
    }
    expect(RecordVoteRowSchema.safeParse({ ...VOTE_ROW, option: 'aye' }).success).toBe(false);
    expect(
      RecordVoteRowSchema.safeParse({
        ...VOTE_ROW,
        links: [
          { kind: 'measure', url: 'http://fixture.example.test/m', host: 'fixture.example.test' },
        ],
      }).success,
    ).toBe(false);
  });

  it('a vote row says whether the record names the vote', () => {
    expect(RecordVoteRowSchema.shape.voteBasis.options).toEqual(VOTE_BASIS);
    expect(RecordVoteRowSchema.safeParse({ ...VOTE_ROW, voteBasis: undefined }).success).toBe(
      false,
    );
  });

  it('a vote row says where its roll call was read from', () => {
    expect(RecordVoteRowSchema.shape.readFrom.options).toEqual(ROLL_CALL_READ_FROM);
    const minutes = {
      ...VOTE_ROW,
      readFrom: 'minutes',
      sourceQuote: 'Ayes: Fixture Member 1, Fixture Member 2. Nays: Fixture Member 3.',
    };
    expect(RecordVoteRowSchema.parse(minutes)).toEqual(minutes);
    expect(RecordVoteRowSchema.safeParse({ ...VOTE_ROW, readFrom: 'agenda' }).success).toBe(false);
    for (const key of ['readFrom', 'sourceQuote']) {
      const without = Object.fromEntries(Object.entries(VOTE_ROW).filter(([k]) => k !== key));
      expect(RecordVoteRowSchema.safeParse(without).success, key).toBe(false);
    }
  });

  it("a measure's roll calls carry where they were read from", () => {
    const rollCall: MeasureDetail['rollCalls'][number] = {
      key: 'house:200:1:5',
      date: '2026-03-04',
      motion: 'On passage',
      kind: 'passage',
      plainWords: null,
      contest: 'contested',
      tallyBasis: 'named',
      tallies: { yes: 3, no: 1, present: null, notVoting: null },
      partyTallies: null,
      result: 'Passed',
      versionCode: null,
      counted: null,
      notCountedReason: null,
      textChanged: false,
      links: [],
      readFrom: 'minutes',
      sourceQuote: 'Ayes: Fixture Member 1, Fixture Member 2. Nays: Fixture Member 3.',
    };
    const schema = MeasureDetailSchema.shape.rollCalls.element;
    expect(schema.parse(rollCall)).toEqual(rollCall);
    expect(schema.safeParse({ ...rollCall, readFrom: null }).success).toBe(false);
    const withoutQuote: Record<string, unknown> = { ...rollCall };
    delete withoutQuote.sourceQuote;
    expect(schema.safeParse(withoutQuote).success).toBe(false);
  });

  it("a held measure's label with null quote parses", () => {
    const measure: MeasureDetail = {
      key: 'congress:200:hr:5',
      slug: 'fixture-measure-5',
      identifier: 'H.R. 5',
      title: 'Fixture measure 5',
      bodyKey: 'us-house',
      bodyName: 'Fixture House',
      session: null,
      sourceUrl: 'https://fixture.example.test/measures/5',
      stage: 'listed',
      versions: [
        { code: 'ih', date: null, textBasis: 'whole', sourceUrl: 'https://fixture.example.test/v' },
      ],
      labels: [HELD_LABEL],
      rollCalls: [],
      changes: [],
      itemUrl: '/measures/fixture-measure-5',
    };
    expect(MeasureDetailSchema.parse(measure)).toEqual(measure);
  });

  it('a reply of 500 characters passes and 501 is refused', () => {
    expect(PutPersonReplyBodySchema.parse({ text: 'a'.repeat(500) }).text).toHaveLength(500);
    expect(PutPersonReplyBodySchema.safeParse({ text: 'a'.repeat(501) }).success).toBe(false);
    expect(PutPersonReplyBodySchema.parse({ text: `  ${'a'.repeat(500)}  ` }).text).toBe(
      'a'.repeat(500),
    );
  });

  it('a reply with 6 line breaks is refused and one with 5 passes', () => {
    const five = ['one', 'two', 'three', 'four', 'five', 'six'].join('\r\n');
    expect(PutPersonReplyBodySchema.parse({ text: five }).text).toBe(
      'one\ntwo\nthree\nfour\nfive\nsix',
    );
    const loneReturns = ['a', 'b', 'c', 'd', 'e', 'f'].join('\r');
    expect(PutPersonReplyBodySchema.parse({ text: loneReturns }).text).toBe('a\nb\nc\nd\ne\nf');
    const six = ['1', '2', '3', '4', '5', '6', '7'].join('\r\n');
    expect(PutPersonReplyBodySchema.safeParse({ text: six }).success).toBe(false);
    expect(
      PutPersonReplyBodySchema.safeParse({ text: ['1', '2', '3', '4', '5', '6', '7'].join('\n') })
        .success,
    ).toBe(false);
  });

  it('a reply of spaces only is refused', () => {
    expect(PutPersonReplyBodySchema.safeParse({ text: '     ' }).success).toBe(false);
    expect(PutPersonReplyBodySchema.safeParse({ text: '\r\n \n' }).success).toBe(false);
    expect(PutPersonReplyBodySchema.parse({ text: ' ok ', extra: 1 })).toEqual({ text: 'ok' });
  });

  it('measureKey accepts a Congress key and refuses "hr2102"', () => {
    const claim = { ...REPORT, targetType: 'claim', targetKey: CLAIM_KEY };
    expect(
      RecordReportInputSchema.parse({ ...claim, measureKey: 'congress:119:hr:2102' }).measureKey,
    ).toBe('congress:119:hr:2102');
    expect(RecordReportInputSchema.safeParse({ ...claim, measureKey: 'hr2102' }).success).toBe(
      false,
    );
    expect(
      RecordReportInputSchema.safeParse({
        ...claim,
        measureKey: 'openstates:ocd-bill/0f0e0d0c-0b0a-4908-8706-050403020100',
      }).success,
    ).toBe(true);
    expect(
      RecordReportInputSchema.safeParse({ ...claim, measureKey: 'legistar:fixture-city:42' })
        .success,
    ).toBe(true);
    expect(RecordReportInputSchema.parse({ ...claim, measureKey: null }).measureKey).toBeNull();
    expect(RecordReportInputSchema.parse(claim)).not.toHaveProperty('measureKey');
  });

  it('the votes query defaults to group votes and limit 20', () => {
    expect(PersonRecordVotesQuerySchema.parse({})).toEqual({ group: 'votes', limit: 20 });
    expect(PersonRecordVotesQuerySchema.parse({ bodyKey: 'nc-house', limit: '5' })).toEqual({
      bodyKey: 'nc-house',
      group: 'votes',
      limit: 5,
    });
    expect(PersonRecordVotesQuerySchema.safeParse({ bodyKey: 'US House' }).success).toBe(false);
  });

  it('limit 51 is refused', () => {
    expect(PersonRecordVotesQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(PersonRecordVotesQuerySchema.safeParse({ limit: '50' }).success).toBe(true);
    expect(record.PersonQuotesQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
  });

  it('a slug of 161 characters is refused', () => {
    expect(MeasureParamsSchema.safeParse({ idOrSlug: 'a'.repeat(160) }).success).toBe(true);
    expect(MeasureParamsSchema.safeParse({ idOrSlug: 'a'.repeat(161) }).success).toBe(false);
    expect(MeasureParamsSchema.safeParse({ idOrSlug: PERSON_ID }).success).toBe(true);
    expect(MeasureParamsSchema.safeParse({ idOrSlug: 'HR-5' }).success).toBe(false);
  });

  it('the rubric thresholds parse only with labelPasses 2', () => {
    expect(RubricSchema.parse(RUBRIC)).toEqual(RUBRIC);
    expect(
      RubricSchema.safeParse({ ...RUBRIC, modelUse: { ...RUBRIC.modelUse, labelPasses: 3 } })
        .success,
    ).toBe(false);
  });

  it('the record templates parse', () => {
    expect(
      RenderedLineSchema.safeParse(
        line('record.direction_line', {
          x: 4,
          count: 5,
          phrase: 'fixture effect',
          firstYear: 2023,
          lastYear: 2026,
          body: 'Fixture House',
        }),
      ).success,
    ).toBe(true);
    expect(
      RenderedLineSchema.safeParse(line('money.basis_name', { term: 'fixture term' })).success,
    ).toBe(true);
  });
});

describe('record override members', () => {
  it('a label withdraw override parses and refuses an extra key', () => {
    const value = { targetType: 'measure_label', action: 'withdraw' };
    expect(OverrideValueSchema.parse(value)).toEqual(value);
    expect(OverrideValueSchema.safeParse({ ...value, familyId: null }).success).toBe(false);
  });

  it('a label set override takes every YesMeansSchema value and null, needs clean, and refuses a family of 121 characters', () => {
    const base = {
      targetType: 'measure_label',
      action: 'set',
      familyId: 'rent-housing.limit-rent-increases',
      clean: 'mixed',
    };
    for (const yesMeans of [...YesMeansSchema.options, null]) {
      expect(OverrideValueSchema.safeParse({ ...base, yesMeans }).success, String(yesMeans)).toBe(
        true,
      );
    }
    expect(OverrideValueSchema.safeParse({ ...base, yesMeans: 'forward' }).success).toBe(false);
    expect(
      OverrideValueSchema.safeParse({
        targetType: 'measure_label',
        action: 'set',
        yesMeans: null,
        familyId: null,
      }).success,
    ).toBe(false);
    // A family id in the family form: `<119 letters>.b` is 121 characters.
    const family121 = `${'a'.repeat(119)}.b`;
    const family120 = `${'a'.repeat(118)}.b`;
    expect(family121).toHaveLength(121);
    expect(
      OverrideValueSchema.safeParse({ ...base, yesMeans: null, familyId: family120 }).success,
    ).toBe(true);
    expect(
      OverrideValueSchema.safeParse({ ...base, yesMeans: null, familyId: family121 }).success,
    ).toBe(false);
  });

  it('a member vote set override takes every MemberVoteOptionSchema value and refuses "aye"', () => {
    for (const option of MemberVoteOptionSchema.options) {
      expect(
        OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set', option }).success,
        option,
      ).toBe(true);
    }
    expect(
      OverrideValueSchema.safeParse({ targetType: 'member_vote', action: 'set', option: 'aye' })
        .success,
    ).toBe(false);
  });

  it('a member vote withdraw override parses and refuses an extra key', () => {
    const value = { targetType: 'member_vote', action: 'withdraw' };
    expect(OverrideValueSchema.parse(value)).toEqual(value);
    expect(OverrideValueSchema.safeParse({ ...value, option: 'yes' }).success).toBe(false);
  });

  it('a quote withdraw override parses and refuses an extra key', () => {
    const value = { targetType: 'person_quote', action: 'withdraw' };
    expect(OverrideValueSchema.parse(value)).toEqual(value);
    expect(OverrideValueSchema.safeParse({ ...value, quote: 'x' }).success).toBe(false);
  });

  it('a topic line override parses with under_review and refuses withdraw', () => {
    const value = { targetType: 'topic_line', action: 'under_review' };
    expect(OverrideValueSchema.parse(value)).toEqual(value);
    expect(
      OverrideValueSchema.safeParse({ targetType: 'topic_line', action: 'withdraw' }).success,
    ).toBe(false);
  });

  it('a placement withdraw override parses and refuses an extra key', () => {
    const value = { targetType: 'entity_topic_link', action: 'withdraw' };
    expect(OverrideValueSchema.parse(value)).toEqual(value);
    expect(OverrideValueSchema.safeParse({ ...value, basis: 'name' }).success).toBe(false);
  });
});

describe('the person service shapes', () => {
  const SEAT = {
    committeeKey: 'congress-committee:HSAG15',
    scope: 'US',
    chamber: 'house',
    name: 'Fixture Subcommittee',
    parent: { committeeKey: 'congress-committee:HSAG', name: 'Fixture Committee' },
    role: 'ranking_member',
    roleAsWritten: 'Ranking Member',
    side: 'minority',
    rank: 1,
    url: 'https://fixture.example.test/committee',
    sources: [
      { sourceId: 'congress-committee-membership', url: 'https://fixture.example.test/a.yaml' },
      { sourceId: 'house-clerk-members', url: 'https://fixture.example.test/b.xml' },
    ],
    conflict: true,
    checkedAt: '2026-11-01T06:43:00.000Z',
    line: line('record.committee_ranking', { committee: 'Fixture Subcommittee' }),
    underReview: false,
    reportTarget: {
      targetType: 'committee_assignment',
      targetKey: 'congress-committee:HSAG15|bioguide:X000001',
    },
  };
  const PERIOD = {
    bodyKey: 'us-house',
    bodyName: 'Fixture House',
    period: { kind: 'congress', congress: 119 },
    from: '2025-01-03',
    to: '2026-11-01',
    rollCallsHeld: 400,
    recorded: 390,
    present: 380,
    missed: 10,
    excused: null,
    complete: true,
    sourceUrl: 'https://fixture.example.test/votes',
    asOf: '2026-11-01',
    lines: [
      line('record.attendance', { present: 380, count: 400, from: '2025-01-03', to: '2026-11-01' }),
    ],
  };
  const SERVICE = {
    personId: '00000000-0000-7000-8000-000000000001',
    committees: [SEAT],
    attendance: [
      { ...PERIOD, period: { kind: 'term' } },
      PERIOD,
      { ...PERIOD, period: { kind: 'session', session: '2025-2026' }, excused: 0 },
    ],
  };

  it('CommitteeSeatViewSchema parses a full example and refuses an extra key', () => {
    expect(record.CommitteeSeatViewSchema.parse(SEAT)).toEqual(SEAT);
    expect(record.CommitteeSeatViewSchema.parse({ ...SEAT, parent: null })).toMatchObject({
      parent: null,
    });
    expect(record.CommitteeSeatViewSchema.safeParse({ ...SEAT, email: 'x' }).success).toBe(false);
    expect(
      record.CommitteeSeatViewSchema.safeParse({
        ...SEAT,
        sources: [{ sourceId: 'house-clerk-members', url: 'https://x.test/', name: 'x' }],
      }).success,
    ).toBe(false);
    expect(
      record.CommitteeSeatViewSchema.safeParse({ ...SEAT, parent: { ...SEAT.parent, url: null } })
        .success,
    ).toBe(false);
  });

  it('CommitteeSeatViewSchema refuses a role, side or chamber outside its table', () => {
    expect(record.CommitteeSeatViewSchema.safeParse({ ...SEAT, role: 'whip' }).success).toBe(false);
    expect(record.CommitteeSeatViewSchema.safeParse({ ...SEAT, side: 'third' }).success).toBe(
      false,
    );
    expect(record.CommitteeSeatViewSchema.safeParse({ ...SEAT, chamber: 'council' }).success).toBe(
      false,
    );
    expect(record.CommitteeSeatViewSchema.safeParse({ ...SEAT, rank: 0 }).success).toBe(false);
    expect(
      record.CommitteeSeatViewSchema.safeParse({ ...SEAT, url: 'http://fixture.example.test/' })
        .success,
    ).toBe(false);
  });

  it('AttendancePeriodSchema parses a full example and refuses an extra key', () => {
    expect(record.AttendancePeriodSchema.parse(PERIOD)).toEqual(PERIOD);
    expect(record.AttendancePeriodSchema.safeParse({ ...PERIOD, held: 1 }).success).toBe(false);
    expect(
      record.AttendancePeriodSchema.safeParse({
        ...PERIOD,
        period: { kind: 'term', congress: 119 },
      }).success,
    ).toBe(false);
    expect(
      record.AttendancePeriodSchema.safeParse({ ...PERIOD, period: { kind: 'year', year: 2025 } })
        .success,
    ).toBe(false);
    expect(record.AttendancePeriodSchema.safeParse({ ...PERIOD, from: '2025-1-3' }).success).toBe(
      false,
    );
  });

  it('AttendancePeriodSchema keeps a null excused count as null', () => {
    expect(record.AttendancePeriodSchema.parse(PERIOD).excused).toBeNull();
    expect(record.AttendancePeriodSchema.parse({ ...PERIOD, excused: 2 }).excused).toBe(2);
    expect(record.AttendancePeriodSchema.safeParse({ ...PERIOD, excused: -1 }).success).toBe(false);
  });

  it('PersonServiceSchema parses a full example and refuses an extra key', () => {
    expect(record.PersonServiceSchema.parse(SERVICE)).toEqual(SERVICE);
    expect(
      record.PersonServiceSchema.parse({ ...SERVICE, committees: [], attendance: [] }),
    ).toEqual({ ...SERVICE, committees: [], attendance: [] });
    expect(record.PersonServiceSchema.safeParse({ ...SERVICE, address: 'x' }).success).toBe(false);
    expect(
      record.PersonServiceSchema.safeParse({ ...SERVICE, personId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('the person service shapes declare no forbidden key', () => {
    const names = propertyNames(z.toJSONSchema(record.PersonServiceSchema));
    for (const key of FORBIDDEN_RECORD_KEYS) {
      expect(names.has(key), key).toBe(false);
    }
    expect(names.has('committeeKey')).toBe(true);
  });
});

describe('the executive action row (E-REC-12, E-REC-13)', () => {
  const ROW = {
    key: 'exec:US:executive_order:99001',
    kind: 'executive_order',
    scope: 'US',
    office: { id: '00000000-0000-7000-8000-000000000001', title: 'Fixture Chief Executive' },
    person: { id: '00000000-0000-7000-8000-000000000002', name: 'Fixture Person' },
    holderBasis: 'term_dates_and_source',
    holderConflict: false,
    date: '2025-02-03',
    actionText: 'Signed',
    identifier: 'E.O. 99001',
    title: 'Fixture order',
    number: '99001',
    agreementModel: null,
    measure: null,
    links: [
      { kind: 'source', url: 'https://fixture.example.gov/d/x', host: 'fixture.example.gov' },
    ],
    checkedAt: '2026-12-01T12:00:00.000Z',
    line: line('record.exec_order', { number: '99001', title: 'Fixture order' }),
    underReview: false,
    reportTarget: { targetType: 'executive_action', targetKey: 'exec:US:executive_order:99001' },
  } as const;

  it('a row without its report target or its under-review flag is refused', () => {
    const { ExecutiveActionRowSchema } = record;
    for (const field of ['reportTarget', 'underReview']) {
      const partial = Object.fromEntries(Object.entries(ROW).filter(([key]) => key !== field));
      expect(ExecutiveActionRowSchema.safeParse(partial).success, field).toBe(false);
    }
  });

  it('a row parses, with the holder unknown and with a measure', () => {
    const { ExecutiveActionRowSchema } = record;
    expect(ExecutiveActionRowSchema.parse(ROW)).toEqual(ROW);
    const unknownHolder = { ...ROW, person: null, holderBasis: null, holderConflict: true };
    expect(ExecutiveActionRowSchema.parse(unknownHolder)).toEqual(unknownHolder);
    const bill = {
      ...ROW,
      kind: 'bill_signed',
      measure: { key: 'congress:119:hr:9001', slug: 'fixture-measure' },
    };
    expect(ExecutiveActionRowSchema.parse(bill)).toEqual(bill);
  });

  it('an unknown kind, model, basis or link kind is refused', () => {
    const { ExecutiveActionRowSchema } = record;
    expect(ExecutiveActionRowSchema.safeParse({ ...ROW, kind: 'pardon' }).success).toBe(false);
    expect(ExecutiveActionRowSchema.safeParse({ ...ROW, agreementModel: 'patrol' }).success).toBe(
      false,
    );
    expect(ExecutiveActionRowSchema.safeParse({ ...ROW, holderBasis: 'name' }).success).toBe(false);
    expect(
      ExecutiveActionRowSchema.safeParse({
        ...ROW,
        links: [{ kind: 'scorecard', url: 'https://example.org/', host: 'example.org' }],
      }).success,
    ).toBe(false);
  });

  it('a row with a missing key is refused', () => {
    const { ExecutiveActionRowSchema } = record;
    const rest: Record<string, unknown> = { ...ROW };
    delete rest['checkedAt'];
    expect(ExecutiveActionRowSchema.safeParse(rest).success).toBe(false);
  });

  it('the query takes one kind, defaults limit to 20 and refuses limit 51', () => {
    const { ExecutiveActionsQuerySchema } = record;
    expect(ExecutiveActionsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(ExecutiveActionsQuerySchema.parse({ kind: 'bill_vetoed', limit: '5' })).toEqual({
      kind: 'bill_vetoed',
      limit: 5,
    });
    expect(ExecutiveActionsQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(ExecutiveActionsQuerySchema.safeParse({ kind: 'proclamation' }).success).toBe(false);
  });
});

describe('the issue lens (GET /v1/people/:id/issues)', () => {
  const NOT_LIVE = {
    status: 'not_live',
    committees: [],
    window: null,
    through: null,
    checked: null,
    unchecked: null,
    uncheckedCommittees: [],
  } as const;
  const OFFICE_ID = '00000000-0000-7000-8000-000000000001';
  const ACTION = {
    key: 'exec:US:agreement_287g:fixture-1',
    kind: 'agreement_287g',
    scope: 'US',
    office: { id: OFFICE_ID, title: 'Fixture Sheriff' },
    person: { id: '00000000-0000-7000-8000-000000000002', name: 'Fixture Person' },
    holderBasis: 'term_dates',
    holderConflict: false,
    date: '2025-02-03',
    actionText: 'Signed',
    identifier: null,
    title: 'Fixture agreement',
    number: null,
    agreementModel: 'task_force',
    measure: null,
    links: [
      { kind: 'source', url: 'https://fixture.example.gov/d/x', host: 'fixture.example.gov' },
    ],
    checkedAt: '2026-12-01T12:00:00.000Z',
    line: line('record.exec_287g_task_force', {
      agency: 'Fixture agreement',
      signed: '2025-02-03',
    }),
    underReview: false,
    reportTarget: { targetType: 'executive_action', targetKey: 'exec:ZZ:agreement_287g:fixture' },
  };
  const SPONSORED = {
    measureKey: 'congress:119:hr:9001',
    slug: 'fixture-measure',
    identifier: 'H.R. 9001',
    title: 'Fixture act',
    introducedOn: '2025-01-03',
    quote: 'Fixture quote',
    method: 'tag_only',
    status: 'tagged',
  } as const;
  const LINE = {
    issueId: 'policing-justice',
    topicName: 'Fixture policing',
    officeRelevance: [{ officeId: OFFICE_ID, relevance: 3 }],
    votes: { listed: 0, larger: 0, counted: null, familyLines: [], votesHref: null },
    sponsored: { count: 1, latest: [SPONSORED] },
    statement: null,
    executive: { count: 1, latest: [{ action: ACTION, via: 'rule', quote: null }] },
    moneyLine: NOT_LIVE,
  } as const;

  it('a lens parses, with a rule-tied action carrying no quote', () => {
    const { PersonIssueLensSchema } = record;
    const lens = { personId: '00000000-0000-7000-8000-000000000002', issues: [LINE] };
    expect(PersonIssueLensSchema.parse(lens)).toEqual(lens);
  });

  it('a relevance outside 1 to 3, an unknown tie, a title-only method or a fourth item is refused', () => {
    const { IssueLensLineSchema } = record;
    expect(
      IssueLensLineSchema.safeParse({
        ...LINE,
        officeRelevance: [{ officeId: OFFICE_ID, relevance: 4 }],
      }).success,
    ).toBe(false);
    expect(
      IssueLensLineSchema.safeParse({
        ...LINE,
        executive: { count: 1, latest: [{ action: ACTION, via: 'signature', quote: null }] },
      }).success,
    ).toBe(false);
    expect(
      IssueLensLineSchema.safeParse({
        ...LINE,
        sponsored: { count: 1, latest: [{ ...SPONSORED, method: 'title_only' }] },
      }).success,
    ).toBe(false);
    expect(
      IssueLensLineSchema.safeParse({
        ...LINE,
        sponsored: { count: 4, latest: [SPONSORED, SPONSORED, SPONSORED, SPONSORED] },
      }).success,
    ).toBe(false);
  });

  it('the line carries no direction key', () => {
    const { IssueLensLineSchema } = record;
    const keys = JSON.stringify(z.toJSONSchema(IssueLensLineSchema));
    expect(keys).not.toContain('yesMeans');
    expect(keys).not.toContain('"direction"');
  });

  it('the query takes a comma list of known issues and refuses an unknown one', () => {
    const { PersonIssueLensQuerySchema } = record;
    expect(PersonIssueLensQuerySchema.parse({})).toEqual({});
    expect(PersonIssueLensQuerySchema.parse({ issueIds: 'rent-housing,climate' })).toEqual({
      issueIds: 'rent-housing,climate',
    });
    expect(
      PersonIssueLensQuerySchema.safeParse({ issueIds: 'rent-housing,unicorns' }).success,
    ).toBe(false);
    expect(PersonIssueLensQuerySchema.safeParse({ issueIds: '' }).success).toBe(false);
    expect(PersonIssueLensQuerySchema.safeParse({ issueIds: 'climate,' }).success).toBe(false);
    const twenty = Array.from({ length: 20 }, () => 'climate').join(',');
    expect(PersonIssueLensQuerySchema.safeParse({ issueIds: twenty }).success).toBe(false);
  });
});

describe('the record depth shapes', () => {
  const ACT = {
    key: 'exec:ZZ:agreement_287g:fixture-county',
    kind: 'agreement_287g',
    scope: 'ZZ',
    office: { id: '00000000-0000-7000-8000-000000000011', title: 'Fixture County Sheriff' },
    person: null,
    holderBasis: null,
    holderConflict: false,
    date: '2025-03-04',
    actionText: 'Agreement signed',
    identifier: null,
    title: "Fixture County Sheriff's Office",
    number: null,
    agreementModel: 'task_force',
    measure: null,
    links: [
      { kind: 'source', url: 'https://fixture.example.gov/287g', host: 'fixture.example.gov' },
    ],
    checkedAt: '2026-12-01T12:00:00.000Z',
    line: line('record.exec_287g_task_force', {
      agency: "Fixture County Sheriff's Office",
      signed: '2025-03-04',
    }),
    underReview: true,
    reportTarget: { targetType: 'executive_action', targetKey: 'exec:ZZ:agreement_287g:county' },
  };

  it('an executive block parses with its summary, latest acts and path', () => {
    const block = {
      summary: [line('record.exec_summary', { signed: 12, vetoed: 2, year: 2025 })],
      latest: [ACT],
      total: 14,
      href: '/c/fixture-person/record/actions',
    };
    expect(record.PersonExecutiveSchema.parse(block)).toEqual(block);
    expect(
      record.PersonRecordSchema.parse({ ...PERSON_RECORD, executive: block }).executive,
    ).toEqual(block);
  });

  it('an executive block holds at most three latest acts', () => {
    const block = { summary: [], latest: [ACT, ACT, ACT, ACT], total: 4, href: '/x' };
    expect(record.PersonExecutiveSchema.safeParse(block).success).toBe(false);
  });

  it('an act without its line is refused', () => {
    const rest: Record<string, unknown> = { ...ACT };
    delete rest['line'];
    expect(record.ExecutiveActionRowSchema.safeParse(rest).success).toBe(false);
  });

  it('a vote read from the minutes carries its source line and quote', () => {
    const row = {
      ...VOTE_ROW,
      readFrom: 'minutes',
      sourceQuote: 'Motion carried 5-2.',
      sourceLine: line('record.from_minutes', { date: '2026-03-04' }),
    };
    expect(record.RecordVoteRowSchema.parse(row)).toEqual(row);
    const legistar = {
      ...VOTE_ROW,
      sourceLine: line('record.from_legistar', { body: 'Fixture Council' }),
    };
    expect(record.RecordVoteRowSchema.parse(legistar)).toEqual(legistar);
  });

  it('a seat or a period without its sentences is refused', () => {
    expect(
      record.CommitteeSeatViewSchema.safeParse({
        committeeKey: 'congress-committee:HSAG',
        scope: 'US',
        chamber: 'house',
        name: 'Fixture Committee',
        parent: null,
        role: 'member',
        roleAsWritten: null,
        side: null,
        rank: null,
        url: null,
        sources: [],
        conflict: false,
        checkedAt: '2026-11-01T06:43:00.000Z',
      }).success,
    ).toBe(false);
  });
});
