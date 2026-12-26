import type { MeasureDetail, PersonVoteRow, RecordVoteRow } from '@citizenrun/shared';

import {
  DANA,
  FX_MEASURE_101,
  FX_MEASURE_102,
  FX_MEASURE_103,
  FX_MEASURE_104,
  FX_MEASURE_105,
  FX_MEASURE_106,
  FX_MEASURE_107,
  FX_MEASURE_108,
  FX_MEASURE_109,
  FX_VOTE_101,
  FX_VOTE_102,
  FX_VOTE_103,
  FX_VOTE_104,
  FX_VOTE_105,
  FX_VOTE_106,
  FX_VOTE_107,
  FX_VOTE_108,
  FX_VOTE_109,
  SENATE,
  TOPIC_A,
  line,
  measureSlugOf,
} from './record-fixture-builders';
import type { FixtureBody, FixturePerson, FixtureTopic } from './record-fixture-builders';

// Builders for the votes screen's and the measure page's fixtures, so each fixture states only what
// differs. Every person, body, measure and roll call is invented (state ZZ); no person is named in a
// roll call, and party names are the display forms the server sends for its stored keys.

const MEASURE_KEYS: Readonly<Record<number, string>> = {
  101: FX_MEASURE_101,
  102: FX_MEASURE_102,
  103: FX_MEASURE_103,
  104: FX_MEASURE_104,
  105: FX_MEASURE_105,
  106: FX_MEASURE_106,
  107: FX_MEASURE_107,
  108: FX_MEASURE_108,
  109: FX_MEASURE_109,
};
const ROLL_CALL_KEYS: Readonly<Record<number, string>> = {
  101: FX_VOTE_101,
  102: FX_VOTE_102,
  103: FX_VOTE_103,
  104: FX_VOTE_104,
  105: FX_VOTE_105,
  106: FX_VOTE_106,
  107: FX_VOTE_107,
  108: FX_VOTE_108,
  109: FX_VOTE_109,
};

/** The key of measure ZZ n: ZZ 101 to ZZ 109 are the record fixtures' own; the rest follow their form. */
export function measureKeyOf(n: number): string {
  return MEASURE_KEYS[n] ?? `openstates:ocd-bill/00000000-0000-4000-8000-00000000b${String(n)}`;
}

/** The key of the roll call on measure ZZ n, in the same form. */
export function rollCallKeyOf(n: number): string {
  return ROLL_CALL_KEYS[n] ?? `openstates:ocd-vote/00000000-0000-4000-8000-00000000c${String(n)}`;
}

/** The title of measure ZZ n, as written: data, not catalog text. */
export function measureTitleOf(n: number): string {
  return `An act concerning fixture program ${String(n)}`;
}

/** The invented legislature's site, the official record of every roll call and measure here. */
const OFFICIAL_HOST = 'legislature.example.org';

/** The day that is `back` days before the newest roll call of the fixtures, as YYYY-MM-DD. */
export function dayBefore(back: number): string {
  const day = new Date(Date.UTC(2025, 5, 12) - back * 86_400_000);
  return day.toISOString().slice(0, 10);
}

/** The words of the provision that put a measure under its topic. */
export function provisionQuote(t: FixtureTopic = TOPIC_A): string {
  return `The department shall ${t.reverse} on the first day of the next fiscal year.`;
}

/** The two parties' tallies of a roll call whose yes and no are given. */
export function partyTallies(yes: number, no: number): NonNullable<RecordVoteRow['partyTallies']> {
  const yesD = Math.ceil(yes / 2);
  const noD = Math.floor(no / 2);
  return [
    { party: 'Democratic', yes: yesD, no: noD },
    { party: 'Republican', yes: yes - yesD, no: no - noD },
  ];
}

type VoteRowInput = Partial<Omit<RecordVoteRow, 'label'>> & {
  /** The measure's number: ZZ n. */
  n?: number;
  person?: FixturePerson;
  body?: FixtureBody;
  topic?: FixtureTopic;
  /** The row's label; left out, an audited label of the topic with its effect line. */
  label?: RecordVoteRow['label'];
};

/**
 * One row of a topic's receipts: the person's yes on a passage roll call of ZZ n in a directed
 * senate, counted, with an audited label and both report targets, unless stated.
 */
export function voteRow(o: VoteRowInput = {}): RecordVoteRow {
  const { n = 101, person = DANA, body: b = SENATE, topic: t = TOPIC_A, ...rest } = o;
  const rollCallKey = rest.rollCallKey ?? rollCallKeyOf(n);
  const measureKey = rest.measure?.key ?? measureKeyOf(n);
  const label =
    rest.label === undefined
      ? {
          status: 'audited' as const,
          issueId: t.issueId,
          familyId: t.familyId,
          quote: provisionQuote(t),
          quoteSource: 'Section 2 of the introduced text',
          method: 'two_pass' as const,
          confidence: 'medium' as const,
          effect: line('record.effect', { phrase: t.reverse }),
        }
      : rest.label;
  const tallies = rest.tallies ?? { yes: 27, no: 22, present: 0, notVoting: 1 };
  return {
    rollCallKey,
    reportTargets:
      label === null
        ? [{ targetType: 'member_vote', targetKey: `${rollCallKey}|${person.key}` }]
        : [
            { targetType: 'member_vote', targetKey: `${rollCallKey}|${person.key}` },
            { targetType: 'measure_label', targetKey: measureKey },
          ],
    bodyKey: b.key,
    bodyName: b.name,
    date: dayBefore(0),
    measure: {
      key: measureKey,
      slug: measureSlugOf(n),
      identifier: `ZZ ${String(n)}`,
      title: measureTitleOf(n),
    },
    motion: 'On final passage',
    kind: 'passage',
    plainWords: null,
    option: 'yes',
    voteBasis: 'named',
    tallyBasis: 'named',
    tallies,
    partyTallies: partyTallies(tallies.yes, tallies.no),
    result: 'Passed',
    contest: 'contested',
    counted: true,
    notCountedReason: null,
    group: 'votes',
    textChanged: false,
    localLine: null,
    underReview: false,
    links: [
      {
        kind: 'roll_call',
        url: `https://${OFFICIAL_HOST}/votes/${String(n)}`,
        host: OFFICIAL_HOST,
      },
      {
        kind: 'measure',
        url: `https://${OFFICIAL_HOST}/bills/zz-${String(n)}`,
        host: OFFICIAL_HOST,
      },
    ],
    readFrom: 'structured',
    sourceQuote: null,
    sourceLine: null,
    itemUrl: `/c/${person.slug}/record/${t.issueId}?vote=${encodeURIComponent(rollCallKey)}`,
    ...rest,
    label,
  };
}

