import type { RecordTopic, RecordVoteRow } from '@citizenrun/shared';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import { RECORD_COVERAGE_HREF, RECORD_METHOD_HREF, topicListHref } from './constants';
import { publicPageVisitor } from './public-page-states';
import {
  DANA,
  FIXTURE_AS_OF,
  FOOTERS,
  FX_LOCAL_BODY,
  ROBIN,
  SENATE,
  TOPIC_A,
  TOPIC_C,
  body,
  record,
  line,
  moneyLine,
  quote,
  topic,
} from './record-fixture-builders';
import { initialBody, issueBodies, topicOf } from './record-issue.build';
import type {
  RecordIssueBody,
  RecordIssueReadyData,
  RecordIssueViewModel,
} from './record-issue.types';
import { fundingTopicHref } from './record-section.build';
import { recordDirected, recordPriorOffice } from './record-section.fixtures';
import {
  reportIdleSignedIn,
  reportLoggedOut,
  reportMeasureRecentlyReviewed,
  reportOpenLabel,
} from './report-flow-states';
import { dayBefore, provisionQuote, voteRow } from './vote-fixture-builders';

// SCR-c-slug-record-issue's states: Dana Fixture's receipts on topic A in the invented senate of ZZ.
// Rows are newest first, as the server sends them.

const SHARE_MENU_CLOSED: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};

/** Topic A of the directed record, with its family lines, as the section sends it. */
function directedTopicA(): RecordTopic {
  if (recordDirected === null || recordDirected.status !== 'ready') {
    throw new RangeError('recordDirected is a ready section');
  }
  const found = recordDirected.data.record.topics.find((each) => each.issueId === TOPIC_A.issueId);
  if (found === undefined) {
    throw new RangeError('recordDirected holds topic A');
  }
  return found;
}

const TOPIC_A_DIRECTED = directedTopicA();

const DIRECTED_BODY: RecordIssueBody = {
  bodyKey: SENATE.key,
  name: SENATE.name,
  stage: 'directed',
  asOf: FIXTURE_AS_OF,
};

const MOTIONS = [
  'On final passage',
  'On the motion to proceed to the bill',
  'On final passage as amended',
  'On third reading and final passage',
  'On final passage',
  'On the motion to concur in the house amendments',
] as const;

/** Six directed rows, ZZ 101 to ZZ 106, newest first, each counted with its effect line. */
const DIRECTED_ROWS: readonly RecordVoteRow[] = MOTIONS.map((motion, index) =>
  voteRow({ n: 101 + index, date: dayBefore(index * 21), motion }),
);

type Paged = RecordIssueReadyData['votes'];

function paged(items: readonly RecordVoteRow[], status: Paged['status'] = 'end'): Paged {
  return { items, status, onEndReached: noop, onRetryMore: noop };
}

const SECTION: RecordIssueReadyData['section'] = {
  personName: DANA.name,
  fundingHref: (input) => fundingTopicHref(DANA.slug, input),
  topicListHref,
  quoteHistory: {
    issueId: null,
    quotes: { items: [], status: 'loading', onEndReached: noop, onRetryMore: noop },
    onOpen: noop,
    onClose: noop,
  },
  reply: null,
  report: reportIdleSignedIn,
  share: { onShare: noop },
  onOpenLink: noop,
  methodHref: RECORD_METHOD_HREF,
  coverageHref: RECORD_COVERAGE_HREF,
};

const READY: RecordIssueReadyData = {
  person: {
    id: DANA.id,
    name: DANA.name,
    slug: DANA.slug,
    href: `/c/${DANA.slug}`,
    recordHref: `/c/${DANA.slug}/record`,
  },
  topic: TOPIC_A_DIRECTED,
  bodies: [DIRECTED_BODY],
  bodyKey: null,
  onSelectBody: noop,
  group: 'votes',
  onSelectGroup: noop,
  votes: paged(DIRECTED_ROWS),
  footers: FOOTERS,
  measureHref: (slug) => '/measures/' + slug,
  section: SECTION,
  shareMenu: SHARE_MENU_CLOSED,
  focus: null,
  publicPage: null,
  onRefresh: noop,
};

