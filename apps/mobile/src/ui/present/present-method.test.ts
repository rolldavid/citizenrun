import { createI18n } from '@citizenrun/shared';
import type { MoneyMethod, RecordCoverage, Rubric } from '@citizenrun/shared';
import {
  CATEGORY_MIN,
  CLAIM_RULE_VERSION,
  COMPLETENESS_MIN_BP,
  CONTESTED_MIN_SHARE_BP,
  DIRECTION_LINE_MIN,
  SMALLEST_PASSING,
  WILSON_Z,
} from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import type { MethodTableProps } from '@/ui/components/method-table';

import {
  presentCountingTables,
  presentCoverage,
  presentMotionRules,
  presentRubricIssues,
  presentTopicFacts,
} from './present-method';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2027-03-15T17:00:00.000Z').now() };

const UNKNOWN = { text: null, about: false };

// Every topic, committee count, body and phrase here is invented.
type Topic = NonNullable<MoneyMethod['topics']>[number];
type Body = RecordCoverage['bodies'][number];
type Kind = Rubric['motionRules'][number]['kinds'][number];

const TOPIC: Topic = {
  issueId: 'climate',
  topicName: 'Fixture Topic A',
  subject: 'Fixture subject A: committees whose stated purpose is fixture program A.',
  scanTerms: ['fixture term one', 'fixture term two', 'fixture term three'],
  exclusions: ['fixture exclusion one', 'fixture exclusion two'],
  queued: 1_207,
  listed: 12,
  rejected: 9,
  equalTreatment: {
    committeesListed: 12,
    // Out of alphabetical order and out of the order of their counts.
    peopleNamedByParty: [
      { party: 'Republican', count: 18 },
      { party: 'Democratic', count: 31 },
      { party: 'Independent', count: 5 },
    ],
  },
};

// The twelve rows the page prints: 5 to 15 counted votes, and 20.
const SMALLEST = SMALLEST_PASSING.filter((row) => row.of <= 15 || row.of === 20).map((row) => ({
  of: row.of,
  for: row.for,
}));

const KINDS: readonly Kind[] = [
  {
    kind: 'passage',
    examples: ['On passage', 'On agreeing to the fixture resolution'],
    yesRelation: 'for_measure',
    counted: 'counted',
  },
  {
    kind: 'fast_track',
    examples: ['On motion to suspend the rules and pass'],
    yesRelation: 'for_measure',
    counted: 'counted_fast_track',
  },
  {
    kind: 'killing',
    examples: ['On motion to table the fixture measure'],
    yesRelation: 'stopped_measure',
    counted: 'listed',
  },
  {
    kind: 'procedure',
    examples: ['On ordering the previous question'],
    yesRelation: 'none',
    counted: 'not_listed',
  },
  { kind: 'nomination', examples: [], yesRelation: 'none', counted: 'out_of_scope' },
];

const RUBRIC: Rubric = {
  ruleVersion: CLAIM_RULE_VERSION,
  thresholds: {
    directionLineMin: DIRECTION_LINE_MIN,
    categoryMin: CATEGORY_MIN,
    contestedShareBp: CONTESTED_MIN_SHARE_BP,
    lopsidedBelowBp: CONTESTED_MIN_SHARE_BP,
    completenessBp: COMPLETENESS_MIN_BP,
    wilsonZ: WILSON_Z,
    smallestPassing: SMALLEST,
  },
  issues: [
    {
      issueId: 'healthcare',
      topicName: 'Fixture Topic B',
      version: 'v2',
      families: [
        {
          familyId: 'healthcare.fixture-outcome-b1',
          outcomeName: 'Fixture outcome B1',
          effectPhrase: 'expand fixture program B1',
          reversePhrase: 'end fixture program B1',
          exclusions: ['Fixture exclusion for B1', 'Fixture exclusion for B1, again'],
          country: 'ZZ',
          sort: 2,
        },
        {
          familyId: 'healthcare.fixture-outcome-b2',
          outcomeName: 'Fixture outcome B2',
          effectPhrase: 'expand fixture program B2',
          reversePhrase: 'end fixture program B2',
          exclusions: [],
          country: null,
          sort: 1,
        },
      ],
    },
    {
      issueId: 'climate',
      topicName: 'Fixture Topic A',
      version: 'v3',
      families: [],
    },
  ],
  motionRules: [
    { bodyKey: 'us-senate', bodyName: 'Fixture Senate', version: 'm2', kinds: [...KINDS] },
    { bodyKey: 'us-house', bodyName: 'Fixture House', version: 'm1', kinds: [...KINDS].reverse() },
  ],
  modelUse: { labelPasses: 2, stateScreen: true, ownWords: true },
};

