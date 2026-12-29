import {
  assertNever,
  formatDate,
  formatMoney,
  formatNumber,
  isAbout,
  sentOrNull,
} from '@citizenrun/shared';
import type { ShareStatement, TFunction } from '@citizenrun/shared';
import { foldForCanvas } from '../text/fold.ts';
import { camelKey } from './keys.ts';

// CARD-shared: what a shared thing says as one sentence. The API writes it into a link preview, the
// app gives it to a screen reader and to the sheet, so both say the same words.

type VoteOption = Extract<ShareStatement, { template: 'share.vote' }>['values']['option'];

/** The code of a whole country's offices: its place needs no code after it. */
const COUNTRY = 'US';

/** The place with its state's code, or alone where the place is the state or the country itself. */
export function placeWithState(place: string, state: string, t: TFunction): string {
  const code = state.trim();
  const whole =
    code === '' || code === COUNTRY || t(`common:state.${code.toLowerCase()}`) === place;
  return whole ? place : t('cards:place.inState', { place, state: code });
}

function voteSentence(
  option: VoteOption,
  said: { name: string; identifier: string },
  t: TFunction,
) {
  switch (option) {
    case 'yes':
      return t('cards:share.vote.yes', said);
    case 'no':
      return t('cards:share.vote.no', said);
    case 'present':
      return t('cards:share.vote.present', said);
    case 'abstain':
      return t('cards:share.vote.abstain', said);
    case 'absent':
      return t('cards:share.vote.absent', said);
    case 'excused':
      return t('cards:share.vote.excused', said);
    case 'not_voting':
      return t('cards:share.vote.notVoting', said);
    default:
      return assertNever(option);
  }
}

function motionSentence(
  option: VoteOption,
  said: { name: string; identifier: string },
  t: TFunction,
) {
  switch (option) {
    case 'yes':
      return t('cards:share.voteMotion.yes', said);
    case 'no':
      return t('cards:share.voteMotion.no', said);
    case 'present':
      return t('cards:share.voteMotion.present', said);
    case 'abstain':
      return t('cards:share.voteMotion.abstain', said);
    case 'absent':
      return t('cards:share.voteMotion.absent', said);
    case 'excused':
      return t('cards:share.voteMotion.excused', said);
    case 'not_voting':
      return t('cards:share.voteMotion.notVoting', said);
    default:
      return assertNever(option);
  }
}

/** A share of a vote of 100 as it is written: "61%". */
export function yesShareText(pct: number, t: TFunction, locale: string): string {
  return t('cards:figure.percent', { value: formatNumber(pct, locale) });
}

type Retention = Extract<ShareStatement, { template: 'share.result_retention' }>['values'];

function retentionSentence(
  values: Retention,
  said: { office: string; place: string; date: string },
  t: TFunction,
  locale: string,
): string {
  const { retained, yesPct } = values;
  if (yesPct === null) {
    if (retained === null) return t('cards:share.resultIn', said);
    return retained
      ? t('cards:share.resultKeptNoShare', said)
      : t('cards:share.resultNotKeptNoShare', said);
  }
  const counted = { ...said, share: yesShareText(yesPct, t, locale) };
  if (retained === null) return t('cards:share.resultYesShare', counted);
  return retained ? t('cards:share.resultKept', counted) : t('cards:share.resultNotKept', counted);
}

/** A result's sentence, and that it is not final where it is not. */
function resultSentence(
  statement: Extract<ShareStatement, { values: { certified: boolean } }>,
  t: TFunction,
  locale: string,
): string {
  const { template, values } = statement;
  const said = {
    office: values.office,
    place: values.place,
    date: formatDate(values.electionDate, locale, 'long'),
  };
  const sentence = ((): string => {
    switch (template) {
      case 'share.result_won':
        return values.winner === null
          ? t('cards:share.resultWonBy', { ...said, count: values.count })
          : t('cards:share.resultWon', { ...said, count: values.count, winner: values.winner });
      case 'share.result_decided':
        return t('cards:share.resultDecided', { ...said, count: values.count });
      case 'share.result_unopposed':
        if (sentOrNull(values.nobodyElseRan) !== true) {
          return values.winner === null
            ? t('cards:share.resultNoneListedBy', said)
            : t('cards:share.resultNoneListed', { ...said, winner: values.winner });
        }
        return values.winner === null
          ? t('cards:share.resultUnopposedBy', said)
          : t('cards:share.resultUnopposed', { ...said, winner: values.winner });
      case 'share.result_retention':
        return retentionSentence(values, said, t, locale);
      case 'share.result_in':
        return t('cards:share.resultIn', said);
      default:
        return assertNever(statement);
    }
  })();
  return values.certified ? sentence : [sentence, t('cards:results.unofficial')].join(' ');
}