function ready(
  over: Partial<RecordIssueReadyData> = {},
  state: { stale?: boolean } = {},
): RecordIssueViewModel {
  return {
    status: 'ready',
    data: { ...READY, ...over },
    refreshing: false,
    stale: state.stale ?? false,
  };
}

/** The directed rows with one row replaced. */
function withRow(index: number, row: RecordVoteRow): readonly RecordVoteRow[] {
  return DIRECTED_ROWS.map((each, at) => (at === index ? row : each));
}

export const recordIssueLoading: RecordIssueViewModel = { status: 'loading' };

// A directed body: the family lines, and rows with their effect and counted lines.
export const recordIssueDirected: RecordIssueViewModel = ready();

// A listed body: the vote, the tally and the party tallies; no effect and no counted line.
export const recordIssueListed: RecordIssueViewModel = ready({
  topic: topic({ topic: TOPIC_A, listedCount: 4 }),
  bodies: [{ ...DIRECTED_BODY, stage: 'listed' }],
  votes: paged(
    DIRECTED_ROWS.slice(0, 4).map((row) => ({
      ...row,
      label: row.label === null ? null : { ...row.label, status: 'tagged', effect: null },
      counted: null,
      notCountedReason: null,
    })),
  ),
});

// A point of order, then a motion under a fast-track statute: the first says what a yes did; the
// second is counted, its motion named.
export const recordIssueProcedural: RecordIssueViewModel = ready({
  votes: paged([
    voteRow({
      n: 107,
      date: dayBefore(3),
      motion: 'On the point of order that the bill violates the single-subject rule',
      kind: 'procedure',
      plainWords: line('record.yes_stopped_measure'),
      counted: false,
      notCountedReason: 'motion_kind',
    }),
    voteRow({
      n: 108,
      date: dayBefore(40),
      motion: 'On the motion to discharge the joint resolution under the fixture review statute',
      kind: 'fast_track',
    }),
    ...DIRECTED_ROWS.slice(0, 2),
  ]),
});

// A 412-10 roll call: the lopsided marker, listed and not counted, with its reason.
export const recordIssueLopsided: RecordIssueViewModel = ready({
  votes: paged(
    withRow(
      1,
      voteRow({
        n: 102,
        date: dayBefore(21),
        motion: MOTIONS[1],
        tallies: { yes: 412, no: 10, present: 0, notVoting: 12 },
        partyTallies: [
          { party: 'Democratic', yes: 210, no: 2 },
          { party: 'Republican', yes: 202, no: 8 },
        ],
        contest: 'lopsided',
        counted: false,
        notCountedReason: 'not_contested',
      }),
    ),
  ),
});

/** Topic A with larger bills: two measures that touch it among other provisions. */
const TOPIC_A_LARGER: RecordTopic = { ...TOPIC_A_DIRECTED, largerCount: 2 };

// The second tab: larger or mixed bills, each with the quote of its provision, never counted.
export const recordIssueLarger: RecordIssueViewModel = ready({
  topic: TOPIC_A_LARGER,
  group: 'larger',
  votes: paged(
    [108, 109].map((n, index) => {
      const row = voteRow({ n, date: dayBefore(30 + index * 45) });
      return {
        ...row,
        measure: {
          ...row.measure,
          title: `The general appropriations act, part ${String(index + 1)}`,
        },
        label:
          row.label === null
            ? null
            : { ...row.label, quote: provisionQuote(TOPIC_A), effect: null },
        group: 'larger' as const,
        counted: false,
        notCountedReason: 'mixed' as const,
      };
    }),
  ),
});

