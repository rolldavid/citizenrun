import type { PersonRecord, RecordTopic } from '@citizenrun/shared';
import type { RenderedLine } from '@citizenrun/shared/record';

import { noop } from '@/lib/view-models/__fixtures__/common';

import type { ShareMenuViewModel } from '../data/share';

import { RECORD_COVERAGE_HREF, RECORD_METHOD_HREF, topicListHref } from './constants';
import {
  FIXTURE_AGENCY,
  GOVERNOR,
  SHERIFF,
  SHERIFF_OFFICE,
  attendancePeriod,
  committeeSeat,
  executiveBlock,
  executiveRow,
  personDocument,
  personDocuments,
  personService,
} from './depth-fixture-builders';
import {
  COMMITTEE_A,
  COMMITTEE_B,
  COMMITTEE_C,
  COMMITTEE_D,
  DANA,
  FIXTURE_THROUGH,
  HOUSE,
  LEE,
  NEWER_LINE,
  SENATE,
  TOPIC_A,
  TOPIC_A_LONG,
  TOPIC_B,
  TOPIC_C,
  TOPIC_D,
  asOf,
  body,
  family,
  line,
  moneyLine,
  quote,
  record,
  reply,
  topic,
} from './record-fixture-builders';
import type { FixturePerson, FixtureTopic } from './record-fixture-builders';
import { fundingTopicHref, lensTopics, recentVotes } from './record-section.build';
import type {
  RecordLens,
  RecordSectionData,
  RecordSectionModel,
  ReplyEditorState,
} from './record-section.types';
import { reportIdleSignedIn, reportOpenClaim } from './report-flow-states';
import { COUNCIL, COUNCIL_VOTES, SENATOR_VOTES } from './record-vote-rows.fixtures';
import type { SectionState } from './shared.types';

// The Record section's states (RecordSectionModel). Every person, body, topic, measure and committee
// is invented; the lines are the server's templates with their values, so each screenshot shows the
// catalog's words.

const SHARE_MENU_CLOSED: ShareMenuViewModel = {
  open: false,
  items: [],
  notice: null,
  onSelect: noop,
  onClose: noop,
};

const HISTORY_CLOSED: RecordSectionData['quoteHistory'] = {
  issueId: null,
  quotes: { items: [], status: 'loading', onEndReached: noop, onRetryMore: noop },
  onOpen: noop,
  onClose: noop,
};

/** The lens of a viewer with no issues: not shown, every topic listed. */
const LENS_HIDDEN: RecordLens = { value: 'all', onChange: noop, shown: false };

function data(
  answer: PersonRecord,
  over: Partial<RecordSectionData> & { person?: FixturePerson } = {},
): RecordSectionData {
  const { person = DANA, ...rest } = over;
  return {
    record: answer,
    topics: answer.topics,
    lens: LENS_HIDDEN,
    actionsHref: answer.executive?.href ?? null,
    service: null,
    documents: null,
    votes: null,
    personName: person.name,
    fundingHref: (input) => fundingTopicHref(person.slug, input),
    topicListHref,
    quoteHistory: HISTORY_CLOSED,
    reply: null,
    focus: null,
    report: reportIdleSignedIn,
    share: { onShare: noop },
    shareMenu: SHARE_MENU_CLOSED,
    onOpenLink: noop,
    methodHref: RECORD_METHOD_HREF,
    coverageHref: RECORD_COVERAGE_HREF,
    ...rest,
  };
}

function ready(
  answer: PersonRecord,
  over: Partial<RecordSectionData> & { person?: FixturePerson } = {},
  state: { stale?: boolean } = {},
): Extract<SectionState<RecordSectionData>, { status: 'ready' }> {
  return {
    status: 'ready',
    data: data(answer, over),
    refreshing: false,
    stale: state.stale ?? false,
  };
}

/** The owner's editor, closed unless stated. */
function editor(over: Partial<ReplyEditorState> = {}): ReplyEditorState {
  return {
    issueId: null,
    text: '',
    status: 'idle',
    errorCode: null,
    otherTopics: [
      { issueId: TOPIC_C.issueId, topicName: TOPIC_C.name },
      { issueId: TOPIC_D.issueId, topicName: TOPIC_D.name },
    ],
    onOpen: noop,
    onSave: noop,
    onRemove: noop,
    onClose: noop,
    ...over,
  };
}