function body(over: Partial<Body> & Pick<Body, 'bodyKey' | 'name' | 'scope'>): Body {
  return {
    tier: 'congress',
    coverage: 'votes',
    stage: 'listed',
    asOf: '2027-03-11',
    minutesUrl: null,
    reason: null,
    composition: null,
    asymmetry: null,
    ...over,
  };
}

const DIRECTED = body({
  bodyKey: 'us-house',
  name: 'Fixture House',
  scope: 'US',
  stage: 'directed',
  asOf: '2027-03-12',
  composition: {
    counted: 48,
    rBackedDOpposed: 17,
    dBackedROpposed: 14,
    both: 11,
    proceduralOnly: 6,
    sinceYear: 2025,
  },
  asymmetry: {
    asOf: '2027-03-10',
    byMajority: [
      { majority: 'neither', labels: 9, errors: 5, upheldDisputes: 6 },
      { majority: 'republican', labels: 1_240, errors: 6, upheldDisputes: 5 },
      { majority: 'democratic', labels: 37, errors: 7, upheldDisputes: 8 },
      { majority: 'both', labels: 22, errors: 5, upheldDisputes: 5 },
    ],
  },
});
const LISTED = body({ bodyKey: 'us-senate', name: 'Fixture Senate', scope: 'US' });
const STATE_BODY = body({
  bodyKey: 'nc-house',
  name: 'Fixture State House',
  tier: 'state',
  scope: 'NC',
  coverage: 'no_vote_data',
  stage: 'off',
  asOf: null,
  reason: 'The fixture chamber publishes no roll calls yet.',
  minutesUrl: 'https://fixture-chamber.example/minutes',
});
const UNKNOWN_SCOPE = body({
  bodyKey: 'zz-house',
  name: 'Fixture Other House',
  tier: 'state',
  scope: 'ZZ',
});

function texts(table: MethodTableProps, column: string): (string | null)[] {
  return table.rows.map((row) => row.cells[column]?.text ?? null);
}

