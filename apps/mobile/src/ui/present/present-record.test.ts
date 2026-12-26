import { createI18n } from '@citizenrun/shared';
import type {
  AttendancePeriod,
  CommitteeSeatView,
  ExecutiveActionRow,
  FamilyClaim,
  PersonDocument,
  PersonExecutive,
  PersonQuote,
  PersonRecord,
  PersonReply,
  RecordBodyView,
  RecordTopic,
  RecordVoteRow,
  ReportTarget,
  TopicMoneyLine,
} from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import type { FamilyLinesProps } from '@/ui/components/family-lines';
import type { LargerBillsProps } from '@/ui/components/larger-bills';
import type { MoneyRowProps } from '@/ui/components/money-row';
import type { MoneyRowDetailProps } from '@/ui/components/money-row-detail';
import type { OwnWordsProps } from '@/ui/components/own-words';
import type { PartyTalliesProps } from '@/ui/components/party-tallies';
import type { ReplyBlockProps } from '@/ui/components/reply-block';
import type { VoteRowProps } from '@/ui/components/vote-row';
import type { VoteRowDetailProps } from '@/ui/components/vote-row-detail';

import type { ReportControl } from './present-funding';
import {
  presentAttendance,
  presentCommitteeList,
  presentDocumentRow,
  presentDocuments,
  presentExecActionRow,
  presentExecutive,
  presentFamilyLines,
  presentOwnWords,
  presentRecordLens,
  presentRecordPointer,
  presentRecordSection,
  presentRecordService,
  presentRecordTopic,
  presentReplyBlock,
  presentTopicMoneyLine,
  presentVoteRow,
  presentVoteRowDetail,
} from './present-record';
import { RECORD_SECTION_TEST_IDS } from './record-section-ids';
import type { RecordTopicBind } from './present-record';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every measure, body, party, person and program here is invented.
const EFFECT = 'expand fixture program A';
const REVERSE = 'end fixture program A';
const OUTCOME = 'fixture program A';
const SUPPORT = '/support';
const MEASURE_HREF = '/measures/zz-2025-zz-101-0a1b2c3d';

const LABEL = {
  status: 'tagged',
  issueId: 'fixture-topic-a',
  familyId: 'fixture-family-a',
  quote: 'This act extends fixture program A to every county of State ZZ.',
  quoteSource: 'ZZ 101, section 2',
  method: 'two_pass',
  confidence: 'medium',
  effect: line('record.effect', { phrase: EFFECT }),
} as const satisfies NonNullable<RecordVoteRow['label']>;

/** A vote on passage in a body whose votes are counted, changed by `over`. */
function voteRow(over: Partial<RecordVoteRow> = {}): RecordVoteRow {
  return {
    rollCallKey: 'openstates:zz:2025:senate:101',
    reportTargets: [
      { targetType: 'member_vote', targetKey: 'fixture-vote-key' },
      { targetType: 'measure_label', targetKey: 'fixture-label-key' },
    ],
    bodyKey: 'zz-senate',
    bodyName: 'Fixture Senate',
    date: '2026-03-03',
    measure: {
      key: 'openstates:zz:2025:zz-101',
      slug: 'zz-2025-zz-101-0a1b2c3d',
      identifier: 'ZZ 101',
      title: 'Fixture Roads Act',
    },
    motion: 'On passage',
    kind: 'passage',
    plainWords: null,
    option: 'yes',
    voteBasis: 'named',
    tallyBasis: 'named',
    tallies: { yes: 31, no: 18, present: 2, notVoting: 3 },
    partyTallies: [
      { party: 'Fixture Party A', yes: 12, no: 194 },
      { party: 'Fixture Party B', yes: 214, no: 2 },
    ],
    result: 'Passed',
    contest: 'contested',
    label: LABEL,
    counted: true,
    notCountedReason: null,
    group: 'votes',
    textChanged: false,
    localLine: null,
    underReview: false,
    links: [
      {
        kind: 'roll_call',
        url: 'https://clerk.example.org/votes/2026/101',
        host: 'clerk.example.org',
      },
      { kind: 'measure', url: 'https://clerk.example.org/bills/101', host: 'clerk.example.org' },
    ],
    readFrom: 'structured',
    sourceQuote: null,
    sourceLine: null,
    itemUrl: 'https://app.example.org/c/dana-fixture/record/fixture-topic-a?vote=101',
    ...over,
  };
}

function rowBind(over: Partial<Parameters<typeof presentVoteRow>[3]> = {}) {
  return { onOpenReceipt: vi.fn<() => void>(), focused: false, testID: 'record.vote-0', ...over };
}

function detailBind(over: Partial<Parameters<typeof presentVoteRowDetail>[3]> = {}) {
  return {
    open: true,
    onClose: vi.fn<() => void>(),
    onOpenLink: vi.fn<(url: string) => void>(),
    measureHref: MEASURE_HREF,
    reports: {
      vote: { label: 'Report a problem', onPress: vi.fn<() => void>() },
      label: { label: 'Report a problem', onPress: vi.fn<() => void>() },
    } as { vote: ReportControl; label: ReportControl },
    signedIn: true,
    supportHref: SUPPORT,
    share: { label: 'Copy link', onPress: vi.fn<() => void>() },
    testID: 'record.vote-detail',
    ...over,
  };
}

const FAMILY_LINES: readonly RenderedLine[] = [
  line('record.direction_line', {
    x: 7,
    count: 9,
    phrase: EFFECT,
    firstYear: 2023,
    lastYear: 2026,
    body: 'Fixture Senate',
  }),
  line('record.body_line', { body: 'Fixture Senate', j: 6, count: 9 }),
  line('record.side_line', { k: 7, count: 9, outcome: OUTCOME }),
];

/** One family of a person in one body, changed by `over`. */
function claim(over: Partial<FamilyClaim> = {}): FamilyClaim {
  return {
    claimKey: 'fixture-claim-key',
    reportTarget: { targetType: 'claim', targetKey: 'fixture-claim-key' },
    bodyKey: 'zz-senate',
    familyId: 'fixture-family-a',
    kind: 'votes',
    outcomeName: OUTCOME,
    effectPhrase: EFFECT,
    reversePhrase: REVERSE,
    advances: { for: 7, of: 9 },
    reverses: { for: 0, of: 0 },
    kSide: 7,
    mCounted: 9,
    notVoting: 0,
    fastTrack: { advances: 0, reverses: 0 },
    bodyPassed: { advances: 6, reverses: 0 },
    category: null,
    years: { from: 2023, to: 2026 },
    heldCount: 0,
    ruleVersion: 'fixture-rule-1',
    rubricVersion: 'fixture-rubric-1',
    lines: [...FAMILY_LINES],
    sideRule: line('record.side_rule', { effect: EFFECT, reverse: REVERSE }),
    ...over,
  };
}

function quote(over: Partial<PersonQuote> = {}): PersonQuote {
  return {
    id: '01890000-0000-7000-8000-0000000000e1',
    issueId: 'fixture-topic-a',
    topicName: 'Fixture topic A',
    quote: 'I will keep fixture program A open.',
    sourceKind: 'campaign_site',
    sourceUrl: 'https://campaign.example.org/priorities',
    sourceDomain: 'campaign.example.org',
    pageDate: '2026-03-03',
    checkedOn: '2026-11-27',
    current: true,
    line: line('record.has_said', {
      quote: 'I will keep fixture program A open.',
      source: 'campaign.example.org',
      date: '2026-03-03',
    }),
    underReview: false,
    itemUrl: 'https://app.example.org/c/dana-fixture/record?quote=e1',
    reportTarget: { targetType: 'person_quote', targetKey: 'fixture-quote-key' },
    ...over,
  };
}

/** A line as a newer server may send it: a template this build has no words for. */
function unworded(template: string): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

/** Every string of a catalog branch, replaced by `marker`. */
function marked(branch: unknown, marker: string): unknown {
  if (typeof branch === 'string') {
    return marker;
  }
  if (typeof branch !== 'object' || branch === null) {
    return branch;
  }
  return Object.fromEntries(
    Object.entries(branch).map(([key, value]) => [key, marked(value, marker)]),
  );
}

