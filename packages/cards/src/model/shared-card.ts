import {
  assertNever,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatShare,
  isIssueId,
} from '@citizenrun/shared';
import type {
  IssueId,
  Media,
  OfficeSummary,
  ShareOfficeRef,
  SharePerson,
  ShareSource,
  SharedThing,
  ShareStatement,
  TFunction,
} from '@citizenrun/shared';
import { CANVAS } from '../canvas.ts';
import { FALLBACK_ILLUSTRATION, hasOfficeType, illustrationFor } from '../art/illustration.ts';
import type { LocatedPlace } from '../art/locate-place.ts';
import type { CardContext } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { canDraw, foldForCanvas } from '../text/fold.ts';
import { checkedDate, officeSourceLines } from '../text/source-line.ts';
import { filingCount, FLAG_DAYS, officePay, saysDate } from './office-facts.ts';
import type { OfficePay } from './office-facts.ts';
import { officePlace } from './office-place.ts';
import { levelLabel, partyWords } from './office-text.ts';
import { publisherSourceLine } from './poster-parts.ts';
import {
  isAboutDeadline,
  moneyPeriodText,
  officeTypeWords,
  placeWithState,
  shareSentence,
  shareTitle,
  shortMeasureName,
  yesShareText,
} from './shared-words.ts';
import { initialsOf } from './thumbnail-candidate.ts';

// CARD-shared: the model of a shared thing's card, of its tile in a grid and of its row in a message.
// Two families: a poster for an office, an open seat and a result, a statement for a person, a vote
// and money raised; and a quiet card for a thing that is being checked or is gone. One thing stands
// large on each. A value that is not known has no line.

/** A person as a card shows one: a round picture, or the initials, with the name beside or under it. */
export type SharedFace = {
  name: string;
  initials: string;
  /** A JPEG address in the app, a data URI on the server; null draws the initials. */
  photoHref: string | null;
};

/** A line of a card: `strong` in the text color, `quiet` in the secondary one. */
export type SharedLine = {
  text: string;
  tone: 'strong' | 'quiet';
  /** Left out first where a plate has no room for all of its lines. */
  spare?: true;
};

type Common = {
  /** Said when the fact was corrected after the share; null otherwise. */
  note: string | null;
  /** The source, then the picture's credit. */
  sources: readonly string[];
};

export type SharedPosterModel = Common & {
  kind: 'poster';
  /** The kind of fact, set in capitals. */
  kicker: string;
  title: string;
  /** Under the title: the place of an office, or who won. */
  second: string | null;
  /** Under that, quiet: what an office pays while its filing deadline has the foot. */
  third: string | null;
  /** The one line under the title in a grid cell: the place, who won, or that a result is not final. */
  tileLine: string | null;
  /** The drawing of the office, on a white plate. */
  illustrationId: string;
  /** Where the office is in its state, in the drawing's place; null where the drawing stands. */
  place: LocatedPlace | null;
  /** At the foot, beside the picture. */
  lines: readonly SharedLine[];
  /** Filing closes in seven days or fewer: the kicker says so on coral. */
  soon: boolean;
};

/** What the plate of a statement shows beside its words: the issue of a measure, or a building. */
export type SharedSign =
  { kind: 'issue'; id: IssueId } | { kind: 'office'; illustrationId: string };

export type SharedStatementModel = Common & {
  kind: 'statement';
  /** Whose fact it is, at the head: how the person stands to the office is never left out. */
  person: SharedFace & { office: string | null; place: string | null };
  title: string;
  /** True for a sum of money, whose words keep one size from card to card. */
  figure: boolean;
  /** The plate at the foot: what the fact is about. */
  matter: {
    sign: SharedSign;
    /** The part of the bar that is filled, from 0 to 1; null without a bar. */
    share: number | null;
    lines: readonly SharedLine[];
  };
  tile: {
    /**
     * In a grid cell: the office a sum was raised for where it is another than the person's, else
     * how the person stands to the office where they are not in it.
     */
    standing: string | null;
    /** The day of the vote, or the last one of the reports. */
    line: string | null;
    /** That line in a small square, which has no room for the day of a vote. */
    squareLine: string | null;
  };
};

export type SharedPersonModel = Common & {
  kind: 'person';
  kicker: string;
  face: SharedFace;
  lines: readonly SharedLine[];
  /** The one line under the name in a grid cell. */
  tileLine: string | null;
  /** That line in a small square, where no cut may take away that a term ended. */
  squareLine: string | null;
  illustrationId: string | null;
};