// Absent, excused and not voting: each as recorded, never as a vote for or against.
export const recordIssueNotVoting: RecordIssueViewModel = ready({
  votes: paged([
    voteRow({ n: 101, option: 'absent', counted: false, notCountedReason: null }),
    voteRow({
      n: 102,
      date: dayBefore(21),
      option: 'excused',
      counted: false,
      notCountedReason: null,
    }),
    voteRow({
      n: 103,
      date: dayBefore(42),
      option: 'not_voting',
      counted: false,
      notCountedReason: null,
    }),
    ...DIRECTED_ROWS.slice(3),
  ]),
});

// A text that changed after the vote: the marker, and not counted for that reason.
export const recordIssueTextChanged: RecordIssueViewModel = ready({
  votes: paged(
    withRow(
      0,
      voteRow({ n: 101, textChanged: true, counted: false, notCountedReason: 'text_changed' }),
    ),
  ),
});

/** A held row: the vote and the label are left out, the measure, date, body and motion kept. */
function heldVote(row: RecordVoteRow): RecordVoteRow {
  return {
    ...row,
    reportTargets: row.reportTargets.slice(0, 1),
    option: null,
    label: null,
    counted: null,
    notCountedReason: null,
    underReview: true,
  };
}

// One held vote: Under review in place of the vote and the label.
export const recordIssueVoteUnderReview: RecordIssueViewModel = ready({
  votes: paged(withRow(2, heldVote(voteRow({ n: 103, date: dayBefore(42), motion: MOTIONS[2] })))),
});

// A held measure: its rows keep the vote, the tally and the party tallies, and lose the label.
export const recordIssueMeasureUnderReview: RecordIssueViewModel = ready({
  votes: paged(
    withRow(1, {
      ...voteRow({ n: 102, date: dayBefore(21), motion: MOTIONS[1] }),
      label: null,
      counted: null,
      notCountedReason: null,
      underReview: true,
    }),
  ),
});

// A source with no party: no party-tally line.
export const recordIssueNoPartyTallies: RecordIssueViewModel = ready({
  votes: paged(DIRECTED_ROWS.map((row) => ({ ...row, partyTallies: null }))),
});

// A null result and null present and not-voting counts: the unknown tag for the result.
export const recordIssueAllUnknown: RecordIssueViewModel = ready({
  votes: paged(
    DIRECTED_ROWS.slice(0, 3).map((row) => ({
      ...row,
      result: null,
      tallies: { ...row.tallies, present: null, notVoting: null },
    })),
  ),
});

// A topic with own words and a topic line and no listed row: the empty line under the header.
export const recordIssueEmptyGroup: RecordIssueViewModel = ready({
  topic: topic({
    topic: TOPIC_A,
    listedCount: 0,
    ownWords: quote({ topic: TOPIC_A }),
    moneyLine: moneyLine('none', { checked: 12, unchecked: 0, through: '2026-09-30' }),
  }),
  votes: paged([], 'end'),
});

/** Twenty rows, the first page of a long topic. */
const TWENTY_ROWS: readonly RecordVoteRow[] = Array.from({ length: 20 }, (_each, index) =>
  voteRow({ n: 110 + index, date: dayBefore(index * 9) }),
);

// Paging failed after the first page: an error notice with "Try again".
export const recordIssueMoreFailed: RecordIssueViewModel = ready({
  topic: { ...TOPIC_A_DIRECTED, listedCount: 34 },
  votes: paged(TWENTY_ROWS, 'moreFailed'),
});

export const recordIssueNotFound: RecordIssueViewModel = { status: 'notFound' };

// The web with no session: the public footer, and "Report a problem" is the correction form's link.
export const recordIssueLoggedOut: RecordIssueViewModel = ready({
  section: { ...SECTION, report: reportLoggedOut },
  publicPage: publicPageVisitor,
});

export const recordIssueError: RecordIssueViewModel = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
};

export const recordIssueOffline: RecordIssueViewModel = { status: 'offline', onRetry: noop };