describe('presentVoteRow', () => {
  it('a row carries what its roll call was on, then the vote', () => {
    const bind = rowBind();
    const { props, dropped } = presentVoteRow(voteRow(), t, ctx, bind);
    expect(dropped).toBe(0);
    expect(props).toEqual({
      measure: 'ZZ 101 "Fixture Roads Act"',
      meta: 'Tuesday, March 3, 2026 · Fixture Senate',
      motion: 'Motion: On passage',
      plainWords: null,
      vote: 'Voted yes',
      tally: '31 yes, 18 no. Result: Passed.',
      resultUnknown: null,
      partyTallies: { text: 'Fixture Party A 12 yes, 194 no; Fixture Party B 214 yes, 2 no' },
      markers: [],
      effect: 'A measure that would expand fixture program A.',
      counted: 'Counted under our rules.',
      provisionQuote: null,
      receipt: {
        label: 'Official record · clerk.example.org',
        // The spoken name holds the words the row shows.
        accessibilityLabel: 'Official record · clerk.example.org',
        onPress: bind.onOpenReceipt,
      },
      underReview: null,
      focused: false,
      testID: 'record.vote-0',
    });
    // The counts of those present and of those not voting are never printed.
    expect(JSON.stringify(props)).not.toMatch(/present|not voting/i);
    expect(presentVoteRow(voteRow(), t, ctx, rowBind({ focused: true })).props.focused).toBe(true);
  });

  it('every option has its words, and not voting is shown as recorded', () => {
    const said = (
      ['yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting'] as const
    ).map((option) => presentVoteRow(voteRow({ option }), t, ctx, rowBind()).props.vote);
    expect(said).toEqual([
      'Voted yes',
      'Voted no',
      'Voted present',
      'Abstained',
      'Absent',
      'Excused',
      'Did not vote',
    ]);
    // A row with no official roll-call page still opens its detail.
    const bare = presentVoteRow(voteRow({ links: [] }), t, ctx, rowBind()).props;
    expect(bare.receipt?.label).toBe('Sources for this vote');
    expect(bare.receipt?.accessibilityLabel).toBe('Sources for this vote');
  });

  it("a receipt row's spoken name holds the words it shows", () => {
    // With an official page the row shows where the record is, and is named by the same words.
    const linked = presentVoteRow(voteRow(), t, ctx, rowBind()).props.receipt;
    expect(linked?.label).toBe('Official record · clerk.example.org');
    expect(linked?.accessibilityLabel).toContain(linked?.label ?? '');
    // With none it shows the words that open its sources, and is named by them.
    const bare = presentVoteRow(voteRow({ links: [] }), t, ctx, rowBind()).props.receipt;
    expect(bare?.accessibilityLabel).toContain(bare?.label ?? '');
  });

  it('party tallies joined in order', () => {
    const { props } = presentVoteRow(voteRow(), t, ctx, rowBind());
    expect(props.partyTallies).toEqual({
      text: 'Fixture Party A 12 yes, 194 no; Fixture Party B 214 yes, 2 no',
    });
    // The order is the one sent: nothing is sorted by name or by count.
    const turned = voteRow({
      partyTallies: [
        { party: 'Fixture Party B', yes: 214, no: 2 },
        { party: 'Fixture Party A', yes: 12, no: 194 },
      ],
    });
    expect(presentVoteRow(turned, t, ctx, rowBind()).props.partyTallies?.text).toBe(
      'Fixture Party B 214 yes, 2 no; Fixture Party A 12 yes, 194 no',
    );
    // Where no party count is sent, no party line is drawn.
    expect(
      presentVoteRow(voteRow({ partyTallies: null }), t, ctx, rowBind()).props.partyTallies,
    ).toBeNull();
    expect(
      presentVoteRow(voteRow({ partyTallies: [] }), t, ctx, rowBind()).props.partyTallies,
    ).toBeNull();
  });

  it('lopsided and text-changed markers in that order', () => {
    const markers = (over: Partial<RecordVoteRow>): readonly string[] =>
      presentVoteRow(voteRow(over), t, ctx, rowBind()).props.markers;
    expect(markers({ contest: 'lopsided', textChanged: true })).toEqual([
      'Lopsided vote',
      'The text changed after this vote.',
    ]);
    expect(markers({ contest: 'lopsided' })).toEqual(['Lopsided vote']);
    expect(markers({ textChanged: true })).toEqual(['The text changed after this vote.']);
    expect(markers({})).toEqual([]);
    // A unanimous vote has no marker of its own.
    expect(markers({ contest: 'unanimous' })).toEqual([]);
  });

  it('counted lines', () => {
    const counted = (over: Partial<RecordVoteRow>): string | null =>
      presentVoteRow(voteRow(over), t, ctx, rowBind()).props.counted;
    expect(counted({ counted: true })).toBe('Counted under our rules.');
    expect(counted({ counted: false, notCountedReason: 'not_contested' })).toBe(
      'Listed, not counted: fewer than 10% voted on the losing side.',
    );
    expect(counted({ counted: false, notCountedReason: 'motion_kind' })).toBe(
      'Listed, not counted: this kind of motion is never counted.',
    );
    expect(counted({ counted: false, notCountedReason: 'mixed' })).toBe(
      'Listed, not counted: this measure carries other provisions.',
    );
    expect(counted({ counted: null })).toBeNull();
    // A vote that is not counted for a reason that was not sent says nothing rather than guess.
    expect(counted({ counted: false, notCountedReason: null })).toBeNull();
  });

  it('listed rows carry no effect', () => {
    // A body whose votes are listed sends no effect, no counted flag and no reason.
    const listed = voteRow({
      label: { ...LABEL, effect: null },
      counted: null,
      notCountedReason: null,
    });
    const { props, dropped } = presentVoteRow(listed, t, ctx, rowBind());
    expect(props.effect).toBeNull();
    expect(props.counted).toBeNull();
    expect(dropped).toBe(0);
    // The vote and the roll call are shown all the same.
    expect(props.vote).toBe('Voted yes');
    expect(props.tally).toBe('31 yes, 18 no. Result: Passed.');
    // A row with no label has no effect either.
    expect(presentVoteRow(voteRow({ label: null }), t, ctx, rowBind()).props.effect).toBeNull();
  });

  it('a procedural motion says what a yes did', () => {
    const row = voteRow({
      motion: 'On the point of order',
      kind: 'killing',
      plainWords: line('record.yes_stopped_measure', {}),
      counted: false,
      notCountedReason: 'motion_kind',
    });
    const { props } = presentVoteRow(row, t, ctx, rowBind());
    expect(props.motion).toBe('Motion: On the point of order');
    expect(props.plainWords).toBe('A yes vote stopped this measure.');
  });

  it('held vote', () => {
    const held = voteRow({ option: null, underReview: true });
    const { props, dropped } = presentVoteRow(held, t, ctx, rowBind());
    expect(props.vote).toBeNull();
    expect(props.underReview).toBe('Under review');
    expect(dropped).toBe(0);
    // What the vote was on is still said.
    expect(props.measure).toBe('ZZ 101 "Fixture Roads Act"');
    expect(props.motion).toBe('Motion: On passage');
    // A held measure keeps the vote.
    const measure = presentVoteRow(voteRow({ underReview: true }), t, ctx, rowBind()).props;
    expect(measure.vote).toBe('Voted yes');
    expect(measure.underReview).toBe('Under review');
    // A row that is not held has no such line.
    expect(presentVoteRow(voteRow(), t, ctx, rowBind()).props.underReview).toBeNull();
  });

  it('larger bill quotes its provision', () => {
    const larger = voteRow({ group: 'larger', counted: false, notCountedReason: 'mixed' });
    expect(presentVoteRow(larger, t, ctx, rowBind()).props.provisionQuote).toBe(
      '"This act extends fixture program A to every county of State ZZ."',
    );
    // A row of the votes group quotes nothing, and neither does a larger bill with no label.
    expect(presentVoteRow(voteRow(), t, ctx, rowBind()).props.provisionQuote).toBeNull();
    expect(
      presentVoteRow(voteRow({ group: 'larger', label: null }), t, ctx, rowBind()).props
        .provisionQuote,
    ).toBeNull();
  });

  it('null result is the unknown tag', () => {
    const { props, dropped } = presentVoteRow(voteRow({ result: null }), t, ctx, rowBind());
    expect(props.tally).toBeNull();
    expect(props.resultUnknown).toBe('not known yet');
    expect(dropped).toBe(0);
    // The vote itself is known and shown.
    expect(props.vote).toBe('Voted yes');
    const known = presentVoteRow(voteRow(), t, ctx, rowBind()).props;
    expect(known.tally).toBe('31 yes, 18 no. Result: Passed.');
    expect(known.resultUnknown).toBeNull();
  });

  it("order is the server's", () => {
    // Three rows out of date order stay in the order given.
    const rows = [
      voteRow({ rollCallKey: 'fixture-b', date: '2025-06-10' }),
      voteRow({ rollCallKey: 'fixture-c', date: '2026-03-03' }),
      voteRow({ rollCallKey: 'fixture-a', date: '2024-01-09' }),
    ];
    const metas = rows.map(
      (row, index) =>
        presentVoteRow(row, t, ctx, rowBind({ testID: `record.vote-${String(index)}` })).props,
    );
    expect(metas.map((props) => props.meta)).toEqual([
      'Tuesday, June 10, 2025 · Fixture Senate',
      'Tuesday, March 3, 2026 · Fixture Senate',
      'Tuesday, January 9, 2024 · Fixture Senate',
    ]);
    expect(metas.map((props) => props.testID)).toEqual([
      'record.vote-0',
      'record.vote-1',
      'record.vote-2',
    ]);
    // The rows given are left as they were.
    expect(rows.map((row) => row.rollCallKey)).toEqual(['fixture-b', 'fixture-c', 'fixture-a']);
  });

  it('the local line is the last marker', () => {
    const bind = rowBind();
    const row = voteRow({ contest: 'lopsided', textChanged: true });
    const local = { ...row, localLine: line('record.approved_unanimous', { yes: 7, no: 0 }) };
    const { props, dropped } = presentVoteRow(local, t, ctx, bind);
    expect(dropped).toBe(0);
    expect(props).toEqual({
      ...presentVoteRow(row, t, ctx, bind).props,
      markers: ['Lopsided vote', 'The text changed after this vote.', 'Approved 7-0.'],
    });
    const other = voteRow({ localLine: line('record.procedural_vote', {}) });
    expect(presentVoteRow(other, t, ctx, bind).props.markers).toEqual([
      'A vote on procedure, not on the measure itself.',
    ]);
  });

  it('an unknown local line is dropped and counted', () => {
    const bind = rowBind();
    const row = voteRow({ textChanged: true });
    const local = { ...row, localLine: unworded('record.newer_local') };
    expect(presentVoteRow(local, t, ctx, bind)).toEqual({
      props: presentVoteRow(row, t, ctx, bind).props,
      dropped: 1,
    });
  });

  it('the presenter adds no direction', () => {
    const row = voteRow({
      contest: 'unanimous',
      tallies: { yes: 7, no: 0, present: 0, notVoting: 0 },
      partyTallies: null,
      label: { ...LABEL, effect: null },
      counted: null,
      notCountedReason: null,
      localLine: line('record.approved_unanimous', { yes: 7, no: 0 }),
    });
    const { props } = presentVoteRow(row, t, ctx, rowBind());
    expect(props).toMatchObject({ markers: ['Approved 7-0.'], effect: null, counted: null });
    expect(presentVoteRow({ ...row, localLine: null }, t, ctx, rowBind()).props.markers).toEqual(
      [],
    );
  });

  it('a vote worked out from the result says so in the vote and under it', () => {
    const workedOut = {
      voteBasis: 'tally_derived',
      tallyBasis: 'tally_derived',
      label: null,
    } as const;
    expect(presentVoteRow(voteRow(workedOut), t, ctx, rowBind()).props).toMatchObject({
      vote: 'Voted yes, worked out from the result',
      workedOut: 'The record does not say how each member voted.',
    });
    expect(
      presentVoteRow(voteRow({ ...workedOut, option: 'absent' }), t, ctx, rowBind()).props.vote,
    ).toBe('Absent, taken from the attendance');
    // A named vote has no such line, and a held one none either: no vote shows.
    expect(presentVoteRow(voteRow(), t, ctx, rowBind()).props.workedOut).toBeUndefined();
    const held = voteRow({ ...workedOut, option: null, underReview: true });
    const heldRow = presentVoteRow(held, t, ctx, rowBind()).props;
    expect([heldRow.vote, heldRow.workedOut]).toEqual([null, undefined]);
    const detail = presentVoteRowDetail(voteRow(workedOut), t, ctx, detailBind());
    expect(detail.workedOut).toBe(
      'The record does not say how each member voted. This vote is worked out from the result and who was present.',
    );
    for (const option of ['absent', 'excused'] as const) {
      const away = voteRow({ ...workedOut, option });
      expect(presentVoteRowDetail(away, t, ctx, detailBind()).workedOut).toBe(
        'The record does not say how each member voted. The absence is taken from the attendance.',
      );
    }
    expect(detail.reports[0]).toMatchObject({ id: 'report-vote', label: 'This vote is wrong' });
    expect(presentVoteRowDetail(voteRow(), t, ctx, detailBind()).workedOut).toBeUndefined();
  });

  it('a roll call worked out from its result gives the result alone, no count and no margin', () => {
    const roll = {
      tallyBasis: 'tally_derived',
      tallies: { yes: 10, no: 1, present: 0, notVoting: 0 },
      partyTallies: [{ party: 'Fixture party', yes: 10, no: 1 }],
      contest: 'lopsided',
      result: 'Motion carried unanimously.',
    } as const;
    // The one member the record names on such a roll call: a recorded vote, and still no count.
    const row = voteRow({ ...roll, voteBasis: 'named', partyTallies: [...roll.partyTallies] });
    const { props, dropped } = presentVoteRow(row, t, ctx, rowBind());
    expect(dropped).toBe(0);
    expect(props).toMatchObject({
      vote: 'Voted yes',
      tally: 'Result: Motion carried unanimously.',
      partyTallies: null,
      markers: [],
    });
    expect(props.workedOut).toBeUndefined();
    expect(presentVoteRow({ ...row, result: null }, t, ctx, rowBind()).props).toMatchObject({
      tally: null,
      resultUnknown: 'not known yet',
    });
    expect(presentVoteRow({ ...row, tallyBasis: 'named' }, t, ctx, rowBind()).props).toMatchObject({
      tally: expect.stringMatching(/^10 yes, 1 no\. /u) as unknown,
      markers: ['Lopsided vote'],
    });
  });

  it('an unknown line is dropped and counted', () => {
    const newer = voteRow({
      plainWords: unworded('record.newer_plain_words'),
      label: { ...LABEL, effect: unworded('record.newer_effect') },
    });
    const { props, dropped } = presentVoteRow(newer, t, ctx, rowBind());
    expect(props.plainWords).toBeNull();
    expect(props.effect).toBeNull();
    expect(dropped).toBe(2);
  });
});

