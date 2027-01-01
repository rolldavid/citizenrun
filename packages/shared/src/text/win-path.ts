import { formatDate } from '../i18n/format/date.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import type {
  OfficeSummary,
  OfficeWinLine,
  WinPath,
  WinRecordTopic,
  WinResultPart,
  WinVotesPart,
} from '../schemas/civic.ts';
import { soleRunOf } from '../office/result-people.ts';
import { seatsNotKnown } from './seats-known.ts';
import { sentOrNull } from './sent-or-null.ts';

// L-win-path (D-943): what winning an office took and takes, templates only. Every output string is one
// whole catalog value; numbers and dates are formatted before interpolation. It words the office alone:
// the money and the record of a person stand on that person's page, and what a filing costs in the run
// plan (D-1175, D-1179).

/** Per part, in order; [] for a part of which nothing can be said. */
export type WinPathText = { result: string[]; votes: string[] };

type VoteOption = NonNullable<WinRecordTopic['latest'][number]['option']>;
type RecordRow = WinRecordTopic['latest'][number];

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function longDate(date: string, locale: string): string {
  return formatDate(date, locale, 'long');
}

/** Points with one decimal place, as L-win-path writes them. */
function points(value: number, locale: string): string {
  return formatNumber(value, locale, 1);
}

/** Points as basis points for the catalog's percent formatter. */
function pointsBp(value: number): number {
  return roundHalfAwayFromZero(value * 100);
}

function optionText(option: VoteOption, t: TFunction): string {
  switch (option) {
    case 'yes':
      return t('office:winPath.option.yes');
    case 'no':
      return t('office:winPath.option.no');
    case 'present':
      return t('office:winPath.option.present');
    case 'abstain':
      return t('office:winPath.option.abstain');
    case 'absent':
      return t('office:winPath.option.absent');
    case 'excused':
      return t('office:winPath.option.excused');
    case 'not_voting':
      return t('office:winPath.option.notVoting');
  }
}

// ---------------------------------------------------------------------------------------------
// (a) The last result

/** The seats an office fills; `seats` says nothing when `seatsKnown` is false (D-1111). */
type Seats = Pick<OfficeSummary, 'seats'> & Partial<Pick<OfficeSummary, 'seatsKnown'>>;

/**
 * The result's own sentence (W1 to W5), or null when the stored result says neither. Where the
 * number of seats is not known, the race is said to be decided, never won by one person (D-1111).
 */
function resultClause(
  part: WinResultPart,
  office: Seats,
  t: TFunction,
  locale: string,
): string | null {
  const retention = part.retention;
  const unknownSeats = seatsNotKnown(office);
  if (retention !== null) {
    const vars = { points: pointsBp(retention.yesPoints), year: yearOf(retention.electionDate) };
    // The stored outcome under the state's threshold, never yes against no; with none stated, the
    // yes share alone (D-1049).
    if (retention.retained === null) {
      return retention.certified
        ? t('office:winPath.result.retentionShare', vars)
        : t('office:winPath.result.retentionShareUnofficial', vars);
    }
    if (retention.retained) {
      return retention.certified
        ? t('office:winPath.result.retained', vars)
        : t('office:winPath.result.retainedUnofficial', vars);
    }
    return retention.certified
      ? t('office:winPath.result.notRetained', vars)
      : t('office:winPath.result.notRetainedUnofficial', vars);
  }
  const general = part.general;
  if (general === null) {
    return null;
  }
  const year = yearOf(general.electionDate);
  const sole = soleRunOf(general);
  if (sole === 'none_listed') {
    return general.certified
      ? t('office:winPath.result.noneListed', { year })
      : t('office:winPath.result.noneListedUnofficial', { year });
  }
  if (sole === 'nobody_else') {
    if (unknownSeats) {
      return general.certified
        ? t('office:winPath.result.uncontested', { year })
        : t('office:winPath.result.uncontestedUnofficial', { year });
    }
    return general.certified
      ? t('office:winPath.result.unopposed', { year })
      : t('office:winPath.result.unopposedUnofficial', { year });
  }
  if (general.marginVotes === null) {
    return null;
  }
  const count = general.marginVotes;
  if (general.marginPoints === null) {
    if (unknownSeats) {
      return general.certified
        ? t('office:winPath.result.decidedByVotes', { count, year })
        : t('office:winPath.result.decidedByVotesUnofficial', { count, year });
    }
    return general.certified
      ? t('office:winPath.result.wonByVotes', { count, year })
      : t('office:winPath.result.wonByVotesUnofficial', { count, year });
  }
  const vars = { count, points: points(general.marginPoints, locale), year };
  if (unknownSeats) {
    return general.certified
      ? t('office:winPath.result.decidedBy', vars)
      : t('office:winPath.result.decidedByUnofficial', vars);
  }
  if (office.seats > 1) {
    return general.certified
      ? t('office:winPath.result.closestSeat', vars)
      : t('office:winPath.result.closestSeatUnofficial', vars);
  }
  return general.certified
    ? t('office:winPath.result.wonBy', vars)
    : t('office:winPath.result.wonByUnofficial', vars);
}