export const recordIssueStale: RecordIssueViewModel = ready({}, { stale: true });

// Opened from a shared receipt: the fourth row is the one the link names.
export const recordIssueVoteFocused: RecordIssueViewModel = ready({
  focus: { param: 'vote', value: DIRECTED_ROWS[3]?.rollCallKey ?? '' },
});

// The report sheet open on a measure's label.
export const recordIssueReportLabel: RecordIssueViewModel = ready({
  section: { ...SECTION, report: reportOpenLabel },
});

// The measure was reviewed in the last 30 days: the sheet's error notice.
export const recordIssueRecentlyReviewed: RecordIssueViewModel = ready({
  section: { ...SECTION, report: reportMeasureRecentlyReviewed },
});

const PRIOR = recordPriorOffice.data.record;
const PRIOR_BODIES = issueBodies(PRIOR);
const PRIOR_TOPIC = topicOf(PRIOR, TOPIC_A.issueId);
if (PRIOR_TOPIC === null) throw new RangeError('the earlier office has votes on topic A');

export const recordIssueTwoBodies = ready({
  topic: PRIOR_TOPIC,
  bodies: PRIOR_BODIES,
  bodyKey: initialBody(PRIOR_BODIES, null),
  votes: paged(DIRECTED_ROWS.slice(0, 3)),
  footers: PRIOR.footers,
});

const COUNCIL = { key: FX_LOCAL_BODY, name: 'Fixture City Council', scope: 'ZZ' };
const CITY_HOST = 'fixturecity.example.org';
const LOCAL_TOPIC = topic({ person: ROBIN, topic: TOPIC_C, listedCount: 3 });
const LOCAL = record({
  person: ROBIN,
  bodies: [
    body({ body: COUNCIL, tier: 'local', stage: 'listed', years: { from: 2026, to: 2026 } }),
  ],
  topics: [LOCAL_TOPIC],
});

function localVote(o: {
  vote: string;
  matter: string;
  date: string;
  number: string;
  title: string;
  quote: string;
  option: 'yes' | 'no';
  yes: number;
  no: number;
  contest: 'unanimous' | 'contested';
  localLine: RecordVoteRow['localLine'];
}): RecordVoteRow {
  const identifier = `FX 2026-${o.number}`;
  return voteRow({
    person: ROBIN,
    body: COUNCIL,
    topic: TOPIC_C,
    rollCallKey: `${FX_LOCAL_BODY}:${o.vote}`,
    date: o.date,
    measure: {
      key: `${FX_LOCAL_BODY}:${o.matter}`,
      slug: `zz-2026-fx-2026-${o.number}-0c1d2e3f`,
      identifier,
      title: o.title,
    },
    motion: 'Adopt',
    option: o.option,
    result: 'Adopted',
    contest: o.contest,
    tallies: { yes: o.yes, no: o.no, present: null, notVoting: null },
    partyTallies: null,
    label: {
      status: 'tagged',
      issueId: TOPIC_C.issueId,
      familyId: null,
      quote: o.quote,
      quoteSource: `${identifier}, section 2`,
      method: 'tag_only',
      confidence: 'medium',
      effect: null,
    },
    counted: null,
    notCountedReason: null,
    localLine: o.localLine,
    links: [
      { kind: 'roll_call', host: CITY_HOST, url: `https://${CITY_HOST}/votes/${o.vote}` },
      { kind: 'measure', host: CITY_HOST, url: `https://${CITY_HOST}/matters/${o.matter}` },
    ],
  });
}