const SENATE_NAME = SENATE.name;

/** A directed family's direction line, for or against the measures that would `phrase`. */
function directionLine(x: number, count: number, phrase: string): RenderedLine {
  return line('record.direction_line', {
    x,
    count,
    phrase,
    firstYear: 2023,
    lastYear: 2025,
    body: SENATE_NAME,
  });
}

// Topic A of the senator: nine votes, every one a vote for a measure that would end the program,
// each decided on a motion to bring it to a vote, none passed by the body.
const NINE_REVERSES = family({
  topic: TOPIC_A,
  reverses: { for: 9, of: 9 },
  kSide: 0,
  mCounted: 9,
  fastTrack: { advances: 0, reverses: 9 },
  category: 'mostly_against',
  lines: [
    line('record.all_for', {
      count: 9,
      phrase: TOPIC_A.reverse,
      firstYear: 2023,
      lastYear: 2025,
      body: SENATE_NAME,
    }),
    line('record.fast_track_note', { count: 9 }),
    line('record.body_line', { body: SENATE_NAME, j: 0, count: 9 }),
    line('record.side_line', { k: 0, count: 9, outcome: TOPIC_A.outcome }),
    line('record.category_against', { outcome: TOPIC_A.outcome }),
  ],
  sideRule: line('record.side_rule', { effect: TOPIC_A.effect, reverse: TOPIC_A.reverse }),
});

const TOPIC_A_VOTES: RecordTopic = topic({
  topic: TOPIC_A,
  listedCount: 9,
  families: [NINE_REVERSES],
});

const TOPIC_B_THIN: RecordTopic = topic({
  topic: TOPIC_B,
  listedCount: 3,
  families: [
    family({
      topic: TOPIC_B,
      advances: { for: 2, of: 3 },
      mCounted: 3,
      lines: [directionLine(2, 3, TOPIC_B.effect), line('record.too_few')],
    }),
  ],
});

const DIRECTED_BODY = body({
  body: SENATE,
  summary: [
    line('record.summary_lead', { count: 12, recorded: 640, sinceYear: 2023, body: SENATE_NAME }),
    line('record.summary_topic', {
      topic: TOPIC_A.name,
      k: 0,
      count: 9,
      outcome: TOPIC_A.outcome,
    }),
    line('record.summary_more', { count: 2 }),
  ],
  composition: [
    line('record.composition', {
      count: 40,
      body: SENATE_NAME,
      sinceYear: 2023,
      a: 18,
      b: 15,
      c: 7,
    }),
    line('record.composition_procedural', { count: 5 }),
  ],
});

const DIRECTED: PersonRecord = record({
  bodies: [DIRECTED_BODY],
  topics: [TOPIC_A_VOTES, TOPIC_B_THIN],
});

/** The directed record with topic A's families replaced. */
function directedWith(topicA: RecordTopic, topics: readonly RecordTopic[] = []): PersonRecord {
  return record({ bodies: [DIRECTED_BODY], topics: [topicA, ...topics] });
}

/** Topic A of the directed record holding one family with these lines. */
function topicAWith(lines: readonly RenderedLine[], extra: Partial<RecordTopic> = {}): RecordTopic {
  return topic({
    topic: TOPIC_A,
    listedCount: 9,
    families: [family({ topic: TOPIC_A, lines })],
    ...extra,
  });
}

const OWN_WORDS = quote({ topic: TOPIC_A });

/** Topic A with its votes and the given topic line, alone on the directed record. */
function topicLineRecord(money: RecordTopic['moneyLine']): PersonRecord {
  return directedWith(
    topic({ topic: TOPIC_A, listedCount: 9, families: [NINE_REVERSES], moneyLine: money }),
  );
}

const NONE_UNCHECKED = moneyLine('none', {
  checked: 14,
  unchecked: 4,
  through: FIXTURE_THROUGH,
  uncheckedCommittees: [COMMITTEE_A, COMMITTEE_B, COMMITTEE_C, COMMITTEE_D],
});

/** A topic of a candidate that holds a quote only. */
function quoteOnly(person: FixturePerson, t: FixtureTopic): RecordTopic {
  return topic({ person, topic: t, ownWords: quote({ person, topic: t }) });
}