describe('presentVoteRowDetail', () => {
  it('detail controls by session', () => {
    // Signed in: the two report controls, each under its own words.
    const bind = detailBind();
    const signedIn = presentVoteRowDetail(voteRow(), t, ctx, bind);
    expect(signedIn.reports.map((report) => [report.id, report.label])).toEqual([
      ['report-vote', 'This vote is recorded wrongly'],
      ['report-label', 'The topic or direction of this measure is wrong'],
    ]);
    const [vote, label] = signedIn.reports;
    if (
      vote === undefined ||
      label === undefined ||
      !('onPress' in vote) ||
      !('onPress' in label)
    ) {
      throw new Error('a signed-in reader gets the controls that open the sheet');
    }
    vote.onPress();
    expect(bind.reports.vote !== null && 'onPress' in bind.reports.vote).toBe(true);
    label.onPress();
    for (const control of [bind.reports.vote, bind.reports.label]) {
      if (control === null || !('onPress' in control)) {
        throw new Error('the fixture binds two controls');
      }
      expect(control.onPress).toHaveBeenCalledTimes(1);
    }
    expect(signedIn.title).toBe('ZZ 101');
    expect(signedIn.quote).toEqual({
      text: '"This act extends fixture program A to every county of State ZZ."',
      source: 'ZZ 101, section 2',
    });
    expect(signedIn.confidenceLine).toBe(
      "Tagged by an AI model from the measure's own text. Check the source.",
    );
    expect(signedIn.labelStatus).toBe('Not yet checked by a person');
    expect(signedIn.links).toEqual([
      {
        id: 'source',
        label: 'Official record · clerk.example.org',
        host: 'clerk.example.org',
        url: 'https://clerk.example.org/votes/2026/101',
        href: null,
      },
      {
        id: 'measure',
        label: 'The measure and its labels',
        host: null,
        url: null,
        href: MEASURE_HREF,
      },
    ]);
    expect(signedIn.onOpen).toBe(bind.onOpenLink);
    expect(signedIn.share).toBe(bind.share);
    expect(signedIn.open).toBe(true);
    expect(signedIn.testID).toBe('record.vote-detail');
    expect(
      presentVoteRowDetail(voteRow({ label: { ...LABEL, status: 'audited' } }), t, ctx, bind)
        .labelStatus,
    ).toBe("Checked in this body's audit");

    // Signed out: one link to the correction form, whatever controls were bound.
    const signedOut = presentVoteRowDetail(
      voteRow(),
      t,
      ctx,
      detailBind({
        signedIn: false,
        reports: {
          vote: { label: 'Report a problem with the correction form', href: SUPPORT },
          label: { label: 'Report a problem with the correction form', href: SUPPORT },
        },
      }),
    );
    expect(signedOut.reports).toEqual([
      { id: 'report-vote', label: 'Report a problem with the correction form', href: SUPPORT },
    ]);

    // No label: the links only, no confidence line, and nothing of a label to report.
    const bare = presentVoteRowDetail(
      voteRow({ label: null }),
      t,
      ctx,
      detailBind({
        reports: { vote: { label: 'Report a problem', onPress: () => undefined }, label: null },
      }),
    );
    expect(bare.quote).toBeNull();
    expect(bare.confidenceLine).toBeNull();
    expect(bare.labelStatus).toBeNull();
    expect(bare.links.map((link) => link.id)).toEqual(['source', 'measure']);
    expect(bare.reports.map((report) => report.id)).toEqual(['report-vote']);
    // A row with no official page links to the measure's page alone.
    expect(
      presentVoteRowDetail(voteRow({ links: [] }), t, ctx, detailBind()).links.map(
        (link) => link.id,
      ),
    ).toEqual(['measure']);
  });

  it('an offline control keeps its id and its own words', () => {
    const offline = { label: 'Needs a connection', disabled: true } as const;
    const stale = presentVoteRowDetail(
      voteRow(),
      t,
      ctx,
      detailBind({ reports: { vote: offline, label: offline } }),
    );
    expect(stale.reports).toEqual([
      { id: 'report-vote', label: 'Needs a connection', disabled: true },
      { id: 'report-label', label: 'Needs a connection', disabled: true },
    ]);
    // A reader with no session gets the one disabled control in the form link's place.
    const signedOut = presentVoteRowDetail(
      voteRow(),
      t,
      ctx,
      detailBind({ signedIn: false, reports: { vote: offline, label: offline } }),
    );
    expect(signedOut.reports).toEqual([
      { id: 'report-vote', label: 'Needs a connection', disabled: true },
    ]);
  });
});

describe('presentFamilyLines', () => {
  it('the lines as sent, with the rule behind the side line', () => {
    const report = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    const { props, dropped } = presentFamilyLines(claim(), t, ctx, {
      bodyName: null,
      report,
      testID: 'record.topic-0-family-0',
    });
    expect(dropped).toBe(0);
    expect(props).toEqual({
      body: null,
      figure: { text: '7 of 9', share: 7 / 9 },
      lines: [
        'Voted for 7 of 9 contested measures that would expand fixture program A. (2023 to 2026, Fixture Senate)',
        'The Fixture Senate passed 6 of these 9.',
        'Taken together: 7 of 9 votes on the side of fixture program A.',
      ],
      sideRule: {
        index: 2,
        text: 'A vote is on this side when it is for a measure that would expand fixture program A or against a measure that would end fixture program A.',
        label: 'How a vote is placed on this side',
      },
      underReview: false,
      report,
      testID: 'record.topic-0-family-0',
    });
    // The body's name is the caller's: it is passed through for a person with more than one body.
    expect(
      presentFamilyLines(claim(), t, ctx, {
        bodyName: 'Fixture House',
        report: null,
        testID: 'record.topic-0-family-0',
      }).props.body,
    ).toBe('Fixture House');
  });

  it('leads with the counts a line states, and makes none of two', () => {
    const years = { phrase: EFFECT, firstYear: 2023, lastYear: 2026, body: 'Fixture Senate' };
    const figure = (...lines: RenderedLine[]): unknown =>
      presentFamilyLines(claim({ lines }), t, ctx, {
        bodyName: null,
        report: null,
        testID: 'record.topic-0-family-0',
      }).props.figure;
    const some = line('record.direction_line', { x: 2, count: 4, ...years });
    const against = line('record.all_against', { count: 3, ...years, phrase: REVERSE });
    // The line that joins both directions is the one that counts.
    const side = line('record.side_line', { k: 5, count: 7, outcome: OUTCOME });
    expect(figure(some, against, side)).toEqual({ text: '5 of 7', share: 5 / 7 });
    // One direction alone states its own counts, all for and all against alike.
    expect(figure(some)).toEqual({ text: '2 of 4', share: 0.5 });
    expect(figure(line('record.all_for', { count: 3, ...years }))).toEqual({
      text: '3 of 3',
      share: 1,
    });
    expect(figure(against)).toEqual({ text: '0 of 3', share: 0 });
    expect(figure(line('record.direction_line', { x: 1204, count: 1310, ...years }))).toEqual({
      text: '1,204 of 1,310',
      share: 1204 / 1310,
    });
    // Two directions that nothing joins, or no count at all: no figure.
    expect(figure(some, against)).toBeNull();
    expect(figure(line('record.one_or_two', { count: 2 }))).toBeNull();
    expect(figure(line('record.listed_only', { count: 4 }))).toBeNull();
    expect(figure(line('record.sponsored', { count: 3, phrase: EFFECT }))).toBeNull();
    expect(figure(line('record.under_review', {}))).toBeNull();
  });

  it('the category is one more line, as sent', () => {
    const lines = (category: 'record.category_for' | 'record.category_against') =>
      presentFamilyLines(
        claim({ lines: [...FAMILY_LINES, line(category, { outcome: OUTCOME })] }),
        t,
        ctx,
        { bodyName: null, report: null, testID: 'record.topic-0-family-0' },
      ).props.lines;
    expect(lines('record.category_for').at(-1)).toBe('Votes: mostly for fixture program A.');
    expect(lines('record.category_against').at(-1)).toBe(
      'Votes: mostly against fixture program A.',
    );
    // The claim's own category field is never turned into words here.
    const silent = presentFamilyLines(claim({ category: 'mostly_for' }), t, ctx, {
      bodyName: null,
      report: null,
      testID: 'record.topic-0-family-0',
    }).props;
    expect(silent.lines.join(' ')).not.toContain('mostly');
  });

  it('side rule index after a dropped line', () => {
    const [direction, body, side] = FAMILY_LINES as [RenderedLine, RenderedLine, RenderedLine];
    const newer = claim({ lines: [direction, unworded('record.newer_line'), body, side] });
    const { props, dropped } = presentFamilyLines(newer, t, ctx, {
      bodyName: null,
      report: null,
      testID: 'record.topic-0-family-0',
    });
    expect(dropped).toBe(1);
    expect(props.lines).toHaveLength(3);
    // The index is counted among the lines kept, so it still points at the side line.
    expect(props.sideRule?.index).toBe(2);
    expect(props.lines[props.sideRule?.index ?? -1]).toBe(
      'Taken together: 7 of 9 votes on the side of fixture program A.',
    );
  });

  it('no side line, or no rule, gives nothing to open', () => {
    const [direction, body] = FAMILY_LINES as [RenderedLine, RenderedLine, RenderedLine];
    const bind = { bodyName: null, report: null, testID: 'record.topic-0-family-0' };
    expect(
      presentFamilyLines(claim({ lines: [direction, body] }), t, ctx, bind).props.sideRule,
    ).toBeNull();
    expect(presentFamilyLines(claim({ sideRule: null }), t, ctx, bind).props.sideRule).toBeNull();
    // A rule this build has no words for is left out and counted.
    const newer = presentFamilyLines(
      claim({ sideRule: unworded('record.newer_rule') }),
      t,
      ctx,
      bind,
    );
    expect(newer.props.sideRule).toBeNull();
    expect(newer.dropped).toBe(1);
  });

  it('a held family is the one line that says so', () => {
    const held = presentFamilyLines(
      claim({ lines: [line('record.under_review', {})], sideRule: null }),
      t,
      ctx,
      { bodyName: null, report: null, testID: 'record.topic-0-family-0' },
    );
    expect(held.props.underReview).toBe(true);
    expect(held.props.lines).toEqual(['Under review']);
    expect(held.props.sideRule).toBeNull();
    // A family with other lines is not held, whatever its held count says.
    const shown = presentFamilyLines(claim({ heldCount: 2 }), t, ctx, {
      bodyName: null,
      report: null,
      testID: 'record.topic-0-family-0',
    });
    expect(shown.props.underReview).toBe(false);
  });
});

describe('presentOwnWords', () => {
  it('the quote as sent, its source and the date it was checked', () => {
    const report = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    const onOpen = vi.fn<(url: string) => void>();
    const onOpenHistory = vi.fn<() => void>();
    const { props, dropped } = presentOwnWords(quote(), t, ctx, {
      onOpenHistory,
      report,
      onOpen,
      testID: 'record.topic-0-own-words',
    });
    expect(dropped).toBe(0);
    expect(props).toEqual({
      line: "Has said: 'I will keep fixture program A open.' (campaign.example.org, Tuesday, March 3, 2026).",
      source: { label: 'campaign.example.org', url: 'https://campaign.example.org/priorities' },
      checked: 'Checked Friday, November 27, 2026',
      history: { label: 'Earlier statements', onPress: onOpenHistory },
      report,
      underReview: null,
      onOpen,
      testID: 'record.topic-0-own-words',
    });
    expect(
      presentOwnWords(quote(), t, ctx, {
        onOpenHistory: null,
        report: null,
        onOpen,
        testID: 'record.topic-0-own-words',
      }).props.history,
    ).toBeNull();
  });

  it('a held quote carries neither its words nor its source', () => {
    const { props, dropped } = presentOwnWords(quote({ underReview: true }), t, ctx, {
      onOpenHistory: null,
      report: null,
      onOpen: () => undefined,
      testID: 'record.topic-0-own-words',
    });
    expect(props.line).toBeNull();
    expect(props.source).toBeNull();
    expect(props.underReview).toBe('Under review');
    expect(JSON.stringify(props)).not.toContain('campaign.example.org');
    expect(JSON.stringify(props)).not.toContain('fixture program A');
    expect(dropped).toBe(0);
  });
});

describe('presentReplyBlock', () => {
  const REPLY: PersonReply = {
    issueId: 'fixture-topic-a',
    text: 'I voted to keep fixture program A open.\n\nI would again.',
    updatedAt: '2026-11-27T15:04:05.000Z',
  };

  it('whose reply it is, the text unchanged, and the date it was last changed', () => {
    const onEdit = vi.fn<() => void>();
    expect(
      presentReplyBlock(REPLY, 'Dana Fixture', t, ctx, { onEdit, testID: 'record.topic-0-reply' }),
    ).toEqual({
      label: 'Reply from Dana Fixture',
      text: REPLY.text,
      updated: 'Updated Friday, November 27, 2026',
      edit: { label: 'Edit reply', onPress: onEdit },
      testID: 'record.topic-0-reply',
    });
    // A reader who does not own the profile gets no control.
    expect(
      presentReplyBlock(REPLY, 'Dana Fixture', t, ctx, {
        onEdit: null,
        testID: 'record.topic-0-reply',
      }).edit,
    ).toBeNull();
  });
});