export type SharedQuietModel = Common & {
  kind: 'quiet';
  kicker: string;
  title: string;
  more: string;
  /** Whom or what the share is about; null when it is gone. */
  subject: { name: string; place: string | null } | null;
};

export type SharedCardModel =
  SharedPosterModel | SharedStatementModel | SharedPersonModel | SharedQuietModel;

/** What the caller decides: the address a canvas draws a picture from, or null for the initials. */
export type SharedCardOptions = { photoHrefFor: (avatar: Media) => string | null };

/** In the app a picture is drawn from its own address. */
export const APP_PICTURES: SharedCardOptions = { photoHrefFor: (avatar) => avatar.url };

/** A title the face can draw, else the short name of the office's type, else its level. */
function titleOf(
  office: { title: string; officeTypeId: string; level: OfficeSummary['level'] },
  t: TFunction,
): string {
  if (canDraw(office.title, 'title')) return office.title;
  return hasOfficeType(office.officeTypeId)
    ? officeTypeWords(office.officeTypeId, t)
    : levelLabel(office.level, t);
}

function placeOf(place: string, state: string, t: TFunction): string | null {
  const drawn = foldForCanvas(place, 'medium');
  return drawn === '' ? null : placeWithState(drawn, state, t);
}

/** The source line of a fact, with the day it was checked; none where neither is known. */
function sourceLine(source: ShareSource | null, t: TFunction, ctx: CardContext): string[] {
  if (source === null) return [];
  const { checkedAt } = source;
  if (checkedAt === null) {
    const bare = publisherSourceLine(source.url, (publisher) =>
      t('cards:sharedCard.sourceNoDay', { publisher }),
    );
    return bare === null ? [] : [bare];
  }
  const date = checkedDate(checkedAt, ctx);
  return [
    publisherSourceLine(source.url, (publisher) =>
      t('cards:sharedCard.source', { publisher, date }),
    ) ?? t('cards:sharedCard.sourceChecked', { date }),
  ];
}

function noteOf(shared: SharedThing, t: TFunction): string | null {
  return shared.state === 'changed' ? t('cards:sharedCard.changed') : null;
}

function strong(text: string): SharedLine {
  return { text, tone: 'strong' };
}

function quiet(text: string): SharedLine {
  return { text, tone: 'quiet' };
}

/** A line, or none for a text that is not known. */
function strongOf(text: string | null): SharedLine[] {
  return text === null || text === '' ? [] : [strong(text)];
}

function quietOf(text: string | null): SharedLine[] {
  return text === null || text === '' ? [] : [quiet(text)];
}

// ------------------------------------------------------------------------------------- offices

function payText(pay: OfficePay, t: TFunction, ctx: CardContext): string {
  const amount = formatMoney(pay.cents, ctx.locale);
  const { about } = pay;
  switch (pay.period) {
    case 'none':
      return t('cards:sharedCard.unpaid');
    case 'year':
      return about
        ? t('cards:sharedCard.payYear_about', { amount })
        : t('cards:sharedCard.payYear', { amount });
    case 'month':
      return about
        ? t('cards:sharedCard.payMonth_about', { amount })
        : t('cards:sharedCard.payMonth', { amount });
    case 'meeting':
      return about
        ? t('cards:sharedCard.payMeeting_about', { amount })
        : t('cards:sharedCard.payMeeting', { amount });
    case 'day':
      return about
        ? t('cards:sharedCard.payDay_about', { amount })
        : t('cards:sharedCard.payDay', { amount });
    default:
      return assertNever(pay.period);
  }
}

function votesText(office: OfficeSummary, t: TFunction): string | null {
  const votes = office.votesToWin;
  if (votes === null) return null;
  return office.votesEstimated === true
    ? t('cards:sharedCard.votes_about', { count: votes })
    : t('cards:sharedCard.votes', { count: votes });
}

/** What is known of an office someone could run for: its pay, then the votes that win it. */
function officeLines(office: OfficeSummary, t: TFunction, ctx: CardContext): SharedLine[] {
  const pay = officePay(office);
  const votes = votesText(office, t);
  return [
    ...(pay === null ? [] : [strong(payText(pay, t, ctx))]),
    ...(votes === null ? [] : [quiet(votes)]),
  ];
}

/** The pay as one quiet line under the place, with the votes that win where both fit it. */
function payLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const known = officePay(office);
  if (known === null) return null;
  const pay = payText(known, t, ctx);
  const votes = votesText(office, t);
  if (votes === null) return pay;
  const both = t('cards:sharedCard.payAndVotes', { pay, votes });
  const style = { face: 'regular', size: CANVAS.type.shared.quiet } as const;
  return measureText(both, style) <= CANVAS.measure ? both : pay;
}