const REPLY = reply({ topic: TOPIC_A });
const WITH_REPLY: PersonRecord = directedWith({ ...TOPIC_A_VOTES, reply: REPLY }, [TOPIC_B_THIN]);

export const recordLoading: RecordSectionModel = { status: 'loading' };

// A senator in a directed body: the as-of line, the summary, the composition line and two topics.
export const recordDirected: RecordSectionModel = ready(DIRECTED);

// A legislator in a listed body: topics with their votes link only.
export const recordListed: RecordSectionModel = ready(
  record({
    bodies: [body({ body: HOUSE, stage: 'listed' })],
    topics: [topic({ topic: TOPIC_A, listedCount: 4 }), topic({ topic: TOPIC_B, listedCount: 2 })],
  }),
);

export const recordTooFew: RecordSectionModel = ready(
  directedWith(
    topicAWith([
      directionLine(2, 3, TOPIC_A.effect),
      directionLine(1, 3, TOPIC_A.reverse),
      line('record.too_few'),
    ]),
  ),
);

export const recordOneOrTwo: RecordSectionModel = ready(
  directedWith(topicAWith([line('record.one_or_two', { count: 2 })], { listedCount: 2 })),
);

export const recordListedOnly: RecordSectionModel = ready(
  directedWith(topicAWith([line('record.listed_only', { count: 3 })], { listedCount: 3 })),
);

// Advances and reverses in one family: two direction lines, the body lines, the side line with its
// rule behind a tap, and no category.
export const recordBothDirections: RecordSectionModel = ready(
  directedWith(
    topic({
      topic: TOPIC_A,
      listedCount: 9,
      families: [
        family({
          topic: TOPIC_A,
          advances: { for: 4, of: 5 },
          reverses: { for: 1, of: 4 },
          kSide: 7,
          mCounted: 9,
          lines: [
            directionLine(4, 5, TOPIC_A.effect),
            directionLine(1, 4, TOPIC_A.reverse),
            line('record.body_line', { body: SENATE_NAME, j: 3, count: 5 }),
            line('record.body_line', { body: SENATE_NAME, j: 2, count: 4 }),
            line('record.side_line', { k: 7, count: 9, outcome: TOPIC_A.outcome }),
          ],
          sideRule: line('record.side_rule', { effect: TOPIC_A.effect, reverse: TOPIC_A.reverse }),
        }),
      ],
    }),
  ),
);

export const recordLargerBills: RecordSectionModel = ready(
  directedWith(
    topic({
      topic: TOPIC_A,
      listedCount: 2,
      largerCount: 2,
      lines: [line('record.larger_bills', { count: 2 })],
    }),
  ),
);

export const recordAbsences: RecordSectionModel = ready(
  directedWith(
    topicAWith([
      directionLine(3, 4, TOPIC_A.effect),
      directionLine(1, 3, TOPIC_A.reverse),
      line('record.absences', { count: 3 }),
    ]),
  ),
);

export const recordSponsored: RecordSectionModel = ready(
  directedWith(
    topic({
      topic: TOPIC_B,
      listedCount: 0,
      families: [
        family({
          topic: TOPIC_B,
          kind: 'sponsorship',
          lines: [line('record.sponsored', { count: 5, phrase: TOPIC_B.effect })],
        }),
      ],
    }),
  ),
);

// A quote beside votes.
export const recordOwnWords: RecordSectionModel = ready(
  directedWith({ ...TOPIC_A_VOTES, ownWords: OWN_WORDS }, [TOPIC_B_THIN]),
);

// A candidate with no covered office: the fixed line, and two topics that hold a quote only.
export const recordOwnWordsOnly: RecordSectionModel = ready(
  record({
    person: LEE,
    coverage: 'no_covered_office',
    coverageLine: line('record.no_covered_office'),
    bodies: [],
    footers: [],
    topics: [quoteOnly(LEE, TOPIC_A), quoteOnly(LEE, TOPIC_B)],
  }),
  { person: LEE },
);

export const recordReply: RecordSectionModel = ready(WITH_REPLY);

// The claimed owner's view: "Edit reply", and two topics a reply may still be started on.
export const recordReplyOwner: RecordSectionModel = ready(WITH_REPLY, { reply: editor() });