type Filing = Extract<ShareStatement, { template: 'share.office_filing' }>['values'];

/** True when the day filing closes is an estimate: it is then never said without "about". */
export function isAboutDeadline({ closesOn, confidence }: Filing): boolean {
  return isAbout(closesOn, confidence === null ? null : { confidence }, null);
}

/**
 * The statement of a shared thing as a whole sentence, in fixed words: neutral, and never with a
 * value that is not known. A filing deadline carries the caution line with it.
 */
export function shareSentence(statement: ShareStatement, t: TFunction, locale: string): string {
  const day = (date: string): string => formatDate(date, locale, 'long');
  switch (statement.template) {
    case 'share.office':
    case 'share.office_filing':
    case 'share.office_ended':
    case 'share.office_retired': {
      const { office, state } = statement.values;
      const said = { office, place: placeWithState(statement.values.place, state, t) };
      if (statement.template === 'share.office_filing') {
        const closes = { ...said, date: day(statement.values.closesOn) };
        const sentence = isAboutDeadline(statement.values)
          ? t('cards:share.officeFilingAbout', closes)
          : t('cards:share.officeFiling', closes);
        return [sentence, t('common:confirmBeforeFiling')].join(' ');
      }
      if (statement.template === 'share.office_ended') {
        return t('cards:share.officeEnded', { ...said, date: day(statement.values.endedOn) });
      }
      return statement.template === 'share.office_retired'
        ? t('cards:share.officeRetired', said)
        : t('cards:share.office', said);
    }
    case 'share.person':
      return t('cards:share.person', { name: statement.values.name });
    case 'share.person_holds': {
      const { since, ...said } = statement.values;
      return since === null
        ? t('cards:share.personHoldsNow', said)
        : t('cards:share.personHolds', { ...said, year: since.slice(0, 4) });
    }
    case 'share.person_term_ended': {
      const { endedOn, ...said } = statement.values;
      return t('cards:share.personTermEnded', { ...said, date: day(endedOn) });
    }
    case 'share.person_candidate': {
      const { electionDate, ...said } = statement.values;
      return electionDate === null
        ? t('cards:share.personCandidateNoDate', said)
        : t('cards:share.personCandidate', { ...said, date: day(electionDate) });
    }
    case 'share.person_held':
      return t('cards:share.personHeld', statement.values);
    case 'share.vote': {
      const { option, ...said } = statement.values;
      return voteSentence(option, said, t);
    }
    case 'share.vote_motion': {
      const { option, ...said } = statement.values;
      return motionSentence(option, said, t);
    }
    case 'share.money': {
      const { name, raisedCents, level, cycle, through } = statement.values;
      if (raisedCents === 0) {
        return t('cards:share.moneyNone', { name, date: day(through) });
      }
      const said = { name, amount: formatMoney(raisedCents, locale), date: day(through) };
      return isTwoYears({ level, cycle })
        ? t('cards:share.moneyPeriod', { ...said, cycle })
        : t('cards:share.money', { ...said, year: String(cycle) });
    }
    case 'share.result_won':
    case 'share.result_decided':
    case 'share.result_unopposed':
    case 'share.result_retention':
    case 'share.result_in':
      return resultSentence(statement, t, locale);
    default:
      return assertNever(statement);
  }
}

function voteTitle(option: VoteOption, identifier: string, t: TFunction): string {
  switch (option) {
    case 'yes':
      return t('cards:sharedCard.vote.yes', { identifier });
    case 'no':
      return t('cards:sharedCard.vote.no', { identifier });
    case 'present':
      return t('cards:sharedCard.vote.present', { identifier });
    case 'abstain':
      return t('cards:sharedCard.vote.abstain', { identifier });
    case 'absent':
      return t('cards:sharedCard.vote.absent', { identifier });
    case 'excused':
      return t('cards:sharedCard.vote.excused', { identifier });
    case 'not_voting':
      return t('cards:sharedCard.vote.notVoting', { identifier });
    default:
      return assertNever(option);
  }
}