/** The last result and its turnout. A result that two sources differ on is left out whole. */
function resultSentences(
  part: WinResultPart,
  seats: Seats,
  t: TFunction,
  locale: string,
): string[] {
  if (part.status !== 'known' || part.conflict) {
    return [];
  }
  const lines: string[] = [];
  const clause = resultClause(part, seats, t, locale);
  if (clause !== null) {
    lines.push(clause);
  }
  if (part.turnout !== null) {
    switch (part.turnout.baseKind) {
      case 'registered':
        lines.push(t('office:winPath.result.turnoutRegistered', { rate: part.turnout.rateBp }));
        break;
      case 'adults':
        lines.push(t('office:winPath.result.turnoutAdults', { rate: part.turnout.rateBp }));
        break;
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// (b) The votes that should win it

/**
 * One figure, with neither its range nor what it was worked out from, then that the primary decides or
 * why the seat is open. A term limit counted here is no fact of a source, and Ease is a score of ours:
 * neither is said.
 */
function votesSentences(part: WinVotesPart, t: TFunction, locale: string): string[] {
  if (part.status !== 'known') {
    return [];
  }
  const lines: string[] = [];
  if (part.votesToWin !== null) {
    lines.push(t('office:winPath.votes.about', { votes: formatNumber(part.votesToWin, locale) }));
  }
  if (part.decidedIn === 'primary') {
    lines.push(t('office:winPath.votes.primaryDecides'));
  }
  switch (part.openSeat) {
    case 'vacant':
      lines.push(t('office:winPath.votes.openVacant'));
      break;
    case 'not_running':
      lines.push(t('office:winPath.votes.openNotRunning'));
      break;
    case 'term_limited':
    case null:
      break;
  }
  return lines;
}

/** The office page's "What it takes to win" (L-win-path); a part nobody knows has no sentence. */
export function winPathSentences(
  path: Pick<WinPath, 'result' | 'votes'>,
  office: Seats,
  t: TFunction,
  locale: string,
): WinPathText {
  return {
    result: resultSentences(path.result, office, t, locale),
    votes: votesSentences(path.votes, t, locale),
  };
}

// ---------------------------------------------------------------------------------------------
// (c) A person's record on one topic, for that person's page

/** A latest row: a recorded option reads as a vote; an executive or local row with no option as sponsored. */
function rowSentence(row: RecordRow, t: TFunction, locale: string): string | null {
  const vars = { identifier: row.identifier, title: row.title, date: longDate(row.date, locale) };
  switch (row.kind) {
    case 'sponsored':
      return t('office:winPath.record.sponsored', vars);
    case 'vote':
      return row.option === null
        ? null
        : t('office:winPath.record.vote', { ...vars, option: optionText(row.option, t) });
    case 'executive':
    case 'local_vote':
      return row.option === null
        ? t('office:winPath.record.sponsored', vars)
        : t('office:winPath.record.vote', { ...vars, option: optionText(row.option, t) });
  }
}

/**
 * A person's record on one topic: how many items are listed (with a name to say it of), the newest ones
 * and the person's own words.
 */
export function recordTopicSentences(
  name: string | null,
  topic: WinRecordTopic,
  t: TFunction,
  locale: string,
): string[] {
  const lines: string[] = [];
  // No vote under a topic says nothing of the person: their votes may not be sorted by topic yet.
  if (name !== null && topic.listedCount > 0) {
    lines.push(
      t('office:winPath.record.listed', { count: topic.listedCount, name, topic: topic.topicName }),
    );
  }
  for (const row of topic.latest) {
    const sentence = rowSentence(row, t, locale);
    if (sentence !== null) {
      lines.push(sentence);
    }
  }
  if (topic.ownWords !== null) {
    // The quote is data: rendered verbatim inside the catalog's quotation marks.
    lines.push(
      t('office:winPath.record.ownWords', {
        quote: topic.ownWords.quote,
        date: longDate(topic.ownWords.pageDate, locale),
      }),
    );
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// The card line

function lineResult(result: NonNullable<OfficeWinLine['result']>, t: TFunction): string {
  switch (result.kind) {
    case 'unopposed':
      // An answer from before the verdict was sent bears nothing out.
      return sentOrNull(result.nobodyElseRan) === true
        ? t('office:winPath.line.unopposed', { year: result.year })
        : t('office:winPath.line.noneListed', { year: result.year });
    case 'margin':
      return result.seats === null
        ? t('office:winPath.line.decidedBy', { count: result.marginVotes, year: result.year })
        : t('office:winPath.line.wonBy', { count: result.marginVotes, year: result.year });
    case 'retained':
      return t('office:winPath.line.retained', {
        points: pointsBp(result.yesPoints),
        year: result.year,
      });
    case 'not_retained':
      return t('office:winPath.line.notRetained', { year: result.year });
    case 'retention':
      return t('office:winPath.line.retentionShare', {
        points: pointsBp(result.yesPoints),
        year: result.year,
      });
  }
}

/** What a line reads of the one the API sends: the clauses about the office, never a person's. */
export type OfficeLine = Pick<OfficeWinLine, 'result' | 'turnout' | 'votes' | 'ballot'>;

/**
 * The one line of a card or row (L-win-path): the last result, its turnout, the votes to win and the
 * filing deadline, joined by the separator; null when there is nothing to say.
 */
export function winLineText(line: OfficeLine, t: TFunction, locale: string): string | null {
  const items: string[] = [];
  if (line.result !== null) {
    items.push(lineResult(line.result, t));
  }
  if (line.turnout !== null) {
    items.push(t('office:winPath.line.turnout', { rate: line.turnout.rateBp }));
  }
  if (line.votes !== null) {
    const votes = formatNumber(line.votes.votesToWin, locale);
    items.push(
      line.votes.estimated
        ? t('office:winPath.line.votesAbout', { votes })
        : t('office:winPath.line.votes', { votes }),
    );
  }
  const deadline = line.ballot?.deadline ?? null;
  if (deadline !== null) {
    items.push(t('office:winPath.line.fileBy', { date: longDate(deadline.date, locale) }));
  }
  return items.length === 0 ? null : items.join(t('office:winPath.line.separator'));
}