// A topic that holds only a reply.
export const recordReplyOnly: RecordSectionModel = ready(
  record({
    bodies: [body({ body: SENATE, stage: 'listed' })],
    topics: [topic({ topic: TOPIC_C, reply: reply({ topic: TOPIC_C }) })],
  }),
);

// Each status of the topic line, on topic A with its votes link.
export const recordTopicLineNames: RecordSectionModel = ready(
  topicLineRecord(moneyLine('names', { committees: [COMMITTEE_A, COMMITTEE_B] })),
);

export const recordTopicLineNone: RecordSectionModel = ready(
  topicLineRecord(moneyLine('none', { checked: 14, unchecked: 0, through: FIXTURE_THROUGH })),
);

export const recordTopicLineNoneUnchecked: RecordSectionModel = ready(
  topicLineRecord(NONE_UNCHECKED),
);

export const recordTopicLineUnderReview: RecordSectionModel = ready(
  topicLineRecord(moneyLine('under_review')),
);

export const recordTopicLineNoLink: RecordSectionModel = ready(
  topicLineRecord(moneyLine('no_link')),
);

export const recordTopicLineWindowGap: RecordSectionModel = ready(
  topicLineRecord(moneyLine('window_gap')),
);

export const recordTopicLineRacePending: RecordSectionModel = ready(
  topicLineRecord(moneyLine('race_pending')),
);

// The unchecked line tapped: its capture opens the detail, which is the component's own state.
export const recordTopicLineUncheckedOpen: RecordSectionModel = ready(
  topicLineRecord(NONE_UNCHECKED),
);

// Topic lines off: every topic not live.
export const recordTopicLineNotLive: RecordSectionModel = ready(DIRECTED);

// A filed candidate with no votes, topic lines live: every listed topic holds only its line.
export const recordCandidateTopicLines: RecordSectionModel = ready(
  record({
    person: LEE,
    coverage: 'no_covered_office',
    coverageLine: line('record.no_covered_office'),
    bodies: [],
    footers: [],
    topics: [
      topic({
        person: LEE,
        topic: TOPIC_A,
        moneyLine: moneyLine('names', { committees: [COMMITTEE_A, COMMITTEE_B] }),
      }),
      topic({
        person: LEE,
        topic: TOPIC_B,
        moneyLine: moneyLine('names', { committees: [COMMITTEE_C] }),
      }),
      topic({
        person: LEE,
        topic: TOPIC_C,
        moneyLine: moneyLine('names', { committees: [COMMITTEE_D] }),
      }),
    ],
  }),
  { person: LEE },
);

export const recordNoVotesYet: RecordSectionModel = ready(
  record({
    coverage: 'no_votes_yet',
    coverageLine: line('record.no_votes_yet'),
    bodies: [body({ stage: 'listed', memberCoverage: 'no_votes_yet', years: null })],
  }),
);

export const recordMemberIncomplete: RecordSectionModel = ready(
  record({
    coverage: 'incomplete',
    coverageLine: line('record.member_incomplete'),
    bodies: [
      body({
        stage: 'listed',
        memberCoverage: 'incomplete',
        lines: [asOf(SENATE), line('record.member_incomplete')],
      }),
    ],
    topics: [topic({ topic: TOPIC_A, listedCount: 3 })],
  }),
);

export const recordNoVoteData: RecordSectionModel = ready(
  record({
    coverage: 'no_vote_data',
    coverageLine: line('record.no_vote_data', {
      reason: 'The body publishes no roll calls online',
    }),
  }),
);

export const recordNoCoveredOffice: RecordSectionModel = ready(
  record({
    person: LEE,
    coverage: 'no_covered_office',
    coverageLine: line('record.no_covered_office'),
  }),
  { person: LEE },
);

// A held family: Under review in its place.
export const recordFamilyUnderReview: RecordSectionModel = ready(
  directedWith(topicAWith([line('record.under_review')]), [TOPIC_B_THIN]),
);

// A held quote.
export const recordQuoteUnderReview: RecordSectionModel = ready(
  directedWith({ ...TOPIC_A_VOTES, ownWords: quote({ topic: TOPIC_A, underReview: true }) }),
);