function isThisYear(date: string, ctx: CardContext): boolean {
  return Number(date.slice(0, 4)) === ctx.now.getUTCFullYear();
}

/**
 * The day filing closes, with its hour where a source gives one, and "about" for an estimate. On the
 * last day it says that the hour is not known, where nobody gives it.
 */
function closingDay(
  office: OfficeSummary,
  closesOn: string,
  { low, lastDay }: { low: boolean; lastDay: boolean },
  t: TFunction,
  ctx: CardContext,
): string {
  const date = formatDate(
    closesOn,
    ctx.locale,
    isThisYear(closesOn, ctx) ? 'weekdayShort' : 'weekdayMedium',
  );
  if (low) return t('cards:sharedCard.dateAbout', { date });
  const deadline = office.filingDeadline;
  if (lastDay && deadline?.time === null) return t('cards:sharedCard.dateNoHour', { date });
  return deadline === null || deadline.time === null || deadline.date !== closesOn
    ? t('cards:sharedCard.day', { date })
    : t('cards:sharedCard.dateAt', {
        date,
        time: formatLocalTime(deadline.time, deadline.timezone, t),
      });
}

function officeModel(
  shared: Extract<SharedThing, { type: 'office' }>,
  statement: ShareStatement,
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): SharedPosterModel {
  const place = placeOf(office.jurisdiction.name, office.jurisdiction.state, t);
  const base = {
    kind: 'poster',
    kicker: levelLabel(office.level, t),
    note: noteOf(shared, t),
    title: titleOf(office, t),
    second: place,
    third: null,
    tileLine: place,
    illustrationId: illustrationFor(office.officeTypeId),
    place: officePlace(office),
    soon: false,
  } as const;
  if (statement.template === 'share.office_ended') {
    return {
      ...base,
      lines: [
        strong(
          t('cards:sharedCard.officeEnded', {
            date: formatDate(statement.values.endedOn, ctx.locale, 'medium'),
          }),
        ),
      ],
      sources: [],
    };
  }
  if (statement.template === 'share.office_retired') {
    return { ...base, lines: [strong(t('cards:sharedCard.officeRetired'))], sources: [] };
  }
  if (statement.template === 'share.office_filing') {
    const { closesOn } = statement.values;
    const low = isAboutDeadline(statement.values);
    const count = filingCount(office, ctx);
    const filing = officeSourceLines(office, t, ctx).filter((line) => line.field === 'filing');
    const sources = [
      ...(filing.length > 0 ? filing.map((line) => line.line) : sourceLine(shared.source, t, ctx)),
      t('common:confirmBeforeFiling'),
    ];
    // Nobody counts to a day months away, nor while filing is not known to be open: there the day
    // itself leads. An estimated day has no count.
    const near =
      count.kind === 'countable' && count.date === closesOn && !saysDate(count.days)
        ? count.days
        : null;
    const counted = near !== null && !low;
    const day = closingDay(office, closesOn, { low, lastDay: near === 0 }, t, ctx);
    const closed = count.kind === 'closed';
    const lead = closed
      ? t('cards:deadline.closed')
      : near === null
        ? closesOnText(statement.values, t, ctx.locale, 'medium')
        : low
          ? t('cards:fact.filingCloses')
          : near === 0
            ? t('cards:sharedCard.closesToday')
            : t('cards:deadline.closesIn', { count: near });
    const soon = counted && near <= FLAG_DAYS;
    // Before filing opens, the day it does stands over the day it closes.
    const opens =
      count.kind === 'opens' && count.date === closesOn
        ? [
            strong(
              t('cards:deadline.opensOn', {
                date: formatDate(count.opensOn, ctx.locale, 'medium'),
              }),
            ),
          ]
        : [];
    return {
      ...base,
      third: payLine(office, t, ctx),
      // In its last days the count takes the first line of the card, on coral.
      kicker: soon ? lead : base.kicker,
      // A line that says the day already takes no second one.
      lines: soon
        ? [strong(day)]
        : near === null && !closed
          ? [...opens, strong(lead)]
          : [strong(lead), strong(day)],
      soon,
      sources,
    };
  }
  return {
    ...base,
    lines: officeLines(office, t, ctx),
    sources: officeSourceLines(office, t, ctx)
      .filter((line) => line.field !== 'filing')
      .map((line) => line.line)
      .slice(0, 2),
  };
}