describe('presentTopicFacts', () => {
  it('topic facts in order', () => {
    const facts = presentTopicFacts(TOPIC, t, ctx);
    expect(facts.rows.map((row) => row.label)).toEqual([
      'Subject',
      'Scan terms',
      'Exclusions',
      'In the queue',
      'Listed',
      'Not listed',
      'Committees listed',
    ]);
    expect(facts.rows.map((row) => row.value.text)).toEqual([
      TOPIC.subject,
      'fixture term one, fixture term two, and fixture term three',
      'fixture exclusion one and fixture exclusion two',
      '1,207',
      '12',
      '9',
      '12',
    ]);
    expect(facts.rows.every((row) => !row.value.about)).toBe(true);
    // The subject and the two lists are read as sentences; the counts are not.
    expect(facts.rows.map((row) => row.prose === true)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    // The people a list names, by party: one line per party, in words, in the order sent.
    expect(facts.people).toEqual({
      label: 'People named, by party',
      lines: ['Republican: 18', 'Democratic: 31', 'Independent: 5'],
    });

    // An empty exclusions list leaves its row out, and no party gives no people line.
    const bare = presentTopicFacts(
      {
        ...TOPIC,
        exclusions: [],
        equalTreatment: { committeesListed: 12, peopleNamedByParty: [] },
      },
      t,
      ctx,
    );
    expect(bare.rows.map((row) => row.label)).toEqual([
      'Subject',
      'Scan terms',
      'In the queue',
      'Listed',
      'Not listed',
      'Committees listed',
    ]);
    expect(bare.people).toBeNull();
  });

  it('show label is plural', () => {
    expect(presentTopicFacts({ ...TOPIC, listed: 1 }, t, ctx).showLabel).toBe(
      'Show the 1 listed committee',
    );
    expect(presentTopicFacts(TOPIC, t, ctx).showLabel).toBe('Show the 12 listed committees');
    expect(presentTopicFacts({ ...TOPIC, listed: 1_207 }, t, ctx).showLabel).toBe(
      'Show the 1,207 listed committees',
    );
    // A topic with no listed committee has nothing to show.
    expect(presentTopicFacts({ ...TOPIC, listed: 0 }, t, ctx).showLabel).toBeNull();
  });
});

describe('presentCountingTables', () => {
  it('counting tables from the rubric', () => {
    const tables = presentCountingTables(RUBRIC, t, ctx);
    const sentences = texts(tables.thresholds, 'rule');
    expect(tables.thresholds.caption).toBe('What counts as one vote');
    expect(tables.thresholds.columns).toEqual([{ id: 'rule', header: 'What counts as one vote' }]);
    expect(sentences).toEqual([
      `Direction lines from ${String(DIRECTION_LINE_MIN)} counted votes`,
      `A category from ${String(CATEGORY_MIN)} counted votes`,
      // A share is worded by the catalog's percent format, to one decimal place.
      `Contested from ${(CONTESTED_MIN_SHARE_BP / 100).toFixed(1)}% on the losing side`,
      `Complete vote data from ${(COMPLETENESS_MIN_BP / 100).toFixed(1)}% of roll calls linked`,
    ]);

    // Every threshold doubled in a copy: every sentence changes, so none holds a typed figure.
    const doubled = presentCountingTables(
      {
        ...RUBRIC,
        ruleVersion: 'fixture-version-2',
        thresholds: {
          ...RUBRIC.thresholds,
          directionLineMin: DIRECTION_LINE_MIN * 2,
          categoryMin: CATEGORY_MIN * 2,
          contestedShareBp: CONTESTED_MIN_SHARE_BP * 2,
          completenessBp: COMPLETENESS_MIN_BP / 2,
        },
      },
      t,
      ctx,
    );
    const after = texts(doubled.thresholds, 'rule');
    expect(after).toHaveLength(4);
    after.forEach((sentence, index) => {
      expect(sentence, String(index)).not.toBe(sentences[index]);
    });
    expect(after[0]).toBe(`Direction lines from ${String(DIRECTION_LINE_MIN * 2)} counted votes`);

    // The smallest passing counts: twelve rows, in the order sent, as they were sent.
    expect(tables.smallest.caption).toBe('Smallest count that passes');
    expect(tables.smallest.columns).toEqual([
      { id: 'counted', header: 'Counted votes', numeric: true },
      { id: 'smallest', header: 'Smallest count that passes', numeric: true },
    ]);
    expect(tables.smallest.rows).toHaveLength(12);
    expect(texts(tables.smallest, 'counted')).toEqual(SMALLEST.map((row) => String(row.of)));
    expect(texts(tables.smallest, 'smallest')).toEqual(SMALLEST.map((row) => String(row.for)));
    const reversed = presentCountingTables(
      {
        ...RUBRIC,
        thresholds: { ...RUBRIC.thresholds, smallestPassing: [...SMALLEST].reverse() },
      },
      t,
      ctx,
    );
    expect(texts(reversed.smallest, 'counted')).toEqual(
      [...SMALLEST].reverse().map((row) => String(row.of)),
    );

    expect(tables.version).toBe(`Rule version ${CLAIM_RULE_VERSION}`);
    expect(doubled.version).toBe('Rule version fixture-version-2');
    expect(tables.thresholds.testID).not.toBe(tables.smallest.testID);
  });
});

describe('presentRubricIssues', () => {
  it('families in the order sent, with only the rows that were sent', () => {
    const issues = presentRubricIssues(RUBRIC, t);
    // The issues and their families stand as sent: not by name, and not by their sort number.
    expect(issues.map((issue) => issue.topic)).toEqual(['Fixture Topic B', 'Fixture Topic A']);
    expect(issues.map((issue) => issue.version)).toEqual(['Version v2', 'Version v3']);
    const [first, second] = issues[0]?.families ?? [];
    expect(first?.rows).toEqual([
      { label: 'Outcome', value: { text: 'Fixture outcome B1', about: false }, prose: true },
      {
        label: 'Counted as advancing: measures that would',
        value: { text: 'expand fixture program B1', about: false },
        prose: true,
      },
      {
        label: 'Counted as reversing: measures that would',
        value: { text: 'end fixture program B1', about: false },
        prose: true,
      },
      {
        label: 'Not included',
        value: {
          text: 'Fixture exclusion for B1 and Fixture exclusion for B1, again',
          about: false,
        },
        prose: true,
      },
      { label: 'Country', value: { text: 'ZZ', about: false } },
    ]);
    // No exclusion and no country: neither row.
    expect(second?.rows.map((row) => row.label)).toEqual([
      'Outcome',
      'Counted as advancing: measures that would',
      'Counted as reversing: measures that would',
    ]);
    expect(issues[1]?.families).toEqual([]);
    expect(presentRubricIssues({ ...RUBRIC, issues: [] }, t)).toEqual([]);
  });
});

describe('presentMotionRules', () => {
  it('motion rows', () => {
    const bodies = presentMotionRules(RUBRIC, t);
    expect(bodies.map((each) => each.title)).toEqual(['Fixture Senate', 'Fixture House']);
    expect(bodies.map((each) => each.version)).toEqual(['Version m2', 'Version m1']);
    const [senate, house] = bodies;
    if (senate === undefined || house === undefined) {
      throw new Error('a body is missing');
    }
    expect(senate.table.caption).toBe('Fixture Senate');
    expect(senate.table.columns.map((column) => column.header)).toEqual([
      'Kind',
      'Examples',
      'A yes vote',
      'Treated as',
    ]);
    // Everything beside the kind is words, and a phone draws them as sentences.
    expect(senate.table.columns.map((column) => column.prose === true)).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(texts(senate.table, 'kind')).toEqual([
      'Passage',
      'Fast-track motion',
      'Motion that ends the measure',
      'Procedure',
      'Nomination',
    ]);
    // Each way a vote is treated has its own words.
    expect(texts(senate.table, 'treated')).toEqual([
      'Counted',
      'Counted, with the motion named',
      'Listed, not counted',
      'Not listed',
      'Out of scope',
    ]);
    expect(texts(senate.table, 'yes')).toEqual([
      'A yes vote is for the measure',
      'A yes vote is for the measure',
      'A yes vote stops the measure',
      'No relation to the measure',
      'No relation to the measure',
    ]);
    // The examples are printed as written; a kind sent with none says so with the unknown tag.
    expect(texts(senate.table, 'examples')).toEqual([
      'On passage and On agreeing to the fixture resolution',
      'On motion to suspend the rules and pass',
      'On motion to table the fixture measure',
      'On ordering the previous question',
      null,
    ]);
    // The kinds stand in the order sent, body by body.
    expect(texts(house.table, 'kind')).toEqual([...texts(senate.table, 'kind')].reverse());
    expect(house.table.testID).not.toBe(senate.table.testID);

    // A value this build does not know is drawn as it was sent.
    const newer = presentMotionRules(
      {
        ...RUBRIC,
        motionRules: [
          {
            bodyKey: 'us-house',
            bodyName: 'Fixture House',
            version: 'm9',
            kinds: [{ ...KINDS[0], counted: 'fixture_newer_value' } as unknown as Kind],
          },
        ],
      },
      t,
    );
    expect(texts(newer[0]?.table ?? senate.table, 'treated')).toEqual(['fixture_newer_value']);
    expect(presentMotionRules({ ...RUBRIC, motionRules: [] }, t)).toEqual([]);
  });
});

describe('presentCoverage', () => {
  it('coverage by scope', () => {
    const groups = presentCoverage(
      { bodies: [DIRECTED, STATE_BODY, UNKNOWN_SCOPE, LISTED] },
      t,
      ctx,
    );
    // One group per scope in the order the scopes first appear: Congress, a state by its name, and
    // a scope this build does not know as it was sent.
    expect(groups.map((group) => group.caption)).toEqual(['Congress', 'North Carolina', 'ZZ']);
    expect(groups.map((group) => group.table.caption)).toEqual([
      'Congress',
      'North Carolina',
      'ZZ',
    ]);
    expect(groups.map((group) => group.table.testID)).toEqual([
      'method.coverage-0',
      'method.coverage-1',
      'method.coverage-2',
    ]);
    // A body sent between two of another scope joins its own group; the order inside a group is
    // the order sent.
    expect(texts(groups[0]?.table ?? DIRECTED_TABLE, 'body')).toEqual([
      'Fixture House',
      'Fixture Senate',
    ]);
    expect(groups[0]?.table.columns.map((column) => column.header)).toEqual([
      'Body',
      'Coverage',
      'Shows',
      'As of',
    ]);
    expect(groups[0]?.table.rows[0]?.cells).toEqual({
      body: { text: 'Fixture House', about: false },
      coverage: { text: 'Recorded votes', about: false },
      shows: { text: 'Votes and counts', about: false },
      asOf: { text: 'Friday, March 12, 2027', about: false },
    });
    expect(texts(groups[0]?.table ?? DIRECTED_TABLE, 'shows')).toEqual([
      'Votes and counts',
      'Votes, tags and quotes',
    ]);
    expect(groups[1]?.table.rows[0]?.cells.coverage).toEqual({
      text: 'No vote data yet',
      about: false,
    });
    expect(groups[1]?.table.rows[0]?.cells.shows).toEqual({ text: 'Not shown yet', about: false });
    // A reason and a minutes page stand under their own scope, and only where they were sent.
    expect(groups[1]?.reasons).toEqual([
      {
        label: 'Fixture State House',
        value: { text: 'The fixture chamber publishes no roll calls yet.', about: false },
        prose: true,
      },
    ]);
    expect(groups[1]?.minutes).toEqual([
      { label: 'Minutes page', url: 'https://fixture-chamber.example/minutes' },
    ]);
    expect(groups[0]?.reasons).toEqual([]);
    expect(groups[0]?.minutes).toEqual([]);
    expect(presentCoverage({ bodies: [] }, t, ctx)).toEqual([]);
  });

  it('composition only for directed bodies', () => {
    const [congress] = presentCoverage({ bodies: [DIRECTED, LISTED] }, t, ctx);
    // A body whose votes are listed and not counted has no composition and no table of checks.
    expect(congress?.directed).toHaveLength(1);
    expect(congress?.directed[0]?.name).toBe('Fixture House');
    expect(congress?.directed[0]?.lines).toEqual([
      'Of the 48 measures counted in the Fixture House since 2025, 17 were backed by most Republicans and opposed by most Democrats, 14 the reverse, and 11 had majorities of both.',
      '6 measures decided only on procedural votes are listed, not counted.',
    ]);
    expect(congress?.directed[0]?.asOf).toEqual({
      label: 'As of',
      value: { text: 'Wednesday, March 10, 2027', about: false },
    });

    // No counted measure: no composition sentence. One procedural measure: the singular sentence.
    const composition = DIRECTED.composition;
    if (composition === null) {
      throw new Error('the fixture has no composition');
    }
    const [none] = presentCoverage(
      { bodies: [{ ...DIRECTED, composition: { ...composition, counted: 0, proceduralOnly: 1 } }] },
      t,
      ctx,
    );
    expect(none?.directed[0]?.lines).toEqual([
      '1 measure decided only on procedural votes is listed, not counted.',
    ]);
    const [neither] = presentCoverage(
      { bodies: [{ ...DIRECTED, composition: { ...composition, counted: 0, proceduralOnly: 0 } }] },
      t,
      ctx,
    );
    expect(neither?.directed[0]?.lines).toEqual([]);
    // A counted body sent with no numbers yet: its name, and nothing made up for it.
    const [bare] = presentCoverage(
      { bodies: [{ ...DIRECTED, composition: null, asymmetry: null }] },
      t,
      ctx,
    );
    expect(bare?.directed).toEqual([
      { name: 'Fixture House', lines: [], asOf: null, asymmetry: null },
    ]);
  });

  it('asymmetry keeps neither', () => {
    const [congress] = presentCoverage({ bodies: [DIRECTED, LISTED] }, t, ctx);
    const table = congress?.directed[0]?.asymmetry;
    if (table === null || table === undefined) {
      throw new Error('the directed body has no table');
    }
    // Named by its body, with one row per majority in the order sent, "neither" among them.
    expect(table.caption).toBe('Fixture House');
    expect(table.testID).toBe('method.asymmetry-0');
    expect(table.columns).toEqual([
      { id: 'majority', header: 'Majority that backed the measure' },
      { id: 'labels', header: 'Labels checked', numeric: true },
      { id: 'errors', header: 'Errors found', numeric: true },
      { id: 'upheld', header: 'Upheld reports', numeric: true },
    ]);
    expect(texts(table, 'majority')).toEqual([
      "Neither party's majority",
      'Most Republicans',
      'Most Democrats',
      'Majorities of both',
    ]);
    expect(texts(table, 'labels')).toEqual(['9', '1,240', '37', '22']);
    expect(texts(table, 'errors')).toEqual(['5', '6', '7', '5']);
    expect(texts(table, 'upheld')).toEqual(['6', '5', '8', '5']);

    // The tables are numbered down the page, across the scopes.
    const groups = presentCoverage(
      {
        bodies: [
          DIRECTED,
          { ...DIRECTED, bodyKey: 'nc-house', name: 'Fixture State House', scope: 'NC' },
        ],
      },
      t,
      ctx,
    );
    expect(groups.map((group) => group.directed[0]?.asymmetry?.testID)).toEqual([
      'method.asymmetry-0',
      'method.asymmetry-1',
    ]);
  });

  it('unknown as of', () => {
    const [state] = presentCoverage({ bodies: [STATE_BODY] }, t, ctx);
    // A day nobody sent is the unknown tag: never a blank and never a zero.
    expect(state?.table.rows[0]?.cells.asOf).toEqual(UNKNOWN);
  });

  it('nothing sorted', () => {
    const names = ['Fixture M Chamber', 'Fixture Z Chamber', 'Fixture A Chamber'];
    const [group] = presentCoverage(
      {
        bodies: names.map((name, index) =>
          body({ bodyKey: `us-fixture-${String(index)}`, name, scope: 'US', stage: 'directed' }),
        ),
      },
      t,
      ctx,
    );
    expect(texts(group?.table ?? DIRECTED_TABLE, 'body')).toEqual(names);
    expect(group?.directed.map((each) => each.name)).toEqual(names);
  });
});

/** A table that stands in where a group the test asserts on is missing; the assertion then fails. */
const DIRECTED_TABLE: MethodTableProps = { caption: '', columns: [], rows: [], testID: '' };
