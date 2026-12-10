import { createI18n } from '@citizenrun/shared';
import type { FamilyClaim, PersonQuote, PersonReply, RecordVoteRow } from '@citizenrun/shared';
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
  presentFamilyLines,
  presentOwnWords,
  presentRecordPointer,
  presentReplyBlock,
  presentVoteRow,
  presentVoteRowDetail,
} from './present-record';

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
        accessibilityLabel: 'Sources for this vote',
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

  it('a local line is never read', () => {
    const local = voteRow({ localLine: line('record.procedural_vote', {}) });
    const { props, dropped } = presentVoteRow(local, t, ctx, rowBind());
    expect(JSON.stringify(props)).not.toContain('A vote on procedure');
    expect(dropped).toBe(0);
    // The row is what it is without the line.
    expect({ ...props, receipt: null }).toEqual({
      ...presentVoteRow(voteRow(), t, ctx, rowBind()).props,
      receipt: null,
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