function motionTitle(option: VoteOption, t: TFunction): string {
  switch (option) {
    case 'yes':
      return t('cards:sharedCard.motion.yes');
    case 'no':
      return t('cards:sharedCard.motion.no');
    case 'present':
      return t('cards:sharedCard.motion.present');
    case 'abstain':
      return t('cards:sharedCard.motion.abstain');
    case 'absent':
      return t('cards:sharedCard.motion.absent');
    case 'excused':
      return t('cards:sharedCard.motion.excused');
    case 'not_voting':
      return t('cards:sharedCard.motion.notVoting');
    default:
      return assertNever(option);
  }
}

/**
 * The words of a card that stand largest: what is said, with who and where left to the lines round
 * it. `measureName` is the short name of a vote's measure, said in place of its number.
 */
export function shareTitle(
  statement: ShareStatement,
  t: TFunction,
  locale: string,
  measureName: string | null = null,
): string {
  switch (statement.template) {
    case 'share.office':
    case 'share.office_filing':
    case 'share.office_ended':
    case 'share.office_retired':
      return statement.values.office;
    case 'share.person':
    case 'share.person_holds':
    case 'share.person_term_ended':
    case 'share.person_candidate':
    case 'share.person_held':
      return statement.values.name;
    case 'share.vote':
      return voteTitle(statement.values.option, measureName ?? statement.values.identifier, t);
    case 'share.vote_motion':
      return motionTitle(statement.values.option, t);
    case 'share.money':
      if (statement.values.raisedCents === 0) return t('cards:sharedCard.noMoney');
      return t('cards:sharedCard.raisedRow', {
        amount: formatMoney(statement.values.raisedCents, locale),
      });
    case 'share.result_won':
      return t('cards:results.wonBy', { count: statement.values.count });
    case 'share.result_decided':
      return t('cards:results.decidedBy', { count: statement.values.count });
    case 'share.result_unopposed':
      return sentOrNull(statement.values.nobodyElseRan) === true
        ? t('cards:sharedCard.unopposed')
        : t('cards:results.noneListed');
    case 'share.result_retention': {
      const { retained, yesPct } = statement.values;
      if (retained !== null) {
        return retained ? t('cards:sharedCard.kept') : t('cards:sharedCard.notKept');
      }
      return yesPct === null
        ? t('cards:results.in')
        : t('cards:sharedCard.yesShare', { share: yesShareText(yesPct, t, locale) });
    }
    case 'share.result_in':
      return t('cards:results.in');
    default:
      return assertNever(statement);
  }
}

/** True for a federal period, which is two years and not one election's. */
function isTwoYears({ level, cycle }: { level: string; cycle: number }): boolean {
  return level === 'federal' && cycle % 2 === 0;
}

/** The period of a sum and the last day its reports cover: the period the sentence names. */
export function moneyPeriodText(
  money: { level: string; cycle: number; through: string },
  t: TFunction,
  locale: string,
): string {
  const date = formatDate(money.through, locale, 'medium');
  return isTwoYears(money)
    ? t('cards:sharedCard.inPeriod', { cycle: money.cycle, date })
    : t('cards:sharedCard.forYear', { year: String(money.cycle), date });
}

/** The most letters of a measure's name that stands in the largest type of a card. */
const SHORT_NAME = 45;
/** How the full title of a bill opens: a sentence of the law and no name. */
const LEGAL_OPENING =
  /^(?:(?:an?|the)\s+(?:act|bill|law|ordinance|resolution|measure|joint|concurrent)\b|(?:relating|relative|concerning|regarding|providing|amending|authorizing|to)\b)/iu;

/**
 * A measure's name as its source writes it, where it is short enough to be said in place of the
 * number; null for a long title, one that opens as a law does, or none.
 */
export function shortMeasureName(measure: {
  identifier: string | null;
  title: string | null;
}): string | null {
  const name = foldForCanvas(measure.title ?? '', 'title').replace(/\.$/u, '');
  return name === '' ||
    name === measure.identifier ||
    Array.from(name).length > SHORT_NAME ||
    LEGAL_OPENING.test(name)
    ? null
    : name;
}

/** The short name of an office type, for a title a face cannot draw. */
export function officeTypeWords(officeTypeId: string, t: TFunction): string {
  return t(`cards:officeType.${camelKey(officeTypeId)}`);
}