// One family line from a newer server: left out, with the note at the foot.
export const recordNewerLines: RecordSectionModel = ready(
  directedWith(
    topic({
      topic: TOPIC_A,
      listedCount: 9,
      families: [{ ...NINE_REVERSES, lines: [...NINE_REVERSES.lines, NEWER_LINE] }],
    }),
  ),
);

// A neutral topic name and rubric phrases of 120 characters.
export const recordLongPhrases: RecordSectionModel = ready(
  directedWith(
    topic({
      topic: TOPIC_A_LONG,
      listedCount: 9,
      families: [
        family({
          topic: TOPIC_A_LONG,
          reverses: { for: 9, of: 9 },
          mCounted: 9,
          category: 'mostly_against',
          lines: [
            line('record.all_for', {
              count: 9,
              phrase: TOPIC_A_LONG.reverse,
              firstYear: 2023,
              lastYear: 2025,
              body: SENATE_NAME,
            }),
            line('record.side_line', { k: 0, count: 9, outcome: TOPIC_A_LONG.outcome }),
            line('record.category_against', { outcome: TOPIC_A_LONG.outcome }),
          ],
          sideRule: line('record.side_rule', {
            effect: TOPIC_A_LONG.effect,
            reverse: TOPIC_A_LONG.reverse,
          }),
        }),
      ],
    }),
  ),
);

// The directed record, captured at 130% text at 360 wide.
export const recordTextScale: RecordSectionModel = ready(DIRECTED);

// A covered listed body with no years, one topic whose every nullable value is null.
export const recordAllUnknown: RecordSectionModel = ready(
  record({
    bodies: [body({ stage: 'listed', years: null })],
    topics: [topic({ topic: TOPIC_A, listedCount: 1 })],
  }),
);

// The owner's editor open on topic A with the saved reply.
export const recordReplyEditing: RecordSectionModel = ready(WITH_REPLY, {
  reply: editor({ issueId: TOPIC_A.issueId, text: REPLY.text }),
});

export const recordReplyRefused: RecordSectionModel = ready(WITH_REPLY, {
  reply: editor({
    issueId: TOPIC_A.issueId,
    text: REPLY.text,
    status: 'error',
    errorCode: 'text_not_allowed',
  }),
});

// Topic A's quote history open: the current quote first, then an earlier one.
export const recordQuoteHistoryOpen: RecordSectionModel = ready(
  directedWith({ ...TOPIC_A_VOTES, ownWords: OWN_WORDS }, [TOPIC_B_THIN]),
  {
    quoteHistory: {
      issueId: TOPIC_A.issueId,
      quotes: {
        items: [
          OWN_WORDS,
          quote({
            topic: TOPIC_A,
            id: '01890000-0000-7000-8000-0000000000a2',
            quote: 'Fixture program A needs a second look.',
            sourceDomain: 'campaign.example.org',
            sourceKind: 'campaign_site',
            pageDate: '2024-03-12',
            current: false,
            reportTarget: {
              targetType: 'person_quote',
              targetKey: `${DANA.key}|${TOPIC_A.issueId}|fedcba9876543210`,
            },
          }),
        ],
        status: 'end',
        onEndReached: noop,
        onRetryMore: noop,
      },
      onOpen: noop,
      onClose: noop,
    },
  },
);

// "Report a problem" open on a family's lines.
export const recordReportClaim: RecordSectionModel = ready(DIRECTED, { report: reportOpenClaim });

export const recordError: RecordSectionModel = { status: 'error', code: 'internal', onRetry: noop };

export const recordStale: RecordSectionModel = ready(DIRECTED, {}, { stale: true });

export const recordDocumentsOnly = ready(
  record({
    person: LEE,
    coverage: 'documents_only',
    coverageLine: line('record.documents_only'),
    minutesUrl: 'https://fixturecounty.example.org/meetings/minutes',
    footers: [],
  }),
  { person: LEE },
);

export const recordNoRecordedVotes = ready(
  record({
    person: LEE,
    coverage: 'no_recorded_votes',
    coverageLine: line('record.no_recorded_votes'),
    footers: [],
  }),
  { person: LEE },
);