// ------------------------------------------------------------------------------------- results

type ResultStatement = Extract<ShareStatement, { values: { certified: boolean } }>;

function isResult(statement: ShareStatement): statement is ResultStatement {
  return 'certified' in statement.values;
}

/** Who won, or how a vote on keeping the holder went; null where no source says it. */
function resultSecond(statement: ResultStatement, t: TFunction, ctx: CardContext): string | null {
  switch (statement.template) {
    case 'share.result_won':
    case 'share.result_unopposed': {
      const winner = foldForCanvas(statement.values.winner ?? '', 'medium');
      return winner === '' ? null : winner;
    }
    case 'share.result_retention': {
      const { retained, yesPct } = statement.values;
      return retained === null || yesPct === null
        ? null
        : t('cards:sharedCard.yesShare', { share: yesShareText(yesPct, t, ctx.locale) });
    }
    case 'share.result_decided':
    case 'share.result_in':
      return null;
    default:
      return assertNever(statement);
  }
}

function resultModel(
  shared: Extract<SharedThing, { type: 'result' }>,
  statement: ResultStatement,
  t: TFunction,
  ctx: CardContext,
): SharedPosterModel | null {
  if (shared.details === null) return null;
  const { office, result } = shared.details;
  const place = placeOf(office.jurisdiction.name, office.jurisdiction.state, t);
  const { certified } = statement.values;
  const second = resultSecond(statement, t, ctx);
  return {
    kind: 'poster',
    kicker: certified ? t('cards:sharedKicker.result') : t('cards:sharedKicker.unofficial'),
    note: noteOf(shared, t),
    title: shareTitle(statement, t, ctx.locale),
    second,
    third: null,
    tileLine: certified ? second : t('cards:sharedKicker.unofficial'),
    illustrationId: illustrationFor(office.officeTypeId),
    place: officePlace(office),
    lines: [
      strong(titleOf(office, t)),
      ...(place === null ? [] : [quiet(place)]),
      quiet(
        t('cards:sharedCard.day', {
          date: formatDate(statement.values.electionDate, ctx.locale, 'medium'),
        }),
      ),
      ...(result.turnoutPct === null
        ? []
        : [
            quiet(
              t('cards:sharedCard.turnout', {
                share: yesShareText(result.turnoutPct, t, ctx.locale),
              }),
            ),
          ]),
    ],
    soon: false,
    sources: sourceLine(shared.source, t, ctx),
  };
}

// ------------------------------------------------------------------------- people, votes, money

function faceOf(person: SharePerson, options: SharedCardOptions): SharedFace {
  const name = foldForCanvas(person.name, 'title');
  return {
    name,
    initials: initialsOf(name),
    photoHref: person.avatar === null ? null : options.photoHrefFor(person.avatar),
  };
}

/** The credit of the picture a card draws; none for initials. */
function creditLine(person: SharePerson, face: SharedFace, t: TFunction): string[] {
  const credit = foldForCanvas(person.avatarCredit ?? '', 'regular');
  return face.photoHref === null || credit === '' ? [] : [t('cards:sharedCard.photo', { credit })];
}

function drawingOf(office: ShareOfficeRef | null): string | null {
  return office === null ? null : illustrationFor(office.officeTypeId);
}

/** How a person stands to the office they are shown with; null where no office is known. */
function relationText(person: SharePerson, t: TFunction, ctx: CardContext): string | null {
  if (person.office === null) return null;
  const office = titleOf(person.office, t);
  switch (person.standing) {
    case 'holds':
      return office;
    case 'candidate':
      return t('cards:sharedCard.candidateFor', { office });
    case 'term_ended':
      return person.until === null
        ? t('cards:sharedCard.formerly', { office })
        : t('cards:sharedCard.officeTermEnded', {
            office,
            date: formatDate(person.until, ctx.locale, 'medium'),
          });
    case 'held':
      return person.until === null
        ? t('cards:sharedCard.formerly', { office })
        : t('cards:sharedCard.formerlyUntil', { office, year: person.until.slice(0, 4) });
    case 'none':
      return null;
    default:
      return assertNever(person.standing);
  }
}

/** The same in two words for a grid cell; null for a person who is in the office now. */
function shortStanding(person: SharePerson, t: TFunction): string | null {
  switch (person.standing) {
    case 'candidate':
      return t('cards:sharedCard.tileCandidate');
    case 'term_ended':
      return t('cards:sharedCard.tileTermEnded');
    case 'held':
      return t('cards:sharedCard.tileFormer');
    case 'holds':
    case 'none':
      return null;
    default:
      return assertNever(person.standing);
  }
}

