import {
  alertOfficeNote,
  assertNever,
  daysUntil,
  formatDate,
  holderVotes,
  localDateTimeIn,
  newMoneySentence,
  newVoteNote,
  newVoteSentence,
  notificationDeepLink,
  peopleNamed,
} from '@citizenrun/shared';
import type {
  CandidacyNews,
  TFunction as FormatT,
  MoneyBefore,
  SuspendedReason,
} from '@citizenrun/shared';
import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';
import { groupInvitedText, roomReplyText } from './chats.ts';
import type { GroupInvitedRow, RoomReplyRow } from './chats.ts';
import { PUSH_DELIVERY } from './delivery.ts';

/** What the app reads from a push (INV-46): the path it opens, the notification id and the type. */
export type PushData = { url: string; nid: string | null; t: string };

/** The facts of an office a push may name, read from current rows when sending. */
export type PushOfficeFacts = { id: string; slug: string; title: string; timezone: string | null };

/** The account notices that are pushed: every kind of 03c section 4.5. */
export type PushedNotice =
  | 'export_ready'
  | 'suspended'
  | 'restored'
  | 'content_removed'
  | 'post_failed'
  | 'profile_reset'
  | 'links_approved'
  | 'links_rejected'
  | 'chat_removed'
  | 'chat_read_only'
  | 'way_in_added'
  | 'way_in_requested'
  | 'way_in_removed'
  | 'way_in_not_added';

/** A person a push names, read from current rows when sending: its slug and its name. */
export type PushPersonFacts = { slug: string; name: string };

/**
 * The headline vote of a `new_vote` push, read when sending: the holder's recorded option as stored
 * (`member_votes.option`), and the measure's official number and title.
 */
export type PushVote = {
  option: string;
  /** Whether the record names the vote or it is worked out from the result (D-1138). */
  measureIdentifier: string;
  measureTitle: string;
};

/** The subject an account notice names (03c section 4.4). */
export type NoticeSubjectType =
  'user' | 'post' | 'comment' | 'declaration' | 'export' | 'person' | 'room';

/** Of a row that stands for the news of many offices: how many, and those it kept by id. */
export type PushNewsSummary = { officeCount: number; officeIds: readonly string[] };

/**
 * One notification row as J-notify.push hands it to the renderer: its title, body and route all come
 * from `generic`, true when the recipient's open declaration on the office, or with none open the
 * newest ended one (D-1172), is private with `name_in_alerts` off (the row's own run, when it was
 * written for one); `declared` is true when the recipient has an open declaration on the office, and
 * `runId` is the run that decides `generic`; `byOffice` is true when the recipient follows the office
 * or ran for it, and not the person alone. A social row
 * carries its actor's current handle and its `group_key`; an admin alert has no member, because it
 * is never pushed (D-801).
 */
export type PushRow =
  | GroupInvitedRow
  | RoomReplyRow
  | {
      // A repost's postId is its original's.
      type: 'like' | 'comment' | 'reply' | 'repost' | 'tag';
      id: string;
      actorId: string;
      actorHandle: string;
      postId: string;
      groupKey: string;
    }
  | { type: 'follow'; id: string; actorId: string; actorHandle: string; groupKey: string }
  | { type: 'help_offer'; id: string; actorId: string; actorHandle: string; groupKey: string }
  | {
      type: 'claim_decision';
      id: string;
      claimId: string;
      decision: 'approved' | 'rejected' | 'revoked';
      person: PushPersonFacts;
    }
  | { type: 'report_outcome'; id: string; reportId: string; outcome: 'actioned' | 'dismissed' }
  | {
      type: 'public_declaration';
      id: string;
      actorId: string;
      actorHandle: string;
      office: PushOfficeFacts;
      declared: boolean;
      generic: boolean;
    }
  | {
      type: 'deadline_reminder';
      id: string;
      electionId: string;
      /** Null for someone who never ran for the office. */
      runId: string | null;
      closesOn: string;
      /** Sources differ on the day: it is said, and no day is. */
      unsettled: boolean;
      /** Until the closing minute, at most as long as the push service keeps a reminder. */
      secondsLeft: number;
      office: PushOfficeFacts;
      declared: boolean;
      generic: boolean;
    }
  | {
      type: 'deadline_changed';
      id: string;
      runId: string;
      office: PushOfficeFacts;
      generic: boolean;
    }
  | {
      type: 'government_ends';
      id: string;
      runId: string;
      /** The last day of the office's government, read from current rows when sending. */
      endsOn: string;
      office: PushOfficeFacts;
      generic: boolean;
    }
  | {
      type: 'new_filing';
      id: string;
      office: PushOfficeFacts;
      /** The filed person's current slug and name. */
      personSlug: string;
      personName: string;
      declared: boolean;
      generic: boolean;
      byOffice: boolean;
    }
  | {
      type: 'candidacy_changed';
      id: string;
      office: PushOfficeFacts;
      personSlug: string;
      personName: string;
      news: CandidacyNews;
      declared: boolean;
      generic: boolean;
      byOffice: boolean;
    }
  | {
      type: 'claim_prompt';
      id: string;
      office: PushOfficeFacts;
      personSlug: string;
      generic: boolean;
    }
  | {
      type: 'new_registration';
      id: string;
      office: PushOfficeFacts;
      /** The registered person's current slug and name. */
      personSlug: string;
      personName: string;
      declared: boolean;
      generic: boolean;
    }
  | {
      type: 'new_vote';
      id: string;
      office: PushOfficeFacts;
      personId: string;
      personSlug: string;
      personName: string;
      voteDate: string;
      rollCallCount: number;
      /** The names of the follower's matching issues, in `issues.sort` order. */
      issueNames: readonly string[];
      vote: PushVote;
    }
  | {
      type: 'new_money';
      id: string;
      office: PushOfficeFacts;
      personId: string;
      personSlug: string;
      personName: string;
      totalReceiptsCents: number;
      /** The cycle the total is of, by its even year. */
      cycle: number;
      /** The calendar date the total is as of; null where the reports state none. */
      asOf: string | null;
      /** The total before the newest report and its day; null where the reports do not say it. */
      before: MoneyBefore | null;
    }
  | {
      type: 'result_certified';
      id: string;
      office: PushOfficeFacts;
      electionDate: string;
      summary: PushNewsSummary | null;
    }
  | {
      type: 'holder_changed';
      id: string;
      office: PushOfficeFacts;
      personName: string;
      /** The others who took a seat of the office in the same load. */
      moreCount: number;
      summary: PushNewsSummary | null;
    }
  | {
      type: 'account_notice';
      id: string;
      notice: PushedNotice;
      subjectType: NoticeSubjectType;
      /** `users.suspended_reason` read at send time, for a suspension; null otherwise. */
      suspendedReason: SuspendedReason | null;
      /** The subject person of a links notice, read at send time; null for every other kind. */
      person: PushPersonFacts | null;
      /** The chat a message was removed in; null for every other notice and where it is not named. */
      roomName: string | null;
    };