/** A row of all of a person's votes under its topic: the same row, with the topic's name. */
export function votedOnTopic(o: VoteRowInput = {}): PersonVoteRow {
  const { topic: t = TOPIC_A } = o;
  return { ...voteRow(o), topic: { issueId: t.issueId, name: t.name } };
}

/** A row of all of a person's votes with no topic: no label, no effect and no counted flag. */
export function votedWithNoTopic(o: VoteRowInput = {}): PersonVoteRow {
  const { person = DANA } = o;
  const row = voteRow({ counted: null, ...o, label: null });
  return {
    ...row,
    topic: null,
    itemUrl: `/c/${person.slug}/record/votes?vote=${encodeURIComponent(row.rollCallKey)}`,
  };
}

type RollCall = MeasureDetail['rollCalls'][number];

/** One roll call of a measure page: passage of ZZ n's introduced text, counted, unless stated. */
export function rollCall(o: Partial<RollCall> & { n?: number } = {}): RollCall {
  const { n = 101, ...rest } = o;
  const tallies = rest.tallies ?? { yes: 27, no: 22, present: 0, notVoting: 1 };
  return {
    key: rollCallKeyOf(n),
    date: dayBefore(0),
    motion: 'On final passage',
    kind: 'passage',
    plainWords: null,
    contest: 'contested',
    tallyBasis: 'named',
    tallies,
    partyTallies: partyTallies(tallies.yes, tallies.no),
    result: 'Passed',
    versionCode: 'ih',
    counted: true,
    notCountedReason: null,
    textChanged: false,
    links: [
      {
        kind: 'roll_call',
        url: `https://${OFFICIAL_HOST}/votes/${String(n)}`,
        host: OFFICIAL_HOST,
      },
    ],
    readFrom: 'structured',
    sourceQuote: null,
    ...rest,
  };
}

type MeasureLabel = MeasureDetail['labels'][number];

/** One label of measure ZZ n: an audited, clean, whole-text label of the topic, with its effect. */
export function measureLabel(
  o: Partial<MeasureLabel> & { n?: number; topic?: FixtureTopic } = {},
): MeasureLabel {
  const { n = 101, topic: t = TOPIC_A, ...rest } = o;
  return {
    versionCode: 'ih',
    issueId: t.issueId,
    topicName: t.name,
    familyId: t.familyId,
    country: null,
    clean: 'clean',
    cleanQuote: null,
    quote: provisionQuote(t),
    quoteSource: 'Section 2 of the introduced text',
    method: 'two_pass',
    status: 'audited',
    rubricVersion: '1',
    model: 'fixture-model-1',
    checkedAt: '2026-10-30T12:00:00.000Z',
    effect: line('record.effect', { phrase: t.reverse }),
    underReview: false,
    reportTarget: { targetType: 'measure_label', targetKey: measureKeyOf(n) },
    ...rest,
  };
}

type MeasureVersion = MeasureDetail['versions'][number];

/** One text version of measure ZZ n: the introduced text, read whole, unless stated. */
export function measureVersion(o: Partial<MeasureVersion> & { n?: number } = {}): MeasureVersion {
  const { n = 101, ...rest } = o;
  const code = rest.code ?? 'ih';
  return {
    code,
    date: dayBefore(60),
    textBasis: 'whole',
    sourceUrl: `https://${OFFICIAL_HOST}/bills/zz-${String(n)}/text/${code}`,
    ...rest,
  };
}

/** Measure ZZ n of the directed senate: one version, one label, one roll call, no change, unless stated. */
export function measureDetail(o: Partial<MeasureDetail> & { n?: number } = {}): MeasureDetail {
  const { n = 101, ...rest } = o;
  const slug = measureSlugOf(n);
  return {
    key: measureKeyOf(n),
    slug,
    identifier: `ZZ ${String(n)}`,
    title: measureTitleOf(n),
    bodyKey: SENATE.key,
    bodyName: SENATE.name,
    session: '2025 Regular Session',
    sourceUrl: `https://${OFFICIAL_HOST}/bills/zz-${String(n)}`,
    stage: 'directed',
    versions: [measureVersion({ n })],
    labels: [measureLabel({ n })],
    rollCalls: [rollCall({ n })],
    changes: [],
    itemUrl: `/measures/${slug}`,
    ...rest,
  };
}