/** The person at the head of a vote or a sum. The party is left out. */
function whoOf(
  person: SharePerson,
  face: SharedFace,
  t: TFunction,
  ctx: CardContext,
): SharedStatementModel['person'] {
  const { office } = person;
  return {
    ...face,
    office: relationText(person, t, ctx),
    place: office === null ? null : placeOf(office.place, office.state, t),
  };
}

function personKicker(standing: SharePerson['standing'], t: TFunction): string {
  switch (standing) {
    case 'holds':
      return t('cards:sharedKicker.inOffice');
    case 'term_ended':
      return t('cards:sharedKicker.termEnded');
    case 'candidate':
      return t('cards:sharedKicker.candidate');
    case 'held':
      return t('cards:sharedKicker.held');
    case 'none':
      return t('cards:sharedKicker.person');
    default:
      return assertNever(standing);
  }
}

/** Where the person stands with the office, as one line; null where no day is known for it. */
function standingLine(person: SharePerson, t: TFunction, ctx: CardContext): string | null {
  switch (person.standing) {
    case 'holds':
      return person.since === null
        ? t('cards:sharedCard.inOffice')
        : t('cards:sharedCard.since', { year: person.since.slice(0, 4) });
    case 'term_ended':
      return person.until === null
        ? t('cards:holder.notConfirmed')
        : t('cards:sharedCard.termEnded', { date: formatDate(person.until, ctx.locale, 'medium') });
    case 'candidate':
      return person.electionDate === null
        ? null
        : t('cards:sharedCard.election', {
            date: formatDate(person.electionDate, ctx.locale, 'medium'),
          });
    case 'held':
    case 'none':
      return null;
    default:
      return assertNever(person.standing);
  }
}