/** A push ready to send, but for the token it goes to. */
export type RenderedPush = Omit<PushMessage, 'to'>;

/**
 * What rendering reads besides the rows: the text, the clock and the brand's support address,
 * which a suspension's sentence names (null while it is not known; such a row is never rendered).
 */
type RenderContext = {
  t: NotificationsT;
  now: Date;
  supportEmail?: string | null;
  /** The recipient's locale, for dates, amounts and lists; English when absent. */
  locale?: string;
};

type SocialRow = Extract<
  PushRow,
  { type: 'like' | 'comment' | 'reply' | 'repost' | 'tag' | 'follow' | 'help_offer' }
>;
type ClaimDecisionRow = Extract<PushRow, { type: 'claim_decision' }>;
type ReportOutcomeRow = Extract<PushRow, { type: 'report_outcome' }>;

type PublicDeclarationRow = Extract<PushRow, { type: 'public_declaration' }>;
type DeadlineReminderRow = Extract<PushRow, { type: 'deadline_reminder' }>;
type DeadlineChangedRow = Extract<PushRow, { type: 'deadline_changed' }>;
type GovernmentEndsRow = Extract<PushRow, { type: 'government_ends' }>;
type AccountNoticeRow = Extract<PushRow, { type: 'account_notice' }>;
type NewFilingRow = Extract<PushRow, { type: 'new_filing' }>;
type CandidacyChangedRow = Extract<PushRow, { type: 'candidacy_changed' }>;
type ClaimPromptRow = Extract<PushRow, { type: 'claim_prompt' }>;
type NewRegistrationRow = Extract<PushRow, { type: 'new_registration' }>;
type NewVoteRow = Extract<PushRow, { type: 'new_vote' }>;
type NewMoneyRow = Extract<PushRow, { type: 'new_money' }>;
type ResultCertifiedRow = Extract<PushRow, { type: 'result_certified' }>;
type HolderChangedRow = Extract<PushRow, { type: 'holder_changed' }>;

// Push text is plain text: i18next escapes nothing. Spread into each call's options, so the
// catalog check reads only the interpolated values.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

// The shared alert sentences take a plain translate function; the text stays unescaped as above.
function formatT(t: NotificationsT): FormatT {
  const loose = t as unknown as (key: string, options: Readonly<Record<string, unknown>>) => string;
  return (key, vars) => loose(key, { ...vars, ...PLAIN_TEXT });
}

// The path of a push about several offices: it names none, since one may be a private declaration.
const MANY_OFFICES_PATH = '/activity';

// The text and link of a push, before the delivery values of its type.
export type PushText = { title: string | null; body: string; url: string };

function sameType<T extends PushRow['type']>(
  rows: readonly PushRow[],
  type: T,
): readonly Extract<PushRow, { type: T }>[] {
  const matching = rows.filter((row): row is Extract<PushRow, { type: T }> => row.type === type);
  if (matching.length !== rows.length) {
    throw new RangeError('A push carries rows of one type.');
  }
  return matching;
}

