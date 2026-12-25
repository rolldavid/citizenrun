// The sentences of a recorded vote and of a money total (D-945, D-948): one source for the push and
// for the Activity row. A caller that draws the name apart gives it wrapped in its own markers.
import { formatDate } from '../i18n/format/date.ts';
import { formatMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';

// The code points of a measure's title a sentence holds at most.
const MEASURE_TITLE_MAX = 120;
const ELLIPSIS = '…';
const CENTS_PER_DOLLAR = 100;
// The sentences are drawn as plain text, never as markup.
const PLAIN_TEXT = { interpolation: { escapeValue: false } } as const;

function cutTitle(title: string): string {
  const points = Array.from(title);
  return points.length > MEASURE_TITLE_MAX
    ? `${points
        .slice(0, MEASURE_TITLE_MAX - 1)
        .join('')
        .trimEnd()}${ELLIPSIS}`
    : title;
}

/** How the person voted, on what: one sentence for each option the records hold, and no stance. */
export function newVoteSentence(
  vote: { person: string; option: string; measureNumber: string; measureTitle: string },
  t: TFunction,
): string {
  const values = {
    person: vote.person,
    identifier: vote.measureNumber,
    title: cutTitle(vote.measureTitle),
    ...PLAIN_TEXT,
  };
  switch (vote.option) {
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
        option: vote.option.replaceAll('_', ' '),
      });
  }
}

/** The office the news is about: after the sentence, so no title cuts off what is new. */
export function alertOfficeNote(office: string, t: TFunction): string {
  return t('notifications:rowOffice', { office, ...PLAIN_TEXT });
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
        : t('notifications:newVote.allIssues', { count: note.votes, issues, ...PLAIN_TEXT });
  return `${alertOfficeNote(note.office, t)} ${rest}`;
}

/** The person's total of a cycle in whole dollars, and the day it is of. */
export function newMoneySentence(
  total: { person: string; totalReceiptsCents: number; cycle: number; asOf: string },
  t: TFunction,
  locale: string,
): string {
  const dollars = Math.round(total.totalReceiptsCents / CENTS_PER_DOLLAR) * CENTS_PER_DOLLAR;
  return t('notifications:newMoney.row', {
    person: total.person,
    amount: formatMoney(dollars, locale),
    cycle: total.cycle,
    date: formatDate(total.asOf, locale, 'medium'),
    ...PLAIN_TEXT,
  });
}