describe('presentRecordPointer', () => {
  it('pointer text is identical for equal numbers', () => {
    const pointer = { countedVotes: 12, issuesCounted: 3 };
    const dana = presentRecordPointer({ recordPointer: pointer }, 'dana-fixture', t);
    const lee = presentRecordPointer({ recordPointer: { ...pointer } }, 'lee-fixture', t);
    expect(dana).toEqual({
      text: 'Voting record: 12 votes counted on 3 of your issues. See record.',
      href: '/c/dana-fixture/record',
    });
    // Two people with equal counts get equal words: nothing else of a person is read.
    expect(lee?.text).toBe(dana?.text);
    expect(lee?.href).toBe('/c/lee-fixture/record');
    // A person with no pointer has no line.
    expect(presentRecordPointer({ recordPointer: null }, 'dana-fixture', t)).toBeNull();
  });

  it('pointer without issues uses the no-issues line', () => {
    expect(
      presentRecordPointer(
        { recordPointer: { countedVotes: 12, issuesCounted: null } },
        'dana-fixture',
        t,
      ),
    ).toEqual({
      text: 'Voting record: 12 votes counted. See record.',
      href: '/c/dana-fixture/record',
    });
    expect(
      presentRecordPointer(
        { recordPointer: { countedVotes: 1, issuesCounted: null } },
        'dana-fixture',
        t,
      )?.text,
    ).toBe('Voting record: 1 vote counted. See record.');
    // Zero issues counted is a number, and is said as one.
    expect(
      presentRecordPointer(
        { recordPointer: { countedVotes: 12, issuesCounted: 0 } },
        'dana-fixture',
        t,
      )?.text,
    ).toBe('Voting record: 12 votes counted on 0 of your issues. See record.');
  });
});

describe('the lines of the record', () => {
  it('a line is never built here', () => {
    const MARKER = '‹line›';
    const i18n = createI18n();
    const catalog: unknown = i18n.getResourceBundle('en', 'record');
    if (typeof catalog !== 'object' || catalog === null || !('record' in catalog)) {
      throw new Error('the record catalog has no lines');
    }
    // The catalogs are one object for every instance, so the lines are put back afterwards.
    const lines: unknown = structuredClone(catalog.record);
    i18n.addResourceBundle('en', 'record', { record: marked(catalog.record, MARKER) }, true, true);
    try {
      const row = voteRow({
        plainWords: line('record.yes_stopped_measure', {}),
        contest: 'lopsided',
        textChanged: true,
        underReview: true,
      });
      const made = presentVoteRow(row, i18n.t, ctx, rowBind()).props;
      // Every sentence is the catalog's: the tally, each party's segment, the markers, the effect.
      expect(made.plainWords).toBe(MARKER);
      expect(made.tally).toBe(MARKER);
      expect(made.partyTallies?.text).toBe(`${MARKER}; ${MARKER}`);
      expect(made.markers).toEqual([MARKER, MARKER]);
      expect(made.effect).toBe(MARKER);
      expect(made.underReview).toBe(MARKER);
      // The labels around them come from the interface's own keys and hold no sentence.
      for (const label of [
        made.measure,
        made.meta,
        made.motion,
        made.vote,
        made.counted,
        made.receipt?.label,
        made.receipt?.accessibilityLabel,
      ]) {
        expect(label).not.toContain(MARKER);
      }
      expect(presentVoteRowDetail(row, i18n.t, ctx, detailBind()).confidenceLine).toBe(MARKER);

      const family = presentFamilyLines(
        claim({ lines: [...FAMILY_LINES, line('record.category_for', { outcome: OUTCOME })] }),
        i18n.t,
        ctx,
        { bodyName: null, report: null, testID: 'record.topic-0-family-0' },
      ).props;
      expect(family.lines).toEqual([MARKER, MARKER, MARKER, MARKER]);
      expect(family.sideRule?.text).toBe(MARKER);
      expect(family.sideRule?.label).toBe('How a vote is placed on this side');

      const words = presentOwnWords(quote(), i18n.t, ctx, {
        onOpenHistory: null,
        report: null,
        onOpen: () => undefined,
        testID: 'record.topic-0-own-words',
      }).props;
      expect(words.line).toBe(MARKER);
      expect(words.checked).not.toContain(MARKER);

      for (const issuesCounted of [3, null]) {
        expect(
          presentRecordPointer(
            { recordPointer: { countedVotes: 12, issuesCounted } },
            'dana-fixture',
            i18n.t,
          )?.text,
        ).toBe(MARKER);
      }
    } finally {
      i18n.addResourceBundle('en', 'record', { record: lines }, true, true);
    }
    expect(presentVoteRow(voteRow(), t, ctx, rowBind()).props.tally).toBe(
      '31 yes, 18 no. Result: Passed.',
    );
  });
});

describe('the props of the record components', () => {
  it('case 16, the type half', () => {
    // The keys only a money row has, and the keys only a vote row has.
    type MoneyKey = 'line' | 'sideLine' | 'notes';
    type VoteKey =
      | 'measure'
      | 'meta'
      | 'motion'
      | 'plainWords'
      | 'vote'
      | 'tally'
      | 'resultUnknown'
      | 'partyTallies'
      | 'markers'
      | 'effect'
      | 'counted'
      | 'provisionQuote';
    /** `T` when it has a key of both kinds, and never otherwise. */
    type Both<T> = [Extract<keyof T, MoneyKey>] extends [never]
      ? never
      : [Extract<keyof T, VoteKey>] extends [never]
        ? never
        : T;
    /** Every type of the list that has a key of both kinds. */
    type AnyBoth<List extends readonly unknown[]> = {
      [Place in keyof List]: Both<List[Place]>;
    }[number];
    expectTypeOf<
      AnyBoth<
        [
          MoneyRowProps,
          MoneyRowDetailProps,
          VoteRowProps,
          VoteRowDetailProps,
          FamilyLinesProps,
          OwnWordsProps,
          ReplyBlockProps,
        ]
      >
    >().toEqualTypeOf<never>();
    expectTypeOf<AnyBoth<[VoteRowProps, { line: string; vote: string }]>>().toEqualTypeOf<{
      line: string;
      vote: string;
    }>();
    // The check bites: a props type with a key of each kind would fail it.
    type Mixed = { line: string; vote: string };
    expectTypeOf<Both<Mixed>>().toEqualTypeOf<Mixed>();
    // The two rows are what the keys say they are.
    expectTypeOf<Extract<keyof MoneyRowProps, MoneyKey>>().toEqualTypeOf<MoneyKey>();
    expectTypeOf<Extract<keyof VoteRowProps, VoteKey>>().toEqualTypeOf<VoteKey>();

    // No props type of the record components has a key that names money or a committee.
    type Element<T> = T extends readonly (infer Item)[] ? Item : never;
    /** Every key of every type of the list. */
    type KeysOf<List extends readonly unknown[]> = {
      [Place in keyof List]: keyof List[Place];
    }[number];
    type Keys = KeysOf<
      [
        VoteRowProps,
        NonNullable<VoteRowProps['receipt']>,
        VoteRowDetailProps,
        NonNullable<VoteRowDetailProps['quote']>,
        Element<VoteRowDetailProps['links']>,
        Element<VoteRowDetailProps['reports']>,
        NonNullable<VoteRowDetailProps['share']>,
        FamilyLinesProps,
        NonNullable<FamilyLinesProps['sideRule']>,
        OwnWordsProps,
        NonNullable<OwnWordsProps['source']>,
        NonNullable<OwnWordsProps['history']>,
        ReplyBlockProps,
        NonNullable<ReplyBlockProps['edit']>,
        PartyTalliesProps,
        LargerBillsProps,
      ]
    >;
    type Money = 'amount' | 'cents' | 'committee';
    type Holds<K> = K extends string
      ? Lowercase<K> extends `${string}${Money}${string}`
        ? K
        : never
      : never;
    expectTypeOf<Holds<Keys>>().toEqualTypeOf<never>();
    // The check bites, in any case of the letters.
    expectTypeOf<Holds<Keys | 'amountCents' | 'topCommittee'>>().toEqualTypeOf<
      'amountCents' | 'topCommittee'
    >();

    // And at run time, on what the presenters make.
    const held = (value: unknown): string[] =>
      typeof value !== 'object' || value === null
        ? []
        : Object.entries(value).flatMap(([key, inner]) => [key, ...held(inner)]);
    const made = [
      presentVoteRow(voteRow(), t, ctx, rowBind()).props,
      presentVoteRowDetail(voteRow(), t, ctx, detailBind()),
      presentFamilyLines(claim(), t, ctx, {
        bodyName: 'Fixture Senate',
        report: null,
        testID: 'record.topic-0-family-0',
      }).props,
      presentOwnWords(quote(), t, ctx, {
        onOpenHistory: null,
        report: null,
        onOpen: () => undefined,
        testID: 'record.topic-0-own-words',
      }).props,
    ];
    for (const props of made) {
      for (const key of held(props)) {
        expect(key.toLowerCase()).not.toMatch(/amount|cents|committee/);
      }
    }
  });
});

// The section's presenters. Every person, body, committee and topic here is invented.
const PERSON = 'Dana Fixture';
const SENATE = { key: 'zz-senate', name: 'Fixture Senate' };
const HOUSE = { key: 'zz-house', name: 'Fixture House' };
const COMMITTEES = [
  { key: 'fec:C00000001', name: 'Fixture Committee A PAC' },
  { key: 'fec:C00000002', name: 'Fixture Committee B Fund' },
];
const LIMITS =
  'This line names committees that gave or passed on money. Committees often give to people who already share their views. It does not show why anyone voted as they did.';
const REPORT_LABEL = 'Report a problem';
const OFFLINE_LABEL = 'Needs a connection';

/** A topic line of the given status, over the 2026 period unless stated. */
function moneyLine(
  status: TopicMoneyLine['status'],
  over: Partial<Omit<TopicMoneyLine, 'status'>> = {},
): TopicMoneyLine {
  return {
    status,
    committees: [],
    window: status === 'not_live' ? null : { fromCycle: 2026, toCycle: 2026 },
    through: null,
    checked: null,
    unchecked: null,
    uncheckedCommittees: [],
    ...over,
  };
}

/** A topic with nothing in it, changed by `over`. */
function topicOf(over: Partial<RecordTopic> = {}): RecordTopic {
  return {
    issueId: 'topic-a',
    reportTarget: { targetType: 'topic_line', targetKey: 'fixture-topic-line-key' },
    topicName: 'Fixture topic A',
    families: [],
    listedCount: 0,
    largerCount: 0,
    lines: [],
    ownWords: null,
    reply: null,
    moneyLine: moneyLine('not_live'),
    votesHref: '/c/dana-fixture/record/topic-a',
    ...over,
  };
}

/** A body as shown for a person, with its as-of line. */
function bodyOf(
  body: { key: string; name: string },
  over: Partial<RecordBodyView> = {},
): RecordBodyView {
  return {
    bodyKey: body.key,
    name: body.name,
    tier: 'state',
    scope: 'ZZ',
    relation: 'current',
    stage: 'directed',
    memberCoverage: 'covered',
    asOf: '2026-11-01',
    years: { from: 2023, to: 2026 },
    lines: [line('record.as_of', { date: '2026-11-01', body: body.name })],
    summary: null,
    composition: null,
    ...over,
  };
}

function recordOf(over: Partial<PersonRecord> = {}): PersonRecord {
  return {
    personId: '01890000-0000-7000-8000-0000000000d1',
    coverage: 'covered',
    coverageLine: null,
    minutesUrl: null,
    bodies: [],
    topics: [],
    executive: null,
    footers: [line('record.footer_recorded_only', {}), line('record.footer_one_part', {})],
    itemUrl: '/c/dana-fixture/record',
    ...over,
  };
}

function fundingHref(input: { cycle: number; committees: readonly string[] }): string {
  return `/c/dana-fixture/funding?cycle=${String(input.cycle)}&committees=${encodeURIComponent(input.committees.join(','))}`;
}

function topicListHref(issueId: string): string {
  return `/how-we-count#topic-${issueId}`;
}