function onlyRow<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) {
    throw new RangeError('This notification type is never batched.');
  }
  return row;
}

/** Whether a nameless push may say "an office you're running for": every nameless row has an open run. */
function runsForAll(rows: ReadonlyArray<{ generic: boolean; declared: boolean }>): boolean {
  return rows.every((row) => row.declared || !row.generic);
}

// One row, or rows of one office from one actor.
function singleDeclarationText(
  row: PublicDeclarationRow,
  generic: boolean,
  t: NotificationsT,
): PushText {
  const url = notificationDeepLink({
    type: 'public_declaration',
    officeSlug: row.office.slug,
    generic,
  });
  if (generic) {
    const body = row.declared
      ? t('notifications:publicDeclaration.generic', PLAIN_TEXT)
      : t('notifications:publicDeclaration.genericAfterRun', PLAIN_TEXT);
    return { title: null, body, url };
  }
  return {
    title: null,
    body: t('notifications:publicDeclaration.single', {
      actor: `@${row.actorHandle}`,
      office: row.office.title,
      ...PLAIN_TEXT,
    }),
    url,
  };
}

// The push group of a public declaration is its office; `others` counts the distinct
// actors besides the newest row's.
function publicDeclarationText(rows: readonly PublicDeclarationRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const others = new Set(rows.map((row) => row.actorId)).size - 1;
  const offices = new Set(rows.map((row) => row.office.id)).size;
  const actor = `@${newest.actorHandle}`;
  if (offices > 1) {
    if (others === 0) {
      return singleDeclarationText(newest, newest.generic, t);
    }
    return {
      title: null,
      body: t('notifications:publicDeclaration.pushMany', { actor, count: others, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  // Every row of one office has the same recipient's declaration behind it; any generic row keeps
  // the push generic.
  const generic = rows.some((row) => row.generic);
  if (others === 0 || generic) {
    return singleDeclarationText(newest, generic, t);
  }
  return {
    title: null,
    body: t('notifications:publicDeclaration.grouped', {
      actor,
      office: newest.office.title,
      count: others,
      ...PLAIN_TEXT,
    }),
    url: notificationDeepLink({
      type: 'public_declaration',
      officeSlug: newest.office.slug,
      generic: false,
    }),
  };
}

// The office a push is about is its title, and the sentence under it says the news alone. A push that
// may not name the office has the sentence only: a phone shows the app's name over it.
function officeTitle(row: { generic: boolean; office: PushOfficeFacts }): string | null {
  return row.generic ? null : row.office.title;
}

function deadlineReminderBody(row: DeadlineReminderRow, count: number, t: NotificationsT): string {
  if (row.unsettled) {
    return row.generic
      ? t('notifications:deadlineReminder.genericUnsettled', PLAIN_TEXT)
      : t('notifications:deadlineReminder.unsettled', PLAIN_TEXT);
  }
  if (row.generic && !row.declared) {
    return count === 0
      ? t('notifications:deadlineReminder.genericAfterRunToday', PLAIN_TEXT)
      : t('notifications:deadlineReminder.genericAfterRun', { count, ...PLAIN_TEXT });
  }
  if (row.generic) {
    return count === 0
      ? t('notifications:deadlineReminder.genericToday', PLAIN_TEXT)
      : t('notifications:deadlineReminder.generic', { count, ...PLAIN_TEXT });
  }
  return count === 0
    ? t('notifications:deadlineReminder.bodyToday', PLAIN_TEXT)
    : t('notifications:deadlineReminder.body', { count, ...PLAIN_TEXT });
}

function deadlineReminderText(row: DeadlineReminderRow, ctx: RenderContext): PushText {
  // The days left at send time, in the office's zone (L-days-until).
  const count = daysUntil(row.closesOn, row.office.timezone, ctx.now);
  if (count < 0) {
    throw new RangeError('The deadline has passed.');
  }
  return {
    title: officeTitle(row),
    body: deadlineReminderBody(row, count, ctx.t),
    url: notificationDeepLink({
      type: 'deadline_reminder',
      officeSlug: row.office.slug,
      declared: row.declared,
      generic: row.generic,
    }),
  };
}

function deadlineChangedText(row: DeadlineChangedRow, t: NotificationsT): PushText {
  return {
    title: officeTitle(row),
    body: row.generic
      ? t('notifications:deadlineChanged.generic', PLAIN_TEXT)
      : t('notifications:deadlineChanged.single', PLAIN_TEXT),
    url: notificationDeepLink({
      type: 'deadline_changed',
      officeSlug: row.office.slug,
      generic: row.generic,
    }),
  };
}

// A government has ended from its last day on, in the zone of the office (D-1111).
function governmentEndsText(row: GovernmentEndsRow, ctx: RenderContext): PushText {
  const values = {
    date: formatDate(row.endsOn, ctx.locale ?? 'en', 'long'),
    ...PLAIN_TEXT,
  };
  const named =
    row.endsOn <= localDateTimeIn(row.office.timezone, ctx.now).date
      ? ctx.t('notifications:governmentEnds.ended', values)
      : ctx.t('notifications:governmentEnds.ends', values);
  return {
    title: officeTitle(row),
    body: row.generic ? ctx.t('notifications:governmentEnds.generic', PLAIN_TEXT) : named,
    url: notificationDeepLink({
      type: 'government_ends',
      officeSlug: row.office.slug,
      generic: row.generic,
    }),
  };
}

// A push group of new filings is the rows of one office (PC04-53); `count` is the rows. Any row
// about a private declaration's office keeps the push generic and the link on the profile.
function newFilingText(rows: readonly NewFilingRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const generic = rows.some((row) => row.generic);
  const url = notificationDeepLink({
    type: 'new_filing',
    personSlug: newest.personSlug,
    generic,
  });
  if (generic) {
    const body = runsForAll(rows)
      ? t('notifications:newFiling.generic', PLAIN_TEXT)
      : t('notifications:newFiling.genericAfterRun', PLAIN_TEXT);
    return { title: null, body, url };
  }
  const count = rows.length;
  if (count === 1) {
    return {
      title: null,
      body: t('notifications:newFiling.single', {
        person: newest.personName,
        office: newest.office.title,
        ...PLAIN_TEXT,
      }),
      url,
    };
  }
  const offices = new Set(rows.map((row) => row.office.id)).size;
  const body =
    offices > 1
      ? rows.some((row) => row.byOffice)
        ? t('notifications:newFiling.pushMany', { count, ...PLAIN_TEXT })
        : t('notifications:newFiling.pushPeople', { count, ...PLAIN_TEXT })
      : t('notifications:newFiling.grouped', { office: newest.office.title, count, ...PLAIN_TEXT });
  return { title: null, body, url };
}

// The one sentence of each news of a candidacy: an explicit key each, so the catalog check sees them.
function candidacyNewsBody(row: CandidacyChangedRow, t: NotificationsT): string {
  const values = { person: row.personName, office: row.office.title, ...PLAIN_TEXT };
  switch (row.news) {
    case 'qualified':
      return t('notifications:candidacyChanged.qualified', values);
    case 'on_ballot':
      return t('notifications:candidacyChanged.onBallot', values);
    case 'advanced':
      return t('notifications:candidacyChanged.advanced', values);
    case 'withdrawn':
      return t('notifications:candidacyChanged.withdrawn', values);
    case 'disqualified':
      return t('notifications:candidacyChanged.disqualified', values);
    case 'again':
      return t('notifications:candidacyChanged.again', values);
    default:
      return assertNever(row.news);
  }
}

// One change says what it is, several only how many. Any row about a private declaration's office keeps
// the push nameless and the link on the profile.
function candidacyChangedText(rows: readonly CandidacyChangedRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const generic = rows.some((row) => row.generic);
  const count = rows.length;
  if (!generic && count > 1) {
    return {
      title: null,
      body: rows.some((row) => row.byOffice)
        ? t('notifications:candidacyChanged.pushRaces', { count, ...PLAIN_TEXT })
        : t('notifications:candidacyChanged.pushPeople', { count, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  const url = notificationDeepLink({
    type: 'candidacy_changed',
    personSlug: newest.personSlug,
    generic,
  });
  if (!generic) {
    return { title: null, body: candidacyNewsBody(newest, t), url };
  }
  const body = runsForAll(rows)
    ? t('notifications:candidacyChanged.generic', PLAIN_TEXT)
    : t('notifications:candidacyChanged.genericAfterRun', PLAIN_TEXT);
  return { title: null, body, url };
}

function claimPromptText(row: ClaimPromptRow, t: NotificationsT): PushText {
  return {
    title: null,
    body: row.generic
      ? t('notifications:claimPrompt.generic', PLAIN_TEXT)
      : t('notifications:claimPrompt.body', { office: row.office.title, ...PLAIN_TEXT }),
    url: notificationDeepLink({
      type: 'claim_prompt',
      personSlug: row.personSlug,
      generic: row.generic,
    }),
  };
}

// The locale of a push's dates, amounts and lists when the recipient's is not given.
const DEFAULT_LOCALE = 'en';
// The issues a vote push names at most (D-943 item 2).
const ISSUES_NAMED = 3;

function localeOf(ctx: RenderContext): string {
  return ctx.locale ?? DEFAULT_LOCALE;
}

// The first issues named, joined as the locale joins a list.
function issuesText(names: readonly string[], locale: string): string {
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(
    names.slice(0, ISSUES_NAMED),
  );
}

// A push group of registrations: the people of the newest row's office are counted; any row about a
// private declaration's office keeps the push generic and the link on the profile.
function newRegistrationText(rows: readonly NewRegistrationRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const generic = rows.some((row) => row.generic);
  const url = notificationDeepLink({
    type: 'new_registration',
    personSlug: newest.personSlug,
    generic,
  });
  if (generic) {
    const body = runsForAll(rows)
      ? t('notifications:newRegistration.generic', PLAIN_TEXT)
      : t('notifications:newRegistration.genericAfterRun', PLAIN_TEXT);
    return { title: null, body, url };
  }
  const count = new Set(
    rows.filter((row) => row.office.id === newest.office.id).map((row) => row.personSlug),
  ).size;
  const office = newest.office.title;
  const body =
    count === 1
      ? t('notifications:newRegistration.single', {
          person: newest.personName,
          office,
          ...PLAIN_TEXT,
        })
      : t('notifications:newRegistration.grouped', { office, count, ...PLAIN_TEXT });
  return { title: null, body, url };
}

// The sentence of the newest row's vote, as Activity writes it, then the office and the day of one
// vote or the number of the holder's votes over `rows`, with the follower's matching issues.
function newVoteBody(newest: NewVoteRow, rows: readonly NewVoteRow[], ctx: RenderContext): string {
  const locale = localeOf(ctx);
  const t = formatT(ctx.t);
  const { votes, issues } = holderVotes(rows.map((row) => ({ ...row, issues: row.issueNames })));
  const said = newVoteSentence(
    {
      person: newest.personName,
      option: newest.vote.option,
      measureNumber: newest.vote.measureIdentifier,
      measureTitle: newest.vote.measureTitle,
    },
    t,
  );
  const note = newVoteNote(
    {
      office: newest.office.title,
      voteDate: newest.voteDate,
      votes,
      issues: issuesText(issues, locale),
    },
    t,
    locale,
  );
  return `${said} ${note}`;
}

// Rows of one office name the newest row's vote and count its holder's votes; rows of several
// offices read as the count of officials.
function newVoteText(rows: readonly NewVoteRow[], ctx: RenderContext): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  if (new Set(rows.map((row) => row.office.id)).size > 1) {
    const count = peopleNamed(rows);
    return {
      title: null,
      body: ctx.t('notifications:newVote.grouped', { count, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  return {
    title: null,
    body: newVoteBody(newest, rows, ctx),
    url: notificationDeepLink({ type: 'new_vote', personSlug: newest.personSlug }),
  };
}

// Rows of one person read as the newest row, as Activity writes it; rows of several
// people as their count.
function newMoneyText(rows: readonly NewMoneyRow[], ctx: RenderContext): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const people = peopleNamed(rows);
  if (people > 1) {
    return {
      title: null,
      body: ctx.t('notifications:newMoney.grouped', { count: people, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  const t = formatT(ctx.t);
  const said = newMoneySentence({ ...newest, person: newest.personName }, t, localeOf(ctx));
  return {
    title: null,
    body: `${said} ${alertOfficeNote(newest.office.title, t)}`,
    url: notificationDeepLink({ type: 'new_money', personSlug: newest.personSlug }),
  };
}

// The offices the rows tell of, each once: those a row for many stands for are among them.
function newsOfficeCount(rows: readonly (ResultCertifiedRow | HolderChangedRow)[]): number {
  const ids = new Set(rows.flatMap((row) => row.summary?.officeIds ?? [row.office.id]));
  return Math.max(ids.size, ...rows.map((row) => row.summary?.officeCount ?? 1));
}

// A row for many offices is pushed also when one of them must stay nameless: it is known by its own id.
function newsCollapseId(newest: ResultCertifiedRow | HolderChangedRow): string {
  return `n:${newest.type}:${newest.summary === null ? newest.office.id : newest.id}`;
}

// That results are certified, and never who won or by how many votes: the office page says that.
function resultCertifiedText(rows: readonly ResultCertifiedRow[], ctx: RenderContext): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const count = newsOfficeCount(rows);
  if (count > 1) {
    return {
      title: null,
      body: ctx.t('notifications:resultCertified.grouped', { count, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  return {
    title: newest.office.title,
    body: ctx.t('notifications:resultCertified.single', {
      date: formatDate(newest.electionDate, localeOf(ctx), 'medium'),
      ...PLAIN_TEXT,
    }),
    url: notificationDeepLink({ type: 'result_certified', officeSlug: newest.office.slug }),
  };
}

// The new holder of one office by name; of several offices, their count.
function holderChangedText(rows: readonly HolderChangedRow[], ctx: RenderContext): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const offices = newsOfficeCount(rows);
  if (offices > 1) {
    return {
      title: null,
      body: ctx.t('notifications:holderChanged.grouped', { count: offices, ...PLAIN_TEXT }),
      url: MANY_OFFICES_PATH,
    };
  }
  const values = { person: newest.personName, ...PLAIN_TEXT };
  return {
    title: newest.office.title,
    body:
      newest.moreCount === 0
        ? ctx.t('notifications:holderChanged.row', values)
        : ctx.t('notifications:holderChanged.rowMore', { ...values, count: newest.moreCount }),
    url: notificationDeepLink({ type: 'holder_changed', officeSlug: newest.office.slug }),
  };
}

// The type's one-row sentence: an explicit key per type, so the catalog check sees every key read.
function socialSingle(type: SocialRow['type'], actor: string, t: NotificationsT): string {
  switch (type) {
    case 'like':
      return t('notifications:like.single', { actor, ...PLAIN_TEXT });
    case 'comment':
      return t('notifications:comment.single', { actor, ...PLAIN_TEXT });
    case 'reply':
      return t('notifications:reply.single', { actor, ...PLAIN_TEXT });
    case 'repost':
      return t('notifications:repost.single', { actor, ...PLAIN_TEXT });
    case 'follow':
      return t('notifications:follow.single', { actor, ...PLAIN_TEXT });
    case 'tag':
      return t('notifications:tag.single', { actor, ...PLAIN_TEXT });
    case 'help_offer':
      return t('notifications:helpOffer.single', { actor, ...PLAIN_TEXT });
    default:
      return assertNever(type);
  }
}

// Several rows of one push group; `count` the distinct actors besides the newest row's.
function socialGrouped(
  type: SocialRow['type'],
  actor: string,
  count: number,
  t: NotificationsT,
): string {
  const values = { actor, count, ...PLAIN_TEXT };
  switch (type) {
    case 'like':
      return t('notifications:like.grouped', values);
    case 'comment':
      return t('notifications:comment.grouped', values);
    case 'reply':
      return t('notifications:reply.grouped', values);
    case 'repost':
      return t('notifications:repost.grouped', values);
    case 'follow':
      return t('notifications:follow.grouped', values);
    case 'tag':
      return t('notifications:tag.grouped', values);
    case 'help_offer':
      return t('notifications:helpOffer.grouped', values);
    default:
      return assertNever(type);
  }
}

// Rows of several push groups. `follow`, `tag` and `help_offer` have one group a day, so they have
// no such key and stay grouped.
function socialMany(
  type: SocialRow['type'],
  actor: string,
  count: number,
  t: NotificationsT,
): string {
  const values = { actor, count, ...PLAIN_TEXT };
  switch (type) {
    case 'like':
      return t('notifications:like.pushMany', values);
    case 'comment':
      return t('notifications:comment.pushMany', values);
    case 'reply':
      return t('notifications:reply.pushMany', values);
    case 'repost':
      return t('notifications:repost.pushMany', values);
    case 'follow':
    case 'tag':
    case 'help_offer':
      return socialGrouped(type, actor, count, t);
    default:
      return assertNever(type);
  }
}

function socialUrl(row: SocialRow, others: number): string {
  switch (row.type) {
    case 'follow':
      return notificationDeepLink({ type: 'follow', actorHandle: row.actorHandle });
    case 'help_offer':
      return notificationDeepLink({
        type: 'help_offer',
        actorHandle: others === 0 ? row.actorHandle : null,
      });
    case 'repost':
      return notificationDeepLink({ type: 'repost', originalId: row.postId });
    case 'like':
    case 'comment':
    case 'reply':
    case 'tag':
      return notificationDeepLink({ type: row.type, postId: row.postId });
    default:
      return assertNever(row);
  }
}

// One row → the single key; rows of one group_key → grouped; rows of several → pushMany (4.5).
// The link is the newest row's: its post, the newest follower's profile, or that of the one who offered help.
function socialText(rows: readonly SocialRow[], t: NotificationsT): PushText {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  const actor = `@${newest.actorHandle}`;
  const others = new Set(rows.map((row) => row.actorId)).size - 1;
  const groups = new Set(rows.map((row) => row.groupKey)).size;
  const url = socialUrl(newest, others);
  if (others === 0) {
    return { title: null, body: socialSingle(newest.type, actor, t), url };
  }
  const body =
    groups > 1
      ? socialMany(newest.type, actor, others, t)
      : socialGrouped(newest.type, actor, others, t);
  return { title: null, body, url };
}

// The claimant's claim, by its decision; the person's current name.
function claimDecisionText(row: ClaimDecisionRow, t: NotificationsT): PushText {
  const values = { person: row.person.name, ...PLAIN_TEXT };
  let body: string;
  switch (row.decision) {
    case 'approved':
      body = t('notifications:claimDecision.approved', values);
      break;
    case 'rejected':
      body = t('notifications:claimDecision.rejected', values);
      break;
    case 'revoked':
      body = t('notifications:claimDecision.revoked', values);
      break;
    default:
      return assertNever(row.decision);
  }
  return {
    title: null,
    body,
    url: notificationDeepLink({ type: 'claim_decision', personSlug: row.person.slug }),
  };
}

function reportOutcomeText(row: ReportOutcomeRow, t: NotificationsT): PushText {
  return {
    title: null,
    body:
      row.outcome === 'actioned'
        ? t('notifications:reportOutcome.actioned', PLAIN_TEXT)
        : t('notifications:reportOutcome.dismissed', PLAIN_TEXT),
    url: notificationDeepLink({ type: 'report_outcome' }),
  };
}

// A suspension's sentence by its reason, with the address to appeal to; null reads as `other`.
function suspendedText(
  reason: SuspendedReason | null,
  supportEmail: string,
  t: NotificationsT,
): string {
  const values = { supportEmail, ...PLAIN_TEXT };
  const named = reason ?? 'other';
  switch (named) {
    case 'content_policy':
      return t('notifications:accountNotice.suspendedContentPolicy', values);
    case 'spam':
      return t('notifications:accountNotice.suspendedSpam', values);
    case 'impersonation':
      return t('notifications:accountNotice.suspendedImpersonation', values);
    case 'copyright':
      return t('notifications:accountNotice.suspendedCopyright', values);
    case 'under_18':
      return t('notifications:accountNotice.suspendedUnder18', values);
    case 'legal':
      return t('notifications:accountNotice.suspendedLegal', values);
    case 'other':
      return t('notifications:accountNotice.suspendedOther', values);
    default:
      return assertNever(named);
  }
}

function removedText({ subjectType, roomName }: AccountNoticeRow, t: NotificationsT): string {
  switch (subjectType) {
    case 'post':
      return t('notifications:accountNotice.removedPost', PLAIN_TEXT);
    case 'comment':
      return t('notifications:accountNotice.removedComment', PLAIN_TEXT);
    case 'declaration':
      return t('notifications:accountNotice.removedDeclaration', PLAIN_TEXT);
    case 'user':
    case 'export':
    case 'person':
      throw new RangeError('A removal names a post, a comment, a declaration or a room.');
    case 'room':
      return roomName === null
        ? t('notifications:accountNotice.removedMessageUnnamed', PLAIN_TEXT)
        : t('notifications:accountNotice.removedMessage', { room: roomName, ...PLAIN_TEXT });
    default:
      return assertNever(subjectType);
  }
}

// The address to appeal to; RangeError without one.
function supportEmailOf(ctx: RenderContext): string {
  const supportEmail = ctx.supportEmail ?? null;
  if (supportEmail === null) {
    throw new RangeError('A suspension names the support address.');
  }
  return supportEmail;
}

function accountNoticeBody(row: AccountNoticeRow, ctx: RenderContext): string {
  const { t } = ctx;
  switch (row.notice) {
    case 'export_ready':
      return t('notifications:accountNotice.exportReady', PLAIN_TEXT);
    case 'suspended':
      return suspendedText(row.suspendedReason, supportEmailOf(ctx), t);
    case 'chat_removed':
      return t('notifications:accountNotice.chatRemovedAppeal', {
        supportEmail: supportEmailOf(ctx),
        ...PLAIN_TEXT,
      });
    case 'chat_read_only':
      return t('notifications:accountNotice.chatReadOnlyAppeal', {
        supportEmail: supportEmailOf(ctx),
        ...PLAIN_TEXT,
      });
    case 'restored':
      return t('notifications:accountNotice.restored', PLAIN_TEXT);
    case 'content_removed':
      return removedText(row, t);
    case 'post_failed':
      return t('notifications:accountNotice.postFailed', PLAIN_TEXT);
    case 'profile_reset':
      return t('notifications:accountNotice.profileReset', PLAIN_TEXT);
    case 'way_in_added':
      return t('notifications:accountNotice.wayInAdded', PLAIN_TEXT);
    case 'way_in_requested':
      return t('notifications:accountNotice.wayInRequested', PLAIN_TEXT);
    case 'way_in_removed':
      return t('notifications:accountNotice.wayInRemoved', PLAIN_TEXT);
    case 'way_in_not_added':
      return t('notifications:accountNotice.wayInNotAdded', PLAIN_TEXT);
    case 'links_approved':
      return t('notifications:accountNotice.linksApproved', {
        person: personOf(row).name,
        ...PLAIN_TEXT,
      });
    case 'links_rejected':
      return t('notifications:accountNotice.linksRejected', {
        person: personOf(row).name,
        ...PLAIN_TEXT,
      });
    default:
      return assertNever(row.notice);
  }
}

// The person a links notice names; RangeError without one.
function personOf(row: AccountNoticeRow): PushPersonFacts {
  if (row.person === null) {
    throw new RangeError('A links notice names its person.');
  }
  return row.person;
}

function accountNoticeText(row: AccountNoticeRow, ctx: RenderContext): PushText {
  return {
    title: null,
    body: accountNoticeBody(row, ctx),
    url: notificationDeepLink({
      type: 'account_notice',
      notice: row.notice,
      personSlug: row.person?.slug ?? null,
    }),
  };
}

function finish(
  text: PushText,
  type: PushRow['type'],
  newestId: string,
  collapseId: string,
  ttl: number = PUSH_DELIVERY[type].ttl,
): RenderedPush {
  const delivery = PUSH_DELIVERY[type];
  return {
    title: text.title,
    body: text.body,
    // Ids and the route only (INV-46); never a title, a slug outside the path or a ballot line.
    data: { url: text.url, nid: newestId, t: type },
    ttl,
    priority: delivery.priority,
    collapseId,
    channelId: delivery.channelId,
    sound: 'default',
  };
}

/**
 * The push for the rows one J-notify.push job carries, newest first. The push services read the
 * collapse id too, so that of an alert that can be nameless holds the run or the row, never the
 * office, its election or a candidacy (INV-46). Throws RangeError for an
 * empty list, for rows of two types, for two rows of a type that is never batched, for a
 * reminder whose day count is negative, for a suspension while the support address is null, or
 * for a links notice without its person.
 */
export function renderPush(rows: readonly PushRow[], ctx: RenderContext): RenderedPush {
  const newest = rows[0];
  if (newest === undefined) {
    throw new RangeError('A push needs at least one row.');
  }
  switch (newest.type) {
    case 'like':
    case 'comment':
    case 'reply':
    case 'repost':
    case 'follow':
    case 'tag':
    case 'help_offer':
      return finish(
        socialText(sameType(rows, newest.type), ctx.t),
        newest.type,
        newest.id,
        `n:${newest.type}`,
      );
    case 'claim_decision': {
      const row = onlyRow(sameType(rows, 'claim_decision'));
      return finish(claimDecisionText(row, ctx.t), row.type, row.id, `n:claim:${row.claimId}`);
    }
    case 'group_invited': {
      const row = onlyRow(sameType(rows, 'group_invited'));
      return finish(
        groupInvitedText(row, ctx.t),
        row.type,
        row.id,
        `n:invited:${row.invitationId}`,
      );
    }
    case 'room_reply':
      return finish(
        roomReplyText(sameType(rows, 'room_reply'), ctx.t),
        newest.type,
        newest.id,
        'n:room_reply',
      );
    case 'report_outcome': {
      const row = onlyRow(sameType(rows, 'report_outcome'));
      return finish(reportOutcomeText(row, ctx.t), row.type, row.id, `n:report:${row.reportId}`);
    }
    case 'public_declaration':
      return finish(
        publicDeclarationText(sameType(rows, 'public_declaration'), ctx.t),
        newest.type,
        newest.id,
        'n:public_declaration',
      );
    case 'new_filing':
      return finish(
        newFilingText(sameType(rows, 'new_filing'), ctx.t),
        newest.type,
        newest.id,
        'n:new_filing',
      );
    case 'candidacy_changed':
      return finish(
        candidacyChangedText(sameType(rows, 'candidacy_changed'), ctx.t),
        newest.type,
        newest.id,
        'n:candidacy_changed',
      );
    case 'result_certified':
      return finish(
        resultCertifiedText(sameType(rows, 'result_certified'), ctx),
        newest.type,
        newest.id,
        newsCollapseId(newest),
      );
    case 'holder_changed':
      return finish(
        holderChangedText(sameType(rows, 'holder_changed'), ctx),
        newest.type,
        newest.id,
        newsCollapseId(newest),
      );
    case 'new_registration':
      return finish(
        newRegistrationText(sameType(rows, 'new_registration'), ctx.t),
        newest.type,
        newest.id,
        'n:new_registration',
      );
    case 'new_vote':
      return finish(
        newVoteText(sameType(rows, 'new_vote'), ctx),
        newest.type,
        newest.id,
        `n:new_vote:${newest.office.id}`,
      );
    case 'new_money':
      return finish(
        newMoneyText(sameType(rows, 'new_money'), ctx),
        newest.type,
        newest.id,
        `n:new_money:${newest.office.id}`,
      );
    case 'claim_prompt': {
      const row = onlyRow(sameType(rows, 'claim_prompt'));
      return finish(claimPromptText(row, ctx.t), row.type, row.id, `n:claim_prompt:${row.id}`);
    }
    case 'deadline_reminder': {
      const row = onlyRow(sameType(rows, 'deadline_reminder'));
      return finish(
        deadlineReminderText(row, ctx),
        row.type,
        row.id,
        // By closing day: two tracks of one election never replace each other on the device.
        `n:deadline:${row.runId ?? row.electionId}:${row.closesOn}`,
        // Never shown after the closing minute, whenever the device comes back (D-081).
        Math.min(row.secondsLeft, PUSH_DELIVERY.deadline_reminder.ttl),
      );
    }
    case 'deadline_changed': {
      const row = onlyRow(sameType(rows, 'deadline_changed'));
      return finish(
        deadlineChangedText(row, ctx.t),
        row.type,
        row.id,
        `n:deadline_changed:${row.runId}`,
      );
    }
    case 'government_ends': {
      const row = onlyRow(sameType(rows, 'government_ends'));
      return finish(
        governmentEndsText(row, ctx),
        row.type,
        row.id,
        `n:government_ends:${row.runId}`,
      );
    }
    case 'account_notice': {
      const row = onlyRow(sameType(rows, 'account_notice'));
      return finish(accountNoticeText(row, ctx), row.type, row.id, `n:account:${row.notice}`);
    }
    default:
      return assertNever(newest);
  }
}