export const recordIssueLocal = ready({
  person: {
    id: ROBIN.id,
    name: ROBIN.name,
    slug: ROBIN.slug,
    href: `/c/${ROBIN.slug}`,
    recordHref: LOCAL.itemUrl,
  },
  section: {
    ...SECTION,
    personName: ROBIN.name,
    fundingHref: (input) => fundingTopicHref(ROBIN.slug, input),
  },
  topic: LOCAL_TOPIC,
  bodies: issueBodies(LOCAL),
  bodyKey: null,
  footers: LOCAL.footers,
  votes: paged([
    localVote({
      vote: '1003',
      matter: '5003',
      date: '2026-09-15',
      number: '0103',
      title: 'An ordinance approving a fixture tax abatement',
      quote: 'a property tax abatement of ten years',
      option: 'yes',
      yes: 7,
      no: 0,
      contest: 'unanimous',
      localLine: line('record.approved_unanimous', { yes: 7, no: 0 }),
    }),
    localVote({
      vote: '1002',
      matter: '5002',
      date: '2026-08-04',
      number: '0088',
      title: 'A resolution approving a fixture utility rate change',
      quote: 'a rate change for fixture utility customers',
      option: 'no',
      yes: 5,
      no: 2,
      contest: 'contested',
      localLine: null,
    }),
    localVote({
      vote: '1001',
      matter: '5001',
      date: '2026-06-17',
      number: '0061',
      title: 'An ordinance rezoning a fixture parcel for a data center',
      quote: 'rezoning the parcel for a data center',
      option: 'yes',
      yes: 6,
      no: 0,
      contest: 'unanimous',
      localLine: line('record.approved_unanimous', { yes: 6, no: 0 }),
    }),
  ]),
});

/** The council's rows as the Legistar record holds them: each marked with where it was read. */
const LEGISTAR_LINE = line('record.from_legistar', { body: COUNCIL.name });

/** The local page of the council member, with these rows. */
function localPage(rows: readonly RecordVoteRow[]): RecordIssueViewModel {
  if (recordIssueLocal.status !== 'ready') {
    throw new RangeError('recordIssueLocal is a ready page');
  }
  return { ...recordIssueLocal, data: { ...recordIssueLocal.data, votes: paged(rows) } };
}

export const recordLegistarVotes = localPage(
  recordIssueLocal.status === 'ready'
    ? recordIssueLocal.data.votes.items.map((row) => ({ ...row, sourceLine: LEGISTAR_LINE }))
    : [],
);

/** A row read from the council's published minutes: its printed sentence and its marker. */
function minutesVote(o: {
  vote: string;
  matter: string;
  date: string;
  number: string;
  title: string;
  quote: string;
  option: 'yes' | 'no';
  yes: number;
  no: number;
  contest: 'unanimous' | 'contested';
  minutes: string;
}): RecordVoteRow {
  return {
    ...localVote({ ...o, localLine: null }),
    links: [
      {
        kind: 'roll_call',
        host: CITY_HOST,
        url: `https://${CITY_HOST}/minutes/${o.date}.pdf`,
      },
      { kind: 'measure', host: CITY_HOST, url: `https://${CITY_HOST}/matters/${o.matter}` },
    ],
    readFrom: 'minutes',
    sourceQuote: o.minutes,
    sourceLine: line('record.from_minutes', { date: o.date }),
  };
}

export const recordMinutesVotes = localPage([
  minutesVote({
    vote: '2002',
    matter: '6002',
    date: '2026-03-04',
    number: '0142',
    title: 'A resolution approving a fixture park lease',
    quote: 'a lease of the fixture park to the parks district',
    option: 'yes',
    yes: 5,
    no: 2,
    contest: 'contested',
    minutes:
      'Resolution FX 2026-0142 was adopted by the following vote: five ayes, two noes, no abstentions.',
  }),
  minutesVote({
    vote: '2001',
    matter: '6001',
    date: '2026-02-18',
    number: '0117',
    title: 'An ordinance amending the fixture parking code',
    quote: 'parking time limits on fixture streets',
    option: 'no',
    yes: 4,
    no: 3,
    contest: 'contested',
    minutes: 'Ordinance FX 2026-0117 passed on a vote of four to three.',
  }),
]);