/** What a topic is bound with: a report control that says which item it reports. */
function topicBind(over: Partial<RecordTopicBind> = {}): RecordTopicBind {
  return {
    index: 0,
    bodies: { names: new Map([[SENATE.key, SENATE.name]]), several: false },
    report: (target: ReportTarget | null) =>
      target === null ? null : { label: REPORT_LABEL, onPress: vi.fn<() => void>() },
    onOpenHistory: vi.fn<(issueId: string) => void>(),
    onOpenLink: vi.fn<(url: string) => void>(),
    reply: null,
    offline: false,
    fundingHref,
    topicListHref,
    ...over,
  };
}

function sectionBind(
  over: Partial<Parameters<typeof presentRecordSection>[4]> = {},
): Parameters<typeof presentRecordSection>[4] {
  const { index: _index, bodies: _bodies, ...topic } = topicBind();
  return {
    methodHref: '/how-we-count#record',
    coverageHref: '/how-we-count#coverage',
    topic,
    ownerReply: null,
    ...over,
  };
}

describe('presentTopicMoneyLine', () => {
  const report = { label: REPORT_LABEL, onPress: vi.fn<() => void>() };
  const bind = { fundingHref, topicListHref, report, testID: 'record.topic-0-money-line' };
  const LIST = { label: 'The list for this topic', href: '/how-we-count#topic-topic-a' };
  const PLAIN = {
    footer: LIMITS,
    onPress: null,
    href: null,
    list: null,
    unchecked: null,
    report: null,
    underReview: false,
    testID: 'record.topic-0-money-line',
  };

  it("a state official's topic line is drawn as any other", () => {
    const present = (committees: typeof COMMITTEES) =>
      presentTopicMoneyLine(
        topicOf({ moneyLine: moneyLine('names', { committees }) }),
        PERSON,
        t,
        bind,
      );
    const federal = present(COMMITTEES);
    const state = present(
      COMMITTEES.map(({ name, key }) => ({
        name,
        key: key.replace('fec:', 'state:WA:'),
      })),
    );
    expect(state).toEqual({
      ...federal,
      props: {
        ...federal?.props,
        href: '/c/dana-fixture/funding?cycle=2026&committees=state%3AWA%3AC00000001%2Cstate%3AWA%3AC00000002',
      },
    });
  });

  it('topic line for each status', () => {
    // Names: the line leads to those rows of Funding, and the list is a control of its own.
    expect(
      presentTopicMoneyLine(
        topicOf({ moneyLine: moneyLine('names', { committees: COMMITTEES }) }),
        PERSON,
        t,
        bind,
      ),
    ).toEqual({
      props: {
        ...PLAIN,
        line: "Committees on this topic's list that gave to Dana Fixture's campaign, or passed on individuals' earmarked contributions to it, in 2025-26: Fixture Committee A PAC, Fixture Committee B Fund. Amounts and filings are in Funding.",
        href: '/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002',
        list: LIST,
        report,
      },
      dropped: 0,
    });

    // None, every committee checked: the line itself leads to the list.
    const none = presentTopicMoneyLine(
      topicOf({ moneyLine: moneyLine('none', { checked: 14, through: '2026-09-30' }) }),
      PERSON,
      t,
      bind,
    );
    expect(none?.props).toEqual({
      ...PLAIN,
      line: expect.stringMatching(/^No committee on this topic's list gave .* See the list\.$/),
      href: LIST.href,
      report,
    });
    expect(none?.props.line).toContain("Read from 14 committees' reports");

    // None, with committees that could not be checked: the press names them, with the list.
    const unchecked = presentTopicMoneyLine(
      topicOf({
        moneyLine: moneyLine('none', {
          checked: 14,
          through: '2026-09-30',
          unchecked: 2,
          uncheckedCommittees: COMMITTEES,
        }),
      }),
      PERSON,
      t,
      bind,
    );
    expect(unchecked?.props).toEqual({
      ...PLAIN,
      line: expect.stringContaining('2 could not be checked'),
      unchecked: {
        title: 'Could not be checked yet',
        names: ['Fixture Committee A PAC', 'Fixture Committee B Fund'],
        list: LIST,
      },
      report,
    });

    // A held line: the notice, with no way on and no control.
    expect(
      presentTopicMoneyLine(topicOf({ moneyLine: moneyLine('under_review') }), PERSON, t, bind)
        ?.props,
    ).toEqual({ ...PLAIN, line: 'Under review', underReview: true });

    // The coverage lines are plain sentences.
    for (const status of ['no_link', 'window_gap', 'race_pending'] as const) {
      const plain = presentTopicMoneyLine(topicOf({ moneyLine: moneyLine(status) }), PERSON, t, {
        ...bind,
      });
      expect(plain?.dropped, status).toBe(0);
      expect(plain?.props, status).toEqual({ ...PLAIN, line: expect.any(String) });
      expect(plain?.props.line.length, status).toBeGreaterThan(10);
    }

    // Not live: nothing at all, not an empty line.
    expect(
      presentTopicMoneyLine(topicOf({ moneyLine: moneyLine('not_live') }), PERSON, t, bind),
    ).toBeNull();
    // The footer stands under every line that is drawn, and the line's own press is never set.
    for (const status of ['names', 'none', 'under_review', 'no_link'] as const) {
      const drawn = presentTopicMoneyLine(topicOf({ moneyLine: moneyLine(status) }), PERSON, t, {
        ...bind,
      });
      expect(drawn?.props.footer, status).toBe(LIMITS);
      expect(drawn?.props.onPress, status).toBeNull();
    }
  });

  it('the candidate gets the same line', () => {
    // The words depend on the line's values and the name alone: two people with the same values
    // read the same sentence, each with their own name.
    const money = moneyLine('names', { committees: COMMITTEES });
    const dana = presentTopicMoneyLine(topicOf({ moneyLine: money }), 'Dana Fixture', t, bind);
    const lee = presentTopicMoneyLine(topicOf({ moneyLine: money }), 'Lee Fixture', t, bind);
    expect(lee?.props.line).toBe(dana?.props.line.replace('Dana Fixture', 'Lee Fixture'));
    expect(lee?.props.footer).toBe(dana?.props.footer);
  });
});

describe('presentRecordTopic', () => {
  it('each part as sent, in its own place', () => {
    const presented = presentRecordTopic(
      topicOf({
        families: [claim()],
        listedCount: 9,
        largerCount: 2,
        lines: [line('record.larger_bills', { count: 2 })],
        ownWords: quote({ issueId: 'topic-a' }),
        reply: { issueId: 'topic-a', text: 'A reply.', updatedAt: '2026-11-27T15:04:05.000Z' },
        moneyLine: moneyLine('names', { committees: COMMITTEES }),
      }),
      PERSON,
      t,
      ctx,
      topicBind({ index: 3 }),
    );
    expect(presented?.dropped).toBe(0);
    const props = presented?.props;
    expect(props?.name).toBe('Fixture topic A');
    expect(props?.testID).toBe('record.topic-3');
    expect(props?.families.map((family) => family.testID)).toEqual(['record.topic-3-family-0']);
    expect(props?.families[0]?.body).toBeNull();
    expect(props?.families[0]?.report).toEqual({
      label: REPORT_LABEL,
      onPress: expect.any(Function),
    });
    expect(props?.largerBills).toHaveLength(1);
    expect(props?.votes).toEqual({
      label: 'See 9 listed votes',
      href: '/c/dana-fixture/record/topic-a',
    });
    expect(props?.ownWords?.testID).toBe('record.topic-3-quote');
    expect(props?.reply?.testID).toBe('record.topic-3-reply');
    expect(props?.reply?.text).toBe('A reply.');
    expect(props?.reply?.edit).toBeNull();
    expect(props?.addReply).toBeNull();
    expect(props?.moneyLine?.testID).toBe('record.topic-3-money-line');
  });

  it('a topic with nothing is dropped', () => {
    expect(presentRecordTopic(topicOf(), PERSON, t, ctx, topicBind())).toBeNull();
    // What only the owner sees is no part of the record: the topic is still a bare heading.
    expect(
      presentRecordTopic(
        topicOf(),
        PERSON,
        t,
        ctx,
        topicBind({ reply: { onOpen: vi.fn<(issueId: string) => void>() } }),
      ),
    ).toBeNull();
    // A topic whose only line this build has no words for is dropped too, and counted.
    expect(
      presentRecordTopic(
        topicOf({ lines: [unworded('record.not_in_this_build')] }),
        PERSON,
        t,
        ctx,
        topicBind(),
      ),
    ).toBeNull();
    // One part is enough to keep it.
    for (const over of [
      { listedCount: 1 },
      { ownWords: quote() },
      { moneyLine: moneyLine('race_pending') },
      { families: [claim()] },
    ] satisfies Partial<RecordTopic>[]) {
      expect(
        presentRecordTopic(topicOf(over), PERSON, t, ctx, topicBind()),
        Object.keys(over).join(),
      ).not.toBeNull();
    }
  });

  it('votes label is plural', () => {
    const label = (listedCount: number): string | undefined =>
      presentRecordTopic(topicOf({ listedCount, families: [claim()] }), PERSON, t, ctx, topicBind())
        ?.props.votes?.label;
    expect(label(1)).toBe('See 1 listed vote');
    expect(label(9)).toBe('See 9 listed votes');
    // With no listed vote there is no way to a list.
    expect(
      presentRecordTopic(topicOf({ families: [claim()] }), PERSON, t, ctx, topicBind())?.props
        .votes,
    ).toBeNull();
  });

  it('the owner gets the reply controls, and offline they cannot be used', () => {
    const onOpen = vi.fn<(issueId: string) => void>();
    const owner = topicBind({ reply: { onOpen } });
    const replied = topicOf({
      listedCount: 1,
      reply: { issueId: 'topic-a', text: 'A reply.', updatedAt: '2026-11-27T15:04:05.000Z' },
    });
    // On a topic with a reply: its own edit control, and no second one.
    const withReply = presentRecordTopic(replied, PERSON, t, ctx, owner)?.props;
    expect(withReply?.addReply).toBeNull();
    expect(withReply?.reply?.edit?.label).toBe('Edit reply');
    const edit = withReply?.reply?.edit;
    if (edit !== null && edit !== undefined && 'onPress' in edit) edit.onPress();
    expect(onOpen).toHaveBeenLastCalledWith('topic-a');
    // On a topic with none: the control that starts one.
    const without = presentRecordTopic(topicOf({ listedCount: 1 }), PERSON, t, ctx, owner)?.props;
    expect(without?.reply).toBeNull();
    expect(without?.addReply).toEqual({ label: 'Add a reply', onPress: expect.any(Function) });
    // Every other reader gets neither.
    const reader = presentRecordTopic(topicOf({ listedCount: 1 }), PERSON, t, ctx, topicBind());
    expect(reader?.props.addReply).toBeNull();
    // While the data is stale both are shown and neither can be used.
    const stale = topicBind({ reply: { onOpen }, offline: true });
    expect(presentRecordTopic(replied, PERSON, t, ctx, stale)?.props.reply?.edit).toEqual({
      label: OFFLINE_LABEL,
      disabled: true,
    });
    expect(
      presentRecordTopic(topicOf({ listedCount: 1 }), PERSON, t, ctx, stale)?.props.addReply,
    ).toEqual({ label: OFFLINE_LABEL, disabled: true });
  });

  it('the history opens for its own topic', () => {
    const onOpenHistory = vi.fn<(issueId: string) => void>();
    const props = presentRecordTopic(
      topicOf({ issueId: 'topic-b', ownWords: quote({ issueId: 'topic-b' }) }),
      PERSON,
      t,
      ctx,
      topicBind({ onOpenHistory }),
    )?.props;
    const history = props?.ownWords?.history;
    expect(history).not.toBeNull();
    history?.onPress();
    expect(onOpenHistory).toHaveBeenCalledWith('topic-b');
  });
});

describe('presentRecordSection', () => {
  it('the frame, the bodies, the topics and the footers', () => {
    const { props, dropped } = presentRecordSection(
      recordOf({
        bodies: [bodyOf(SENATE)],
        topics: [topicOf({ listedCount: 2 }), topicOf({ issueId: 'topic-b', listedCount: 1 })],
      }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    );
    expect(dropped).toBe(0);
    expect(props.title).toBe('Record');
    expect(props.method).toEqual({ label: 'How this is counted', href: '/how-we-count#record' });
    expect(props.coverage).toBeNull();
    expect(props.bodies).toEqual([
      {
        id: 'zz-senate',
        name: null,
        lines: ['Votes as of Sunday, November 1, 2026 (Fixture Senate).'],
        summary: null,
        composition: null,
      },
    ]);
    // The topics in the order sent, each with its place in its id.
    expect(props.topics.map((topic) => topic.testID)).toEqual(['record.topic-0', 'record.topic-1']);
    expect(props.footers).toEqual({
      lines: [
        'Only votes in the public record appear. Many decisions are made by voice vote or consent.',
        'Recorded votes are one part of a record. Committee work, negotiation and constituent service are not shown.',
      ],
      links: [
        { label: 'How votes are selected and counted', href: '/how-we-count#record' },
        { label: 'Which bodies are covered', href: '/how-we-count#coverage' },
      ],
      note: null,
      testID: 'record.footers',
    });
    expect(props.ownerReply).toBeNull();
    expect(props.partTestIDs).toEqual({
      method: 'record.method-link',
      asOf: 'record.as-of',
      footers: 'record.footers',
      otherTopic: 'record.section-other-topic',
      composition: 'record.composition',
    });
    expect(props.headingLevel).toBe(2);
    expect(props.testID).toBe(RECORD_SECTION_TEST_IDS.section);
    expect(props.testID).toBe('record.section');
  });

  it('a dropped topic keeps the places of the others', () => {
    const { props } = presentRecordSection(
      recordOf({
        topics: [
          topicOf({ listedCount: 1 }),
          topicOf({ issueId: 'topic-b' }),
          topicOf({ issueId: 'topic-c', listedCount: 1, topicName: 'Fixture topic C' }),
        ],
      }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    );
    // The empty topic is left out; the one after it keeps the id of its place as sent.
    expect(props.topics.map((topic) => [topic.name, topic.testID])).toEqual([
      ['Fixture topic A', 'record.topic-0'],
      ['Fixture topic C', 'record.topic-2'],
    ]);
  });

  it('an earlier office is named even when alone', () => {
    const prior = presentRecordSection(
      recordOf({ bodies: [bodyOf(HOUSE, { relation: 'prior_office' })] }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    ).props;
    expect(prior.bodies.map((body) => body.name)).toEqual(['Earlier office: Fixture House']);

    const one = presentRecordSection(
      recordOf({
        bodies: [bodyOf(SENATE)],
        topics: [topicOf({ families: [claim()] })],
      }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    ).props;
    expect(one.bodies.map((body) => body.name)).toEqual([null]);
    expect(one.topics[0]?.families[0]?.body).toBeNull();

    const two = presentRecordSection(
      recordOf({
        bodies: [bodyOf(SENATE), bodyOf(HOUSE, { relation: 'prior_office' })],
        topics: [topicOf({ families: [claim(), claim({ bodyKey: 'zz-house' })] })],
      }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    ).props;
    expect(two.bodies.map((body) => [body.id, body.name])).toEqual([
      ['zz-senate', 'Fixture Senate'],
      ['zz-house', 'Earlier office: Fixture House'],
    ]);
    // Each family says which body its lines are from.
    expect(two.topics[0]?.families.map((family) => family.body)).toEqual([
      'Fixture Senate',
      'Fixture House',
    ]);
  });

  it("an earlier office's family carries its body", () => {
    const prior = claim({
      bodyKey: HOUSE.key,
      kind: 'prior_office_votes',
      lines: [
        line('record.prior_office', {
          office: 'Fixture House member',
          fromYear: 2019,
          toYear: 2022,
          x: 4,
          count: 5,
          phrase: EFFECT,
        }),
      ],
      sideRule: null,
    });
    const house = bodyOf(HOUSE, { relation: 'prior_office' });
    const names = (bodies: RecordBodyView[], families: FamilyClaim[]) =>
      presentRecordSection(
        recordOf({ bodies, topics: [topicOf({ families })] }),
        PERSON,
        t,
        ctx,
        sectionBind(),
      ).props.topics[0]?.families.map((family) => family.body);
    expect(names([bodyOf(SENATE), house], [claim(), prior])).toEqual([
      'Fixture Senate',
      'Fixture House',
    ]);
    expect(names([house], [prior])).toEqual(['Fixture House']);
    expect(names([house], [claim({ bodyKey: HOUSE.key })])).toEqual([null]);
  });

  it('summary split by template, order kept', () => {
    const summary = [
      line('record.summary_lead', {
        count: 12,
        recorded: 640,
        sinceYear: 2023,
        body: 'Fixture Senate',
      }),
      line('record.summary_topic', {
        topic: 'Fixture topic B',
        k: 2,
        count: 3,
        outcome: 'fixture program B',
      }),
      line('record.summary_topic', {
        topic: 'Fixture topic A',
        k: 7,
        count: 9,
        outcome: 'fixture program A',
      }),
      line('record.summary_more', { count: 2 }),
    ];
    const composition = [
      line('record.composition', {
        count: 40,
        body: 'Fixture Senate',
        sinceYear: 2023,
        a: 18,
        b: 15,
        c: 7,
      }),
      line('record.composition_procedural', { count: 5 }),
    ];
    const { props, dropped } = presentRecordSection(
      recordOf({ bodies: [bodyOf(SENATE, { summary, composition })] }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    );
    expect(dropped).toBe(0);
    expect(props.bodies[0]?.summary).toEqual({
      lead: '12 votes counted under our rules, of 640 recorded votes cast since 2023 (Fixture Senate).',
      // As sent: topic B before topic A. Nothing here sorts them.
      topics: [
        'Fixture topic B: 2 of 3 votes on the side of fixture program B.',
        'Fixture topic A: 7 of 9 votes on the side of fixture program A.',
      ],
      more: '2 more topics have votes listed and too few counted.',
      testID: 'record.summary',
    });
    expect(props.bodies[0]?.composition).toEqual([
      'Of the 40 measures counted in the Fixture Senate since 2023, 18 were backed by most Republicans and opposed by most Democrats, 15 the reverse, and 7 had majorities of both.',
      '5 measures decided only on procedural votes are listed, not counted.',
    ]);
    // A summary with no lead this build has words for is not drawn in part.
    const headless = presentRecordSection(
      recordOf({
        bodies: [
          bodyOf(SENATE, { summary: [unworded('record.not_in_this_build'), ...summary.slice(1)] }),
        ],
      }),
      PERSON,
      t,
      ctx,
      sectionBind(),
    );
    expect(headless.props.bodies[0]?.summary).toBeNull();
    expect(headless.dropped).toBe(4);
  });

  it('the minutes link only with documents only', () => {
    const url = 'https://fixturecounty.example.org/meetings/minutes';
    const record = recordOf({
      coverage: 'documents_only',
      coverageLine: line('record.documents_only', {}),
      minutesUrl: url,
    });
    const present = (over: Partial<PersonRecord>) =>
      presentRecordSection({ ...record, ...over }, PERSON, t, ctx, sectionBind());
    const text = 'This body publishes votes only as documents.';
    expect(present({}).props.coverage).toEqual({
      text,
      testID: 'record.coverage',
      link: { label: "The body's minutes and votes page", url },
    });
    expect(present({ minutesUrl: null }).props.coverage).toEqual({
      text,
      testID: 'record.coverage',
      link: null,
    });
    const unknown = present({ coverageLine: unworded('record.newer_coverage') });
    expect(unknown.props.coverage).toBeNull();
    expect(unknown.dropped).toBe(1);
  });

  it('the coverage line of a record that cannot be shown in full', () => {
    const cases = [
      [
        'no_recorded_votes',
        line('record.no_recorded_votes', {}),
        'This office does not cast recorded votes.',
      ],
      ['no_votes_yet', line('record.no_votes_yet', {}), 'No votes in this office yet.'],
      [
        'incomplete',
        line('record.member_incomplete', {}),
        "This member's vote data is incomplete.",
      ],
      [
        'no_covered_office',
        line('record.no_covered_office', {}),
        'No votes in an office we cover.',
      ],
      [
        'prior_office_only',
        line('record.prior_office_only', {}),
        'The votes here are from an earlier office, not a current one.',
      ],
    ] as const;
    for (const [coverage, coverageLine, text] of cases) {
      const { props } = presentRecordSection(
        recordOf({ coverage, coverageLine, minutesUrl: 'https://www.example.org/minutes' }),
        PERSON,
        t,
        ctx,
        sectionBind(),
      );
      // The one sentence; a body's own page is never linked from here.
      expect(props.coverage, coverage).toEqual({ text, link: null, testID: 'record.coverage' });
    }
    // A covered record has no such line, whatever was sent with it.
    expect(
      presentRecordSection(
        recordOf({ coverageLine: line('record.no_votes_yet', {}) }),
        PERSON,
        t,
        ctx,
        sectionBind(),
      ).props.coverage,
    ).toBeNull();
  });

  it('newer-lines note only when a line was dropped', () => {
    const NOTE = 'Some lines need a newer version of the app.';
    const whole = recordOf({
      bodies: [bodyOf(SENATE)],
      topics: [topicOf({ families: [claim()], listedCount: 1 })],
    });
    expect(
      presentRecordSection(whole, PERSON, t, ctx, sectionBind()).props.footers.note,
    ).toBeNull();
    const newer = unworded('record.not_in_this_build');
    // A line left out anywhere in the section puts the note under the footers.
    const cases: readonly (readonly [string, PersonRecord])[] = [
      ['a body line', { ...whole, bodies: [bodyOf(SENATE, { lines: [newer] })] }],
      ['a composition line', { ...whole, bodies: [bodyOf(SENATE, { composition: [newer] })] }],
      [
        'a family line',
        { ...whole, topics: [topicOf({ families: [claim({ lines: [...FAMILY_LINES, newer] })] })] },
      ],
      ['a larger-bills line', { ...whole, topics: [topicOf({ listedCount: 1, lines: [newer] })] }],
      ['a footer', { ...whole, footers: [...whole.footers, newer] }],
    ];
    for (const [name, record] of cases) {
      const { props, dropped } = presentRecordSection(record, PERSON, t, ctx, sectionBind());
      expect(dropped, name).toBe(1);
      expect(props.footers.note, name).toBe(NOTE);
      // No word of the unknown line reaches the page.
      expect(JSON.stringify(props), name).not.toContain('not_in_this_build');
    }
  });

  it('other topics only for the owner', () => {
    const record = recordOf({ topics: [topicOf({ listedCount: 1 })] });
    const otherTopics = [
      { issueId: 'topic-c', topicName: 'Fixture topic C' },
      { issueId: 'topic-d', topicName: 'Fixture topic D' },
    ];
    const onSelect = vi.fn<(issueId: string) => void>();
    // Every other reader: no list.
    expect(presentRecordSection(record, PERSON, t, ctx, sectionBind()).props.ownerReply).toBeNull();
    // The owner: the topics as given, in the order given, under the one label.
    const owner = presentRecordSection(
      record,
      PERSON,
      t,
      ctx,
      sectionBind({ ownerReply: { otherTopics, onSelect } }),
    ).props.ownerReply;
    expect(owner).toEqual({
      label: 'Reply on another topic',
      options: [
        { value: 'topic-c', label: 'Fixture topic C' },
        { value: 'topic-d', label: 'Fixture topic D' },
      ],
      onSelect,
    });
    // The owner with no topic left to reply on: no list either.
    expect(
      presentRecordSection(
        record,
        PERSON,
        t,
        ctx,
        sectionBind({ ownerReply: { otherTopics: [], onSelect } }),
      ).props.ownerReply,
    ).toBeNull();
  });

  it('the same section for everyone', () => {
    // What the section says does not depend on who reads it: with and without a session, the
    // words are the same, and only the controls that write differ.
    const record = recordOf({
      bodies: [bodyOf(SENATE)],
      topics: [
        topicOf({
          families: [claim()],
          listedCount: 9,
          moneyLine: moneyLine('names', { committees: COMMITTEES }),
        }),
      ],
    });
    const signedIn = presentRecordSection(record, PERSON, t, ctx, sectionBind()).props;
    const {
      index: _index,
      bodies: _bodies,
      ...topic
    } = topicBind({
      report: (target) =>
        target === null
          ? null
          : { label: 'Report a problem with the correction form', href: SUPPORT },
    });
    const signedOut = presentRecordSection(record, PERSON, t, ctx, sectionBind({ topic })).props;
    const said = (props: typeof signedIn): unknown =>
      JSON.parse(
        JSON.stringify(props, (key, value: unknown) => (key === 'report' ? undefined : value)),
      );
    expect(said(signedOut)).toEqual(said(signedIn));
    expect(signedOut.topics[0]?.families[0]?.report).toEqual({
      label: 'Report a problem with the correction form',
      href: SUPPORT,
    });
  });
});

// The record in depth. Every committee, office, agency, publisher and document here is invented.
const CHECKED_AT = '2026-10-30T12:00:00.000Z';
const NO_REPORT = (): ReportControl => null;

function seatOf(over: Partial<CommitteeSeatView> = {}): CommitteeSeatView {
  const url = 'https://legislature.example.org/committees/ways-and-means';
  return {
    committeeKey: 'zz-senate-ways-and-means',
    scope: 'ZZ',
    chamber: 'upper',
    name: 'Fixture Committee on Ways and Means',
    parent: null,
    role: 'chair',
    roleAsWritten: null,
    side: 'majority',
    rank: 1,
    url,
    sources: [{ sourceId: 'zz-legislature', url }],
    conflict: false,
    checkedAt: CHECKED_AT,
    line: line('record.committee_chair', { committee: 'Fixture Committee on Ways and Means' }),
    underReview: false,
    reportTarget: {
      targetType: 'committee_assignment',
      targetKey:
        'zz-senate-ways-and-means|openstates:ocd-person/00000000-0000-4000-8000-00000000d001',
    },
    ...over,
  };
}

function periodOf(over: Partial<AttendancePeriod> = {}): AttendancePeriod {
  return {
    bodyKey: 'zz-senate',
    bodyName: 'Fixture Senate',
    period: { kind: 'session', session: '2025-2026' },
    from: '2025-01-13',
    to: '2026-10-30',
    rollCallsHeld: 1190,
    recorded: 1190,
    present: 1182,
    missed: 8,
    excused: 6,
    complete: true,
    sourceUrl: 'https://legislature.example.org/journal/2025-2026',
    asOf: '2026-11-01',
    lines: [
      line('record.attendance', {
        present: 1182,
        count: 1190,
        from: '2025-01-13',
        to: '2026-10-30',
      }),
      line('record.attendance_excused', { count: 6 }),
    ],
    ...over,
  };
}

function actionOf(over: Partial<ExecutiveActionRow> = {}): ExecutiveActionRow {
  return {
    key: 'exec:ZZ:bill_signed:141',
    kind: 'bill_signed',
    scope: 'ZZ',
    office: { id: '01890000-0000-7000-8000-0000000000b4', title: 'Fixture State Governor' },
    person: { id: '01890000-0000-7000-8000-0000000000d4', name: 'Morgan Fixture' },
    holderBasis: 'term_dates',
    holderConflict: false,
    date: '2026-05-12',
    actionText: 'An act concerning fixture program 141',
    identifier: 'ZZ 141',
    title: 'An act concerning fixture program 141',
    number: null,
    agreementModel: null,
    measure: null,
    links: [
      {
        kind: 'source',
        url: 'https://governor.example.org/actions/141',
        host: 'governor.example.org',
      },
    ],
    checkedAt: CHECKED_AT,
    line: line('record.exec_signed', {
      identifier: 'ZZ 141',
      title: 'An act concerning fixture program 141',
    }),
    underReview: false,
    reportTarget: { targetType: 'executive_action', targetKey: 'exec:ZZ:bill_signed:141' },
    ...over,
  };
}

function documentOf(over: Partial<PersonDocument> = {}): PersonDocument {
  return {
    key: 'doc:ZZ:ethics-2026-03',
    family: 'ethics',
    kind: 'ethics_letter',
    publisher: { sourceId: 'zz-ethics', name: 'Fixture State Ethics Commission' },
    title: 'Letter closing complaint 2026-03',
    quote: 'The Commission will take no further action on this complaint.',
    year: 2026,
    date: '2026-08-21',
    disposition: null,
    documentUrl: 'https://ethics.example.org/documents/ethics-2026-03.pdf',
    sourceUrl: 'https://ethics.example.org/documents/ethics-2026-03',
    checkedAt: CHECKED_AT,
    underReview: false,
    reportTarget: { targetType: 'person_document', targetKey: 'doc:ZZ:ethics-2026-03' },
    ...over,
  };
}

function executiveOf(over: Partial<PersonExecutive> = {}): PersonExecutive {
  return {
    summary: [line('record.exec_summary', { year: 2026, signed: 212, vetoed: 9 })],
    latest: [actionOf()],
    total: 548,
    href: '/c/morgan-fixture/record/actions',
    ...over,
  };
}

describe('presentRecordLens', () => {
  it('two choices, in one order, and the value as given', () => {
    const onChange = vi.fn<(value: 'mine' | 'all') => void>();
    expect(presentRecordLens({ value: 'mine', onChange, shown: true }, t)).toEqual({
      label: 'Show',
      value: 'mine',
      options: [
        { value: 'mine', label: 'Your issues' },
        { value: 'all', label: 'All topics' },
      ],
      onChange,
      testID: 'record.lens',
    });
  });

  it('no lens without issues', () => {
    expect(presentRecordLens({ value: 'all', onChange: vi.fn(), shown: false }, t)).toBeNull();
  });
});

describe('presentCommitteeList', () => {
  it('each seat is its sent line, in the order sent, with its sources', () => {
    const rail = seatOf({
      committeeKey: 'zz-senate-transportation-rail',
      name: 'Fixture Subcommittee on Rail',
      role: 'other',
      roleAsWritten: 'Co-chair',
      parent: {
        committeeKey: 'zz-senate-transportation',
        name: 'Fixture Committee on Transportation',
      },
      line: line('record.committee_role', {
        role: 'Co-chair',
        committee: 'Fixture Subcommittee on Rail',
      }),
    });
    const report: ReportControl = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    const { props, dropped } = presentCommitteeList([rail, seatOf()], t, ctx, {
      report: (seat) => (seat === rail ? report : null),
      testID: 'record.body-0-committees',
    });
    expect(dropped).toBe(0);
    expect(props).toEqual({
      title: 'Committees',
      seats: [
        {
          key: 'zz-senate-transportation-rail:0',
          line: 'Co-chair, Fixture Subcommittee on Rail.',
          parent: 'Fixture Committee on Transportation',
          sources: [
            {
              host: 'legislature.example.org',
              url: 'https://legislature.example.org/committees/ways-and-means',
            },
          ],
          report,
          underReview: null,
        },
        {
          key: 'zz-senate-ways-and-means:1',
          line: 'Chair, Fixture Committee on Ways and Means.',
          parent: null,
          sources: [
            {
              host: 'legislature.example.org',
              url: 'https://legislature.example.org/committees/ways-and-means',
            },
          ],
          report: null,
          underReview: null,
        },
      ],
      testID: 'record.body-0-committees',
    });
  });

  it('a seat two sources disagree on shows both sources', () => {
    const seat = seatOf({
      conflict: true,
      sources: [
        { sourceId: 'zz-legislature', url: 'https://legislature.example.org/committees/a' },
        { sourceId: 'zz-roster', url: 'https://roster.example.org/members' },
        { sourceId: 'zz-roster-again', url: 'https://roster.example.org/members' },
      ],
    });
    const { props } = presentCommitteeList([seat], t, ctx, { report: NO_REPORT, testID: 'x.y' });
    expect(props?.seats[0]?.sources.map((source) => source.host)).toEqual([
      'legislature.example.org',
      'roster.example.org',
    ]);
  });

  it('a held seat is the notice alone, with no source and no report control', () => {
    const held = seatOf({ underReview: true, line: line('record.under_review', {}) });
    const report = vi.fn<(seat: CommitteeSeatView) => ReportControl>(() => ({
      label: 'Report a problem',
      onPress: vi.fn<() => void>(),
    }));
    const { props, dropped } = presentCommitteeList([held], t, ctx, { report, testID: 'x.y' });
    expect(dropped).toBe(0);
    expect(props?.seats).toEqual([
      {
        key: 'zz-senate-ways-and-means:0',
        line: 'Under review',
        parent: null,
        sources: [],
        report: null,
        underReview: 'Under review',
      },
    ]);
    expect(report).not.toHaveBeenCalled();
  });

  it('a template this build lacks drops the line and counts it', () => {
    const newer = seatOf({ line: unworded('record.committee_newer') });
    expect(
      presentCommitteeList([newer, seatOf()], t, ctx, { report: NO_REPORT, testID: 'x.y' }),
    ).toMatchObject({ props: { seats: [{ key: 'zz-senate-ways-and-means:1' }] }, dropped: 1 });
    // Nothing left to draw: no list, and no bare label.
    expect(presentCommitteeList([newer], t, ctx, { report: NO_REPORT, testID: 'x.y' })).toEqual({
      props: null,
      dropped: 1,
    });
  });
});

describe('presentAttendance', () => {
  it('the sent sentences per period, with the page they are counted from', () => {
    const earlier = periodOf({
      period: { kind: 'session', session: '2023-2024' },
      excused: null,
      lines: [
        line('record.attendance', {
          present: 1001,
          count: 1044,
          from: '2023-01-09',
          to: '2024-12-20',
        }),
      ],
      sourceUrl: 'https://legislature.example.org/journal/2023-2024',
    });
    expect(presentAttendance([periodOf(), earlier], t)).toEqual({
      periods: [
        {
          lines: [
            'Voted on 1,182 of 1,190 roll calls held from Monday, January 13, 2025 to Friday, October 30, 2026.',
            '6 absences were excused.',
          ],
          source: {
            host: 'legislature.example.org',
            url: 'https://legislature.example.org/journal/2025-2026',
          },
        },
        {
          lines: [
            'Voted on 1,001 of 1,044 roll calls held from Monday, January 9, 2023 to Friday, December 20, 2024.',
          ],
          source: {
            host: 'legislature.example.org',
            url: 'https://legislature.example.org/journal/2023-2024',
          },
        },
      ],
      dropped: 0,
    });
  });

  it('no figure is made from the counts', () => {
    // The period's counts are sent beside its lines; only the lines are drawn.
    const said = JSON.stringify(presentAttendance([periodOf()], t));
    expect(said).not.toMatch(/%|percent/i);
    expect(said).not.toContain('"missed"');
  });

  it('a template this build lacks drops the line and counts it', () => {
    const newer = periodOf({ lines: [unworded('record.attendance_newer')] });
    expect(presentAttendance([newer], t)).toEqual({ periods: [], dropped: 1 });
  });
});

describe('presentRecordService', () => {
  const bodies = [
    { bodyKey: 'zz-senate', scope: 'ZZ', relation: 'current' },
    { bodyKey: 'zz-house', scope: 'ZZ', relation: 'prior_office' },
  ] as const;

  it('attendance under the body it names, seats under the current body of their scope', () => {
    const service = {
      personId: '01890000-0000-7000-8000-0000000000d1',
      committees: [seatOf()],
      attendance: [periodOf(), periodOf({ bodyKey: 'zz-house', bodyName: 'Fixture House' })],
    };
    const placed = presentRecordService(service, bodies, t, ctx, { seatReport: NO_REPORT });
    expect(placed.dropped).toBe(0);
    expect(placed.rest).toEqual([]);
    expect([...placed.bodies.keys()]).toEqual(['zz-senate', 'zz-house']);
    expect(placed.bodies.get('zz-senate')).toMatchObject({
      attendance: { testID: 'record.body-0-attendance' },
      committees: { testID: 'record.body-0-committees' },
    });
    expect(placed.bodies.get('zz-house')).toMatchObject({
      attendance: { testID: 'record.body-1-attendance' },
      committees: null,
    });
  });

  it('what fits no body of the record stands after them, under the name sent', () => {
    const service = {
      personId: '01890000-0000-7000-8000-0000000000d1',
      committees: [seatOf({ scope: 'US' })],
      attendance: [periodOf({ bodyKey: 'zz-council', bodyName: 'Fixture City Council' })],
    };
    const placed = presentRecordService(service, bodies, t, ctx, { seatReport: NO_REPORT });
    expect(placed.bodies.size).toBe(0);
    expect(placed.rest).toMatchObject([
      {
        id: 'attendance:zz-council',
        name: 'Fixture City Council',
        depth: { attendance: { testID: 'record.body-2-attendance' }, committees: null },
      },
      {
        id: 'committees',
        name: null,
        depth: { attendance: null, committees: { testID: 'record.body-3-committees' } },
      },
    ]);
  });

  it('nothing for a person with no service read', () => {
    expect(presentRecordService(null, bodies, t, ctx, { seatReport: NO_REPORT })).toEqual({
      bodies: new Map(),
      rest: [],
      dropped: 0,
    });
  });
});

describe('presentExecActionRow', () => {
  it('the act is its sent line, with its date and its official pages', () => {
    const order = actionOf({
      kind: 'executive_order',
      identifier: null,
      number: '2026-07',
      title: 'Fixture order on the state water plan',
      date: '2026-03-02',
      links: [
        {
          kind: 'source',
          url: 'https://governor.example.org/actions/7',
          host: 'governor.example.org',
        },
        {
          kind: 'document',
          url: 'https://governor.example.org/orders/7.pdf',
          host: 'governor.example.org',
        },
      ],
      line: line('record.exec_order', {
        number: '2026-07',
        title: 'Fixture order on the state water plan',
      }),
    });
    expect(
      presentExecActionRow(order, t, ctx, { report: null, testID: 'record.executive-row-0' }),
    ).toEqual({
      props: {
        line: 'Issued Executive Order 2026-07, "Fixture order on the state water plan".',
        date: 'Monday, March 2, 2026',
        links: [
          {
            id: '0',
            label: 'Official record · governor.example.org',
            host: null,
            url: 'https://governor.example.org/actions/7',
          },
          {
            id: '1',
            label: 'Open the document',
            host: 'governor.example.org',
            url: 'https://governor.example.org/orders/7.pdf',
          },
        ],
        report: null,
        underReview: null,
        testID: 'record.executive-row-0',
      },
      dropped: 0,
    });
  });

  it('a signature and a veto differ only in their sentence', () => {
    const signed = presentExecActionRow(actionOf(), t, ctx, { report: null, testID: 'x.y' }).props;
    const vetoed = presentExecActionRow(
      actionOf({
        kind: 'bill_vetoed',
        line: line('record.exec_vetoed', {
          identifier: 'ZZ 141',
          title: 'An act concerning fixture program 141',
        }),
      }),
      t,
      ctx,
      { report: null, testID: 'x.y' },
    ).props;
    expect(signed?.line).toBe('Signed ZZ 141, "An act concerning fixture program 141".');
    expect(vetoed?.line).toBe('Vetoed ZZ 141, "An act concerning fixture program 141".');
    expect({ ...vetoed, line: null }).toEqual({ ...signed, line: null });
  });

  it('a held action is under review', () => {
    const report: ReportControl = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    const held = actionOf({ line: line('record.under_review', {}) });
    expect(
      presentExecActionRow(held, t, ctx, { report, testID: 'record.executive-row-1' }),
    ).toEqual({
      props: {
        line: null,
        date: null,
        links: [],
        report: null,
        underReview: 'Under review',
        testID: 'record.executive-row-1',
      },
      dropped: 0,
    });
  });

  it('a template this build lacks drops the line and counts it', () => {
    const newer = actionOf({ line: unworded('record.exec_newer') });
    expect(presentExecActionRow(newer, t, ctx, { report: null, testID: 'x.y' })).toEqual({
      props: null,
      dropped: 1,
    });
  });
});

describe('presentExecutive', () => {
  it('the summary as sent, the latest acts and the way to all of them', () => {
    const { props, dropped } = presentExecutive(executiveOf(), t, ctx, { report: NO_REPORT });
    expect(dropped).toBe(0);
    expect(props).toMatchObject({
      title: 'Executive actions',
      summary: ['In 2026: 212 signed into law, 9 vetoed.'],
      rows: [{ testID: 'record.executive-row-0' }],
      all: {
        label: 'See all 548 actions',
        href: '/c/morgan-fixture/record/actions',
        testID: 'record.executive-all',
      },
      testID: 'record.executive',
    });
  });

  it('no way to the list where the block shows every act', () => {
    const { props } = presentExecutive(executiveOf({ summary: [], total: 1 }), t, ctx, {
      report: NO_REPORT,
    });
    expect(props?.all).toBeNull();
    expect(props?.summary).toEqual([]);
    expect(props?.rows).toHaveLength(1);
  });

  it('a template this build lacks drops the line and counts it', () => {
    const newer = executiveOf({
      summary: [unworded('record.exec_summary_newer')],
      latest: [actionOf({ line: unworded('record.exec_newer') })],
      total: 1,
    });
    expect(presentExecutive(newer, t, ctx, { report: NO_REPORT })).toEqual({
      props: null,
      dropped: 2,
    });
  });
});

describe('presentDocumentRow', () => {
  it('the document itself: title as filed, publisher, date, its own words and its link', () => {
    const report: ReportControl = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    expect(
      presentDocumentRow(documentOf({ disposition: 'Closed with no finding' }), t, ctx, {
        report,
        testID: 'record.document-0',
      }),
    ).toEqual({
      props: {
        title: 'Letter closing complaint 2026-03',
        quote: '"The Commission will take no further action on this complaint."',
        meta: 'Fixture State Ethics Commission · Friday, August 21, 2026',
        link: {
          label: 'Open the document',
          host: 'ethics.example.org',
          url: 'https://ethics.example.org/documents/ethics-2026-03.pdf',
        },
        report,
        underReview: null,
        testID: 'record.document-0',
      },
      dropped: 0,
    });
  });

  it('a filing with no quote and no day keeps what it has', () => {
    const filing = documentOf({ quote: null, date: null, year: 2025 });
    expect(presentDocumentRow(filing, t, ctx, { report: null, testID: 'x.y' }).props).toMatchObject(
      {
        quote: null,
        meta: 'Fixture State Ethics Commission · 2025',
      },
    );
    const undated = documentOf({ date: null, year: null });
    expect(presentDocumentRow(undated, t, ctx, { report: null, testID: 'x.y' }).props?.meta).toBe(
      'Fixture State Ethics Commission',
    );
  });

  it('a held document keeps its title and shows the notice in place of the rest', () => {
    const report: ReportControl = { label: 'Report a problem', onPress: vi.fn<() => void>() };
    const held = documentOf({ underReview: true, quote: null });
    expect(presentDocumentRow(held, t, ctx, { report, testID: 'x.y' }).props).toEqual({
      title: 'Letter closing complaint 2026-03',
      quote: null,
      meta: 'Fixture State Ethics Commission · Friday, August 21, 2026',
      link: null,
      report: null,
      underReview: 'Under review',
      testID: 'x.y',
    });
  });

  it('the families in the order sent, disclosures first', () => {
    const disclosure = documentOf({
      key: 'doc:ZZ:fd-2026',
      family: 'financial_disclosure',
      title: 'Statement of financial interests, 2025',
      quote: null,
    });
    const { props, dropped } = presentDocuments(
      {
        personId: '01890000-0000-7000-8000-0000000000d1',
        financialDisclosures: [disclosure],
        ethics: [documentOf()],
        asOf: CHECKED_AT,
      },
      t,
      ctx,
      { report: NO_REPORT },
    );
    expect(dropped).toBe(0);
    expect(props?.title).toBe('Disclosures and ethics records');
    expect(props?.rows.map((row) => [row.testID, row.title])).toEqual([
      ['record.document-0', 'Statement of financial interests, 2025'],
      ['record.document-1', 'Letter closing complaint 2026-03'],
    ]);
    // A person with no document: no block and no bare heading.
    expect(
      presentDocuments(
        {
          personId: '01890000-0000-7000-8000-0000000000d1',
          financialDisclosures: [],
          ethics: [],
          asOf: null,
        },
        t,
        ctx,
        { report: NO_REPORT },
      ),
    ).toEqual({ props: null, dropped: 0 });
  });
});

describe('where a vote was read', () => {
  const MINUTES = 'Ordinance FX 2026-0117 passed on a vote of four to three.';

  it('the source line is the last marker before the local line, under its own id', () => {
    const row = voteRow({
      contest: 'lopsided',
      sourceLine: line('record.from_minutes', { date: '2026-03-04' }),
      localLine: line('record.approved_unanimous', { yes: 7, no: 0 }),
    });
    const { props, dropped } = presentVoteRow(
      row,
      t,
      ctx,
      rowBind({ sourceTestID: 'record.vote-source-0' }),
    );
    expect(dropped).toBe(0);
    expect(props.markers).toEqual([
      'Lopsided vote',
      'From the published minutes of Wednesday, March 4, 2026.',
      'Approved 7-0.',
    ]);
    expect(props.sourceMarker).toEqual({ index: 1, testID: 'record.vote-source-0' });
    const legistar = voteRow({
      sourceLine: line('record.from_legistar', { body: 'Fixture City Council' }),
    });
    expect(presentVoteRow(legistar, t, ctx, rowBind()).props).toMatchObject({
      markers: ['From the Fixture City Council voting record.'],
      sourceMarker: { index: 0, testID: 'record.vote-0-source' },
    });
  });

  it('a row from a vote source carries no marker', () => {
    expect(presentVoteRow(voteRow(), t, ctx, rowBind()).props.sourceMarker).toBeUndefined();
  });

  it('a template this build lacks drops the line and counts it', () => {
    const newer = voteRow({ sourceLine: unworded('record.from_newer') });
    const { props, dropped } = presentVoteRow(newer, t, ctx, rowBind());
    expect(dropped).toBe(1);
    expect(props.markers).toEqual([]);
    expect(props.sourceMarker).toBeUndefined();
  });

  it("the detail quotes the minutes' own sentence", () => {
    const row = voteRow({ readFrom: 'minutes', sourceQuote: MINUTES });
    expect(presentVoteRowDetail(row, t, ctx, detailBind()).minutes).toEqual({
      label: 'In the minutes',
      quote: `"${MINUTES}"`,
    });
    expect(presentVoteRowDetail(voteRow(), t, ctx, detailBind()).minutes).toBeUndefined();
  });
});

describe('the lens over the topics', () => {
  it("only the lens's topics are listed, each at its place in the record", () => {
    const first = topicOf({ listedCount: 2 });
    const second = topicOf({ issueId: 'topic-b', topicName: 'Fixture topic B', listedCount: 1 });
    const record = recordOf({ bodies: [bodyOf(SENATE)], topics: [first, second] });
    const mine = presentRecordSection(record, PERSON, t, ctx, sectionBind({ topics: [second] }));
    expect(mine.props.topics.map((topic) => [topic.testID, topic.name])).toEqual([
      ['record.topic-1', 'Fixture topic B'],
    ]);
    // The lens hides topics and nothing else: the bodies and the footers stand as they were.
    const all = presentRecordSection(record, PERSON, t, ctx, sectionBind());
    expect(mine.props.bodies).toEqual(all.props.bodies);
    expect(mine.props.footers).toEqual(all.props.footers);
    expect(all.props.topics.map((topic) => topic.testID)).toEqual([
      'record.topic-0',
      'record.topic-1',
    ]);
  });

  it('lines the other parts left out reach the one note at the foot', () => {
    const record = recordOf({ bodies: [bodyOf(SENATE)] });
    expect(
      presentRecordSection(record, PERSON, t, ctx, sectionBind()).props.footers.note,
    ).toBeNull();
    const { props, dropped } = presentRecordSection(
      record,
      PERSON,
      t,
      ctx,
      sectionBind({ alsoDropped: 2 }),
    );
    expect(dropped).toBe(2);
    expect(props.footers.note).toBe('Some lines need a newer version of the app.');
  });
});
