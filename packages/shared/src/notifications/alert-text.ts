// The sentences of a recorded vote and of a money total (D-945, D-948): one source for the push and
// for the Activity row. A caller that draws the name apart gives it wrapped in its own markers.
import { formatDate } from '../i18n/format/date.ts';
import { formatMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { VoteBasis } from '../bundle/records-schemas.ts';

// The code points of a measure's title a sentence holds at most.
const MEASURE_TITLE_MAX = 120;
const ELLIPSIS = '…';
const CENTS_PER_DOLLAR = 100;

function cutTitle(title: string): string {
  const points = Array.from(title);
  return points.length > MEASURE_TITLE_MAX
    ? `${points
        .slice(0, MEASURE_TITLE_MAX - 1)
        .join('')
        .trimEnd()}${ELLIPSIS}`
    : title;
}

/**
 * How the person voted, on what: one sentence for each option the records hold, and no stance. A
 * vote worked out from the result, or an absence taken from the attendance (D-1138), says so first,
 * so a cut push never reads as a recorded vote.
 */
export function newVoteSentence(
  vote: {
    person: string;
    option: string;
    voteBasis: VoteBasis;
    measureNumber: string;
    measureTitle: string;
  },
  t: TFunction,
): string {
  const values = {
    person: vote.person,
    identifier: vote.measureNumber,
    title: cutTitle(vote.measureTitle),
  };
  const said = optionSentence(vote.option, values, t);
  if (vote.voteBasis !== 'tally_derived') {
    return said;
  }
  return vote.option === 'absent' || vote.option === 'excused'
    ? t('notifications:newVote.fromAttendance', { sentence: said })
    : t('notifications:newVote.workedOut', { sentence: said });
}

function optionSentence(
  option: string,
  values: { person: string; identifier: string; title: string },
  t: TFunction,
): string {
  switch (option) {
    case 'yes':
      return t('notifications:newVote.row.yes', values);
    case 'no':
      return t('notifications:newVote.row.no', values);
    case 'present':
      return t('notifications:newVote.row.present', values);
    case 'abstain':
      return t('notifications:newVote.row.abstain', values);
    case 'absent':
      return t('notifications:newVote.row.absent', values);
    case 'excused':
      return t('notifications:newVote.row.excused', values);
    case 'not_voting':
      return t('notifications:newVote.row.notVoting', values);
    default:
      // An option this build has no sentence for is given as the record has it.
      return t('notifications:newVote.row.other', {
        ...values,
        option: option.replaceAll('_', ' '),
      });
  }
}

/** The office the news is about: after the sentence, so no title cuts off what is new. */
export function alertOfficeNote(office: string, t: TFunction): string {
  return t('notifications:rowOffice', { office });
}

/**
 * What the vote's sentence leaves out: the office, and the day of one vote or the number of
 * several. The stored day is the newest vote's, so several votes name none. `issues` is the
 * follower's matching issues over all the votes, joined for the locale.
 */
export function newVoteNote(
  note: { office: string; voteDate: string; votes: number; issues?: string | null },
  t: TFunction,
  locale: string,
): string {
  const issues = note.issues ?? '';
  const rest =
    note.votes <= 1
      ? t('notifications:newVote.rowDay', { date: formatDate(note.voteDate, locale, 'medium') })
      : issues === ''
        ? t('notifications:newVote.rowMore', { count: note.votes - 1 })
        : t('notifications:newVote.allIssues', { count: note.votes, issues });
  return `${alertOfficeNote(note.office, t)} ${rest}`;
}

/** What a person had raised before their newest report, and the day the reports before it ran to. */
export type MoneyBefore = { totalReceiptsCents: number; asOf: string };

function wholeDollars(cents: number, locale: string): string {
  return formatMoney(Math.round(cents / CENTS_PER_DOLLAR) * CENTS_PER_DOLLAR, locale);
}

/** The total before the newest report, with its own day. */
export function moneyBeforeSentence(before: MoneyBefore, t: TFunction, locale: string): string {
  return t('notifications:newMoney.rowBefore', {
    amount: wholeDollars(before.totalReceiptsCents, locale),
    date: formatDate(before.asOf, locale, 'medium'),
  });
}

/**
 * The person's total of a cycle in whole dollars, and the day it is of where a report states one;
 * then the total before the newest report with its own day, where the reports give it.
 */
export function newMoneySentence(
  total: {
    person: string;
    totalReceiptsCents: number;
    cycle: number;
    asOf: string | null;
    before?: MoneyBefore | null | undefined;
    /** The total is of several campaigns of the person together, and is said so (D-1169). */
    together?: boolean | undefined;
  },
  t: TFunction,
  locale: string,
): string {
  const together = total.together === true;
  const said = {
    person: total.person,
    amount: wholeDollars(total.totalReceiptsCents, locale),
    cycle: total.cycle,
  };
  if (total.asOf === null) {
    return together
      ? t('notifications:newMoney.rowTogetherNoDay', said)
      : t('notifications:newMoney.rowNoDay', said);
  }
  const dated = { ...said, date: formatDate(total.asOf, locale, 'medium') };
  const now = together
    ? t('notifications:newMoney.rowTogether', dated)
    : t('notifications:newMoney.row', dated);
  const before = total.before ?? null;
  return before === null ? now : `${now} ${moneyBeforeSentence(before, t, locale)}`;
}

/**
 * What a group of `new_vote` rows says, newest first: every vote of the newest row's holder over
 * the rows, and the issues of those votes, each once. Another holder's rows are not counted.
 */
export function holderVotes(
  rows: ReadonlyArray<{ personId: string; rollCallCount: number; issues: readonly string[] }>,
): { votes: number; issues: string[] } {
  const own = rows.filter((row) => row.personId === rows[0]?.personId);
  return {
    votes: own.reduce((votes, row) => votes + row.rollCallCount, 0),
    issues: [...new Set(own.flatMap((row) => row.issues))],
  };
}

/** How many people a group of alert rows names: a person of several rows is one. */
export function peopleNamed(rows: ReadonlyArray<{ personId: string }>): number {
  return new Set(rows.map((row) => row.personId)).size;
}