const HOUSE_YEARS = { from: 2019, to: 2022 };
const PRIOR_BODY = body({
  body: HOUSE,
  relation: 'prior_office',
  years: HOUSE_YEARS,
  composition: [
    line('record.composition', {
      count: 31,
      body: HOUSE.name,
      sinceYear: HOUSE_YEARS.from,
      a: 12,
      b: 14,
      c: 5,
    }),
  ],
});
const PRIOR_FAMILY = family({
  kind: 'prior_office_votes',
  bodyKey: HOUSE.key,
  familyId: TOPIC_A.familyId,
  years: HOUSE_YEARS,
  advances: { for: 4, of: 5 },
  kSide: 4,
  mCounted: 5,
  lines: [
    line('record.prior_office', {
      office: 'Fixture House member',
      fromYear: HOUSE_YEARS.from,
      toYear: HOUSE_YEARS.to,
      x: 4,
      count: 5,
      phrase: TOPIC_A.effect,
    }),
  ],
});
export const recordPriorOffice = ready({
  ...DIRECTED,
  bodies: [...DIRECTED.bodies, PRIOR_BODY],
  topics: [
    { ...TOPIC_A_VOTES, listedCount: 14, families: [...TOPIC_A_VOTES.families, PRIOR_FAMILY] },
    TOPIC_B_THIN,
  ],
});

// A person with no present office or race that shows: the earlier office's votes alone, and no reply
// to write, whoever reads it.
export const recordPriorOfficeOnly = ready({
  ...DIRECTED,
  coverage: 'prior_office_only',
  coverageLine: line('record.prior_office_only'),
  bodies: [PRIOR_BODY],
  topics: [
    {
      ...TOPIC_A_VOTES,
      ownWords: null,
      reply: null,
      listedCount: 5,
      families: [PRIOR_FAMILY],
    },
  ],
});

// The record in depth: committee seats and attendance under the body, executive actions for an
// office that takes them, filed documents, and the lens over the topics.

const SENATE_ATTENDANCE = [
  attendancePeriod({
    session: '2025-2026',
    from: '2025-01-13',
    to: '2026-10-30',
    held: 1190,
    present: 1182,
    excused: 6,
  }),
  attendancePeriod({
    session: '2023-2024',
    from: '2023-01-09',
    to: '2024-12-20',
    held: 1044,
    present: 1001,
    excused: null,
  }),
];

const SENATE_SEATS = [
  committeeSeat({
    committeeKey: 'zz-senate-ways-and-means',
    name: 'Fixture Committee on Ways and Means',
    role: 'chair',
    rank: 1,
  }),
  committeeSeat({
    committeeKey: 'zz-senate-transportation',
    name: 'Fixture Committee on Transportation',
    role: 'member',
  }),
  committeeSeat({
    committeeKey: 'zz-senate-transportation-rail',
    name: 'Fixture Subcommittee on Rail',
    role: 'other',
    roleAsWritten: 'Co-chair',
    parent: {
      committeeKey: 'zz-senate-transportation',
      name: 'Fixture Committee on Transportation',
    },
  }),
];

export const recordAttendance: RecordSectionModel = ready(DIRECTED, {
  service: personService({ attendance: SENATE_ATTENDANCE }),
});

export const recordCommittees: RecordSectionModel = ready(DIRECTED, {
  service: personService({ committees: SENATE_SEATS }),
});

const GOVERNOR_ACTIONS = [
  executiveRow({
    kind: 'bill_signed',
    n: 141,
    date: '2026-05-12',
    title: 'An act concerning fixture program 141',
  }),
  executiveRow({
    kind: 'bill_vetoed',
    n: 139,
    date: '2026-05-08',
    title: 'An act concerning fixture program 139',
  }),
  executiveRow({
    kind: 'executive_order',
    n: 7,
    date: '2026-03-02',
    title: 'Fixture order on the state water plan',
  }),
];

const GOVERNOR_RECORD: PersonRecord = record({
  person: GOVERNOR,
  coverage: 'no_covered_office',
  coverageLine: line('record.no_covered_office'),
  footers: [],
  executive: executiveBlock({
    years: [
      { year: 2026, signed: 212, vetoed: 9 },
      { year: 2025, signed: 305, vetoed: 14 },
    ],
    latest: GOVERNOR_ACTIONS,
    total: 548,
  }),
});

export const recordExecutiveGovernor: RecordSectionModel = ready(GOVERNOR_RECORD, {
  person: GOVERNOR,
});