function personModel(
  shared: Extract<SharedThing, { type: 'person' }>,
  t: TFunction,
  ctx: CardContext,
  options: SharedCardOptions,
): SharedPersonModel | null {
  if (shared.details === null) return null;
  const { person } = shared.details;
  const face = faceOf(person, options);
  const place =
    person.office === null ? null : placeOf(person.office.place, person.office.state, t);
  const standing = standingLine(person, t, ctx);
  const party =
    person.party.kind === 'nonpartisan'
      ? t('common:party.nonpartisan')
      : partyWords(person.party, t);
  const last =
    standing === null
      ? party
      : party === null
        ? standing
        : t('cards:sharedCard.withParty', { line: standing, party });
  const tileLine = relationText(person, t, ctx) ?? t('cards:sharedCard.record');
  return {
    kind: 'person',
    kicker: personKicker(person.standing, t),
    note: noteOf(shared, t),
    face,
    lines: [
      ...(person.office === null ? [] : [strong(titleOf(person.office, t))]),
      ...(place === null ? [] : [quiet(place)]),
      ...(last === null ? [] : [quiet(last)]),
      ...(person.office === null ? [quiet(t('cards:sharedCard.record'))] : []),
    ],
    tileLine,
    squareLine: person.standing === 'term_ended' ? shortStanding(person, t) : tileLine,
    illustrationId: drawingOf(person.office),
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
}

/**
 * The building of the body that voted: the drawing of the office of a person who has or had a seat,
 * and an assembly's for a candidate, whose office is one they are not in.
 */
function bodySign(person: SharePerson): SharedSign {
  const seat = person.standing === 'candidate' ? null : person.office;
  return { kind: 'office', illustrationId: drawingOf(seat) ?? FALLBACK_ILLUSTRATION };
}

function voteModel(
  shared: Extract<SharedThing, { type: 'vote' }>,
  statement: ShareStatement,
  t: TFunction,
  ctx: CardContext,
  options: SharedCardOptions,
): SharedStatementModel | null {
  if (shared.details === null) return null;
  const { person, vote } = shared.details;
  const face = faceOf(person, options);
  const onMotion = statement.template === 'share.vote_motion';
  const identifier = foldForCanvas(vote.measure.identifier ?? '', 'medium');
  const measure = foldForCanvas(vote.measure.title ?? '', 'regular');
  const motion = foldForCanvas(vote.motion, 'medium');
  // A name stands large only where a yes was a plain yes on the measure itself.
  const named = onMotion || vote.yesMeant !== null ? null : shortMeasureName(vote.measure);
  const meant =
    vote.yesMeant === 'stopped_measure'
      ? t('cards:sharedCard.yesStopped')
      : vote.yesMeant === 'procedure' || onMotion
        ? t('cards:sharedCard.motionNote')
        : null;
  const body = vote.body === null ? '' : foldForCanvas(vote.body, 'medium');
  const day = t('cards:sharedCard.day', { date: formatDate(vote.date, ctx.locale, 'medium') });
  const outcome = vote.result === null ? '' : foldForCanvas(vote.result, 'regular');
  const when = joined(t, day, outcome) ?? day;
  const lines: SharedLine[] =
    named !== null
      ? [...strongOf(joined(t, identifier, body)), quiet(when)]
      : [
          ...strongOf(onMotion ? motion : measure),
          ...(meant === null ? [] : [strong(meant)]),
          ...(onMotion ? quietOf(measureLine(identifier, measure, t)) : []),
          ...quietOf(body).map((line) => ({ ...line, spare: true as const })),
          quiet(when),
        ];
  return {
    kind: 'statement',
    note: noteOf(shared, t),
    person: whoOf(person, face, t, ctx),
    title: shareTitle(statement, t, ctx.locale, named),
    figure: false,
    matter: {
      sign:
        vote.issueId !== null && isIssueId(vote.issueId)
          ? { kind: 'issue', id: vote.issueId }
          : bodySign(person),
      share: null,
      lines: ledByStrong(lines),
    },
    tile: { standing: shortStanding(person, t), line: day, squareLine: null },
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
}

/** The lines of a plate, the first of them always in the strong tone. */
function ledByStrong([first, ...rest]: readonly SharedLine[]): SharedLine[] {
  return first === undefined ? [] : [{ ...first, tone: 'strong' }, ...rest];
}

/** The measure a motion was about, with its number and its name as far as they are known. */
function measureLine(identifier: string, title: string, t: TFunction): string {
  return identifier === '' || title === ''
    ? identifier + title
    : t('cards:sharedCard.measureOf', { identifier, title });
}

type ShareMoney = NonNullable<Extract<SharedThing, { type: 'money' }>['details']>['money'];

/** The office a sum was raised for; null where the person's own line says that office already. */
function otherOffice(
  person: SharePerson,
  money: ShareMoney,
  t: TFunction,
): { office: string; place: string | null } | null {
  const { campaign } = money;
  if (campaign === null) return null;
  const office = foldForCanvas(campaign.office, 'medium');
  if (office === '') return null;
  if (person.office !== null && office === titleOf(person.office, t)) return null;
  return {
    office,
    place: campaign.place === null ? null : placeOf(campaign.place, campaign.state, t),
  };
}

function campaignText(person: SharePerson, money: ShareMoney, t: TFunction): string | null {
  const other = otherOffice(person, money, t);
  if (other === null) return null;
  const { office, place } = other;
  return place === null
    ? t('cards:sharedCard.campaign', { office })
    : t('cards:sharedCard.campaignPlace', { office, place });
}

/** The parts of a whole a share is counted in. */
const BASIS_POINTS = 10_000;

function moneyModel(
  shared: Extract<SharedThing, { type: 'money' }>,
  statement: ShareStatement,
  t: TFunction,
  ctx: CardContext,
  options: SharedCardOptions,
): SharedStatementModel | null {
  if (shared.details === null) return null;
  const { person, money } = shared.details;
  const face = faceOf(person, options);
  const other = otherOffice(person, money, t);
  const campaign = campaignText(person, money, t);
  const through = { date: formatDate(money.through, ctx.locale, 'medium') };
  // Money for another office says so first, and the share of small gifts gives way to it.
  const small = campaign === null ? money.smallDonorShareBp : null;
  return {
    kind: 'statement',
    note: noteOf(shared, t),
    person: whoOf(person, face, t, ctx),
    title: shareTitle(statement, t, ctx.locale),
    figure: true,
    matter: {
      sign: { kind: 'office', illustrationId: drawingOf(person.office) ?? FALLBACK_ILLUSTRATION },
      share: small === null ? null : small / BASIS_POINTS,
      lines: ledByStrong([
        ...strongOf(campaign),
        ...(small === null
          ? []
          : [
              strong(
                t('cards:sharedCard.smallDonors', {
                  share: formatShare(small, ctx.locale, t, 'start'),
                }),
              ),
              quiet(t('cards:sharedCard.smallDonorsOf')),
            ]),
        quiet(moneyPeriodText(money, t, ctx.locale)),
      ]),
    },
    tile: {
      standing:
        other === null
          ? shortStanding(person, t)
          : t('cards:sharedCard.campaign', { office: other.office }),
      line: t('cards:sharedCard.tileThrough', through),
      squareLine: t('cards:sharedCard.tileBy', through),
    },
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
}

// ------------------------------------------------------------------------------------- the card

/** What is being checked: the fact, so that no card reads as if the person were. */
function checkingText(type: SharedThing['type'], t: TFunction): string {
  switch (type) {
    case 'vote':
      return t('cards:sharedCard.checkingVote');
    case 'money':
      return t('cards:sharedCard.checkingMoney');
    case 'result':
      return t('cards:sharedCard.checkingResult');
    case 'office':
      return t('cards:sharedCard.checkingOffice');
    case 'person':
      return t('cards:sharedCard.checkingPerson');
    default:
      return assertNever(type);
  }
}

function quietModel(shared: SharedThing, t: TFunction): SharedQuietModel {
  const checking = shared.state === 'under_review';
  const { subject } = shared;
  return {
    kind: 'quiet',
    kicker: checking ? t('cards:sharedKicker.checking') : '',
    note: null,
    sources: [],
    title: checking ? checkingText(shared.type, t) : t('cards:sharedCard.gone'),
    more: checking ? t('cards:sharedCard.checkingMore') : t('cards:sharedCard.goneMore'),
    subject:
      subject === null
        ? null
        : {
            name: foldForCanvas(subject.name, 'medium'),
            place: subject.place === null ? null : foldForCanvas(subject.place, 'regular'),
          },
  };
}

/** The model of a shared thing's card. Pure: a day count comes from `ctx.now`. */
export function buildSharedCard(
  shared: SharedThing,
  t: TFunction,
  ctx: CardContext,
  options: SharedCardOptions,
): SharedCardModel {
  const { statement } = shared;
  if (statement === null) return quietModel(shared, t);
  const model = ((): SharedCardModel | null => {
    switch (shared.type) {
      case 'office':
        return shared.details === null
          ? null
          : officeModel(shared, statement, shared.details.office, t, ctx);
      case 'result':
        return isResult(statement) ? resultModel(shared, statement, t, ctx) : null;
      case 'person':
        return personModel(shared, t, ctx, options);
      case 'vote':
        return voteModel(shared, statement, t, ctx, options);
      case 'money':
        return moneyModel(shared, statement, t, ctx, options);
      default:
        return assertNever(shared);
    }
  })();
  return model ?? quietModel(shared, t);
}

/**
 * What a shared thing says, as a link's preview and a screen reader read it: the sentence of its
 * statement, and the office a sum was raised for where it is another than the person's. Null while
 * the thing is being checked or is gone.
 */
export function sharedSentence(shared: SharedThing, t: TFunction, locale: string): string | null {
  const { statement } = shared;
  if (statement === null) return null;
  const sentence = shareSentence(statement, t, locale);
  const other =
    shared.type === 'money' && shared.details !== null
      ? otherOffice(shared.details.person, shared.details.money, t)
      : null;
  if (other === null) return sentence;
  const { office, place } = other;
  const campaign =
    place === null
      ? t('cards:share.moneyCampaign', { office })
      : t('cards:share.moneyCampaignPlace', { office, place });
  return `${sentence} ${campaign}`;
}

const NO_PICTURES: SharedCardOptions = { photoHrefFor: () => null };

/**
 * The card as sentences for a screen reader: what it says, what the lines under it add, and where
 * the fact was read.
 */
export function sharedCardAlt(shared: SharedThing, t: TFunction, ctx: CardContext): string {
  const sentence = sharedSentence(shared, t, ctx.locale);
  if (sentence === null) {
    const { title, subject } = quietModel(shared, t);
    return subject === null ? title : `${title} ${subject.name}.`;
  }
  const more: string[] = [];
  const say = (text: string | null): void => {
    if (text !== null) more.push(`${text.replace(/[.\s]+$/u, '')}.`);
  };
  if ((shared.type === 'vote' || shared.type === 'money') && shared.details !== null) {
    const { person } = shared.details;
    if (person.standing !== 'holds') say(relationText(person, t, ctx));
  }
  if (shared.type === 'vote' && shared.details !== null) {
    const { vote } = shared.details;
    say(vote.measure.title);
    if (vote.yesMeant === 'stopped_measure') more.push(t('cards:sharedCard.yesStopped'));
    say(vote.body);
  }
  if (shared.state === 'changed') more.push(t('cards:sharedCard.changed'));
  // The caution of a filing deadline is in the sentence already.
  const { sources } = buildSharedCard(shared, t, ctx, NO_PICTURES);
  more.push(...sources.filter((source) => !sentence.includes(source)));
  return [sentence, ...more].join(' ');
}

// ------------------------------------------------------------------------------------- the row

/** A shared thing as a row: what it says, and who, where and when on the lines under it. */
export type SharedRowModel = {
  title: string;
  /** At most three, each cut on its own, so a long name never hides what makes the title true. */
  lines: readonly string[];
  /** A person is round and an office is a rounded square. */
  picture:
    | { kind: 'person'; name: string; avatar: Media | null }
    | { kind: 'office'; officeTypeId: string; level: OfficeSummary['level'] }
    | null;
};

/** Two parts on one line, or the one of them that is known; null with neither. */
function joined(t: TFunction, first: string | null, second: string | null): string | null {
  if (first === null || first === '') return second === '' ? null : second;
  return second === null || second === '' ? first : t('cards:sharedCard.pair', { first, second });
}

function known(...lines: (string | null)[]): string[] {
  return lines.filter((line): line is string => line !== null && line !== '');
}

/** The large words of a row: a card's, with the short name of a vote's measure where it has one. */
function rowTitle(shared: SharedThing, statement: ShareStatement, t: TFunction, locale: string) {
  const vote = shared.type === 'vote' ? shared.details?.vote : undefined;
  const name =
    vote === undefined || vote.yesMeant !== null || statement.template !== 'share.vote'
      ? null
      : shortMeasureName(vote.measure);
  return unended(shareTitle(statement, t, locale, name));
}

/** The words of a row without the period at their end: a screen reader is given one after each. */
function unended(text: string): string {
  return text.replace(/\.$/u, '');
}

/** The row a shared thing has in a message and wherever a whole card is too much. */
export function buildSharedRow(
  shared: SharedThing,
  t: TFunction,
  ctx: CardContext,
): SharedRowModel {
  const { statement, details } = shared;
  if (statement === null || details === null) {
    const { title, subject } = quietModel(shared, t);
    return { title: unended(title), lines: known(subject?.name ?? null), picture: null };
  }
  const title = rowTitle(shared, statement, t, ctx.locale);
  if ('person' in details) {
    const { person } = details;
    const relation =
      ('money' in details ? campaignText(person, details.money, t) : null) ??
      relationText(person, t, ctx);
    const day =
      'vote' in details
        ? t('cards:sharedCard.day', { date: formatDate(details.vote.date, ctx.locale, 'medium') })
        : null;
    const second =
      statement.template === 'share.money'
        ? moneyPeriodText(statement.values, t, ctx.locale)
        : statement.template === 'share.vote_motion'
          ? joined(t, statement.values.identifier, day)
          : day;
    return {
      title,
      lines:
        shared.type === 'person'
          ? known(relation, person.office?.place ?? null)
          : known(person.name, relation, second),
      picture: { kind: 'person', name: person.name, avatar: person.avatar },
    };
  }
  const { office } = details;
  const place = placeWithState(office.jurisdiction.name, office.jurisdiction.state, t);
  const picture = {
    kind: 'office',
    officeTypeId: office.officeTypeId,
    level: office.level,
  } as const;
  if (isResult(statement)) {
    const { electionDate, certified } = statement.values;
    const day = t('cards:sharedCard.day', { date: formatDate(electionDate, ctx.locale, 'medium') });
    return {
      title,
      lines: known(
        joined(t, office.title, place),
        certified ? day : joined(t, t('cards:sharedCard.resultUnofficial'), day),
      ),
      picture,
    };
  }
  return { title, lines: known(place, closingText(statement, t, ctx)), picture };
}

/** The day filing closes as one line, with its year in another one; null for any other statement. */
function closingText(statement: ShareStatement, t: TFunction, ctx: CardContext): string | null {
  if (statement.template !== 'share.office_filing') return null;
  const thisYear = isThisYear(statement.values.closesOn, ctx);
  return closesOnText(statement.values, t, ctx.locale, thisYear ? 'short' : 'medium');
}

/** "Filing closes" with its day, and with "about" for an estimate. */
function closesOnText(
  filing: Parameters<typeof isAboutDeadline>[0],
  t: TFunction,
  locale: string,
  form: 'short' | 'medium',
): string {
  const date = formatDate(filing.closesOn, locale, form);
  return isAboutDeadline(filing)
    ? t('cards:sharedCard.filingAbout', { date })
    : t('cards:deadline.closesOn', { date });
}