export const recordExecutive287g: RecordSectionModel = ready(
  record({
    person: SHERIFF,
    coverage: 'no_covered_office',
    coverageLine: line('record.no_covered_office'),
    footers: [],
    executive: executiveBlock({
      person: SHERIFF,
      years: [],
      latest: [
        executiveRow({
          kind: 'agreement_287g',
          n: 1,
          date: '2025-04-17',
          title: FIXTURE_AGENCY,
          agreementModel: 'jail_enforcement',
          person: SHERIFF,
          office: SHERIFF_OFFICE,
        }),
      ],
      total: 1,
    }),
  }),
  { person: SHERIFF },
);

const ETHICS_COMMISSION = 'Fixture State Ethics Commission';
const DISCLOSURE_OFFICE = 'Fixture Office of Public Disclosure';

function senatorDocuments(held: boolean) {
  return personDocuments({
    financialDisclosures: [
      personDocument({
        key: 'fd-2026',
        family: 'financial_disclosure',
        kind: 'annual_statement',
        publisher: DISCLOSURE_OFFICE,
        title: 'Statement of financial interests, 2025',
        quote: null,
        date: '2026-04-15',
      }),
      personDocument({
        key: 'fd-2025',
        family: 'financial_disclosure',
        kind: 'annual_statement',
        publisher: DISCLOSURE_OFFICE,
        title: 'Statement of financial interests, 2024',
        quote: null,
        date: '2025-04-14',
      }),
    ],
    ethics: [
      personDocument({
        key: 'ethics-2026-03',
        family: 'ethics',
        kind: 'ethics_letter',
        publisher: ETHICS_COMMISSION,
        title: 'Letter closing complaint 2026-03',
        quote: 'The Commission will take no further action on this complaint.',
        date: '2026-08-21',
        underReview: held,
      }),
    ],
  });
}

export const recordDocuments: RecordSectionModel = ready(DIRECTED, {
  documents: senatorDocuments(false),
});

export const recordDocumentHeld: RecordSectionModel = ready(DIRECTED, {
  documents: senatorDocuments(true),
});

/** The viewer's issues: topic B, and one the record holds no topic for. */
const VIEWER_ISSUES = [TOPIC_B.issueId, TOPIC_D.issueId];

export const recordLensMine: RecordSectionModel = ready(DIRECTED, {
  lens: { value: 'mine', onChange: noop, shown: true },
  topics: lensTopics(DIRECTED.topics, VIEWER_ISSUES, 'mine'),
});

export const recordLensAll: RecordSectionModel = ready(DIRECTED, {
  lens: { value: 'all', onChange: noop, shown: true },
  topics: lensTopics(DIRECTED.topics, VIEWER_ISSUES, 'all'),
});

export const recordLensNoIssues: RecordSectionModel = ready(DIRECTED, {
  lens: LENS_HIDDEN,
  topics: lensTopics(DIRECTED.topics, [], 'mine'),
});

// Every depth family of the senator at once, drawn at 130% text.
export const recordDepthTextScale: RecordSectionModel = ready(DIRECTED, {
  lens: { value: 'all', onChange: noop, shown: true },
  service: personService({ committees: SENATE_SEATS, attendance: SENATE_ATTENDANCE }),
  documents: senatorDocuments(false),
});

// The newest of all the person's votes, with and without a topic, after the topics.
export const recordVotesBoth: RecordSectionModel = ready(DIRECTED, {
  votes: recentVotes(SENATOR_VOTES, DANA.slug),
});

// A council member whose votes all lack a topic: the body and the newest votes are the section.
const COUNCIL_RECORD = record({
  person: LEE,
  bodies: [body({ body: COUNCIL, tier: 'local', stage: 'listed', lines: [asOf(COUNCIL)] })],
});
export const recordVotesNoTopic: RecordSectionModel = ready(COUNCIL_RECORD, {
  person: LEE,
  votes: recentVotes(COUNCIL_VOTES, LEE.slug),
});

export const recordVotesLoading: RecordSectionModel = ready(COUNCIL_RECORD, {
  person: LEE,
  votes: { status: 'loading' },
});

export const recordVotesFailed: RecordSectionModel = ready(COUNCIL_RECORD, {
  person: LEE,
  votes: { status: 'failed', code: 'internal', onRetry: noop },
});
