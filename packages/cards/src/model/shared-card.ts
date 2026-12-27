import {
  assertNever,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatShare,
} from '@citizenrun/shared';
import type {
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
import { hasOfficeType, illustrationFor } from '../art/illustration.ts';
import type { LocatedPlace } from '../art/locate-place.ts';
import type { CardContext } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { canDraw, foldForCanvas } from '../text/fold.ts';
import { checkedDate, officeSourceLines } from '../text/source-line.ts';
import { filingCount, FLAG_DAYS, isFarDeadline, officePay } from './office-facts.ts';
import type { OfficePay } from './office-facts.ts';
import { officePlace } from './office-place.ts';
import { levelLabel, partyWords } from './office-text.ts';
import { publisherSourceLine } from './poster-parts.ts';
import {
  officeTypeWords,
  placeWithState,
  raisedForText,
  shareSentence,
  shareTitle,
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
export type SharedLine = { text: string; tone: 'strong' | 'quiet' };

type Common = {
  /** The kind of fact, set in capitals. */
  kicker: string;
  /** Said when the fact was corrected after the share; null otherwise. */
  note: string | null;
  /** The source, then the picture's credit. */
  sources: readonly string[];
};

export type SharedPosterModel = Common & {
  kind: 'poster';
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

export type SharedStatementModel = Common & {
  kind: 'statement';
  title: string;
  /** True for a sum of money: the title is a figure, and the first line belongs to it. */
  figure: boolean;
  lines: readonly SharedLine[];
  person: SharedFace & { office: string | null; place: string | null };
  /** The drawing of the person's office; null where no office is known. */
  illustrationId: string | null;
};

export type SharedPersonModel = Common & {
  kind: 'person';
  face: SharedFace;
  lines: readonly SharedLine[];
  illustrationId: string | null;
};

export type SharedQuietModel = Common & {
  kind: 'quiet';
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

/** The day filing closes, with its hour where a source gives one, and "about" for an estimate. */
function closingDay(
  office: OfficeSummary,
  closesOn: string,
  low: boolean,
  t: TFunction,
  ctx: CardContext,
): string {
  const thisYear = Number(closesOn.slice(0, 4)) === ctx.now.getUTCFullYear();
  const date = formatDate(closesOn, ctx.locale, thisYear ? 'weekdayShort' : 'weekdayMedium');
  if (low) return t('cards:sharedCard.dateAbout', { date });
  const deadline = office.filingDeadline;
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
    const low = shared.source?.confidence === 'low';
    const count = filingCount(office, ctx);
    const day = closingDay(office, closesOn, low, t, ctx);
    const filing = officeSourceLines(office, t, ctx).filter((line) => line.field === 'filing');
    const sources = [
      ...(filing.length > 0 ? filing.map((line) => line.line) : sourceLine(shared.source, t, ctx)),
      t('common:confirmBeforeFiling'),
    ];
    // A count that far off, or one of an estimated day, says less than the day does.
    const counted =
      count.kind === 'countable' && count.date === closesOn && !low && !isFarDeadline(count.days);
    const closed = count.kind === 'closed';
    const lead = closed
      ? t('cards:deadline.closed')
      : counted
        ? count.days === 0
          ? t('cards:deadline.closesToday')
          : t('cards:deadline.closesIn', { count: count.days })
        : t('cards:fact.filingCloses');
    const soon = counted && count.days <= FLAG_DAYS;
    return {
      ...base,
      third: payLine(office, t, ctx),
      // In its last days the count takes the first line of the card, on coral.
      kicker: soon ? lead : base.kicker,
      lines: soon ? [strong(day)] : [strong(lead), strong(day)],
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

/** The person under a vote or a sum: the name, the office and its place. The party is left out. */
function byline(
  person: SharePerson,
  face: SharedFace,
  t: TFunction,
): SharedStatementModel['person'] {
  const { office } = person;
  return {
    ...face,
    office: office === null ? null : titleOf(office, t),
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
    illustrationId: drawingOf(person.office),
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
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
  const measure = foldForCanvas(vote.measure.title ?? '', 'regular');
  const motion = foldForCanvas(vote.motion, 'medium');
  const about = onMotion
    ? t('cards:sharedCard.measureOf', { identifier: vote.measure.identifier ?? '', title: measure })
    : measure;
  const meant =
    vote.yesMeant === 'stopped_measure'
      ? t('cards:sharedCard.yesStopped')
      : vote.yesMeant === 'procedure' || onMotion
        ? t('cards:sharedCard.motionNote')
        : null;
  const day = t('cards:sharedCard.day', { date: formatDate(vote.date, ctx.locale, 'medium') });
  const outcome = vote.result === null ? '' : foldForCanvas(vote.result, 'regular');
  return {
    kind: 'statement',
    kicker: t('cards:sharedKicker.vote'),
    note: noteOf(shared, t),
    title: shareTitle(statement, t, ctx.locale),
    figure: false,
    lines: [
      ...(onMotion && motion !== '' ? [strong(motion)] : []),
      ...(about === '' ? [] : [onMotion ? quiet(about) : strong(about)]),
      ...(meant === null ? [] : [strong(meant)]),
      quiet(joined(t, day, outcome) ?? day),
    ],
    person: byline(person, face, t),
    illustrationId: drawingOf(person.office),
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
}

function moneyModel(
  shared: Extract<SharedThing, { type: 'money' }>,
  t: TFunction,
  ctx: CardContext,
  options: SharedCardOptions,
): SharedStatementModel | null {
  if (shared.details === null) return null;
  const { person, money } = shared.details;
  const face = faceOf(person, options);
  // A large zero would read as mockery: the card says in words that nothing was reported.
  const none = money.raisedCents === 0;
  return {
    kind: 'statement',
    kicker: t('cards:sharedKicker.money'),
    note: noteOf(shared, t),
    title: none ? t('cards:sharedCard.noMoney') : formatMoney(money.raisedCents, ctx.locale),
    figure: !none,
    lines: [
      ...(none ? [] : [strong(raisedForText(money, t))]),
      quiet(
        t('cards:sharedCard.through', { date: formatDate(money.through, ctx.locale, 'medium') }),
      ),
      ...(money.smallDonorShareBp === null
        ? []
        : [
            quiet(
              t('cards:sharedCard.smallDonors', {
                share: formatShare(money.smallDonorShareBp, ctx.locale, t, 'start'),
              }),
            ),
          ]),
    ],
    person: byline(person, face, t),
    illustrationId: drawingOf(person.office),
    sources: [...sourceLine(shared.source, t, ctx), ...creditLine(person, face, t)],
  };
}

// ------------------------------------------------------------------------------------- the card

function quietModel(shared: SharedThing, t: TFunction): SharedQuietModel {
  const checking = shared.state === 'under_review';
  const { subject } = shared;
  return {
    kind: 'quiet',
    kicker: checking ? t('cards:sharedKicker.checking') : '',
    note: null,
    sources: [],
    title: checking ? t('cards:sharedCard.checking') : t('cards:sharedCard.gone'),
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
        return moneyModel(shared, t, ctx, options);
      default:
        return assertNever(shared);
    }
  })();
  return model ?? quietModel(shared, t);
}

/** The card as sentences for a screen reader: what it says, then what the lines under it add. */
export function sharedCardAlt(shared: SharedThing, t: TFunction, ctx: CardContext): string {
  const { statement } = shared;
  if (statement === null) {
    const { title, subject } = quietModel(shared, t);
    return subject === null ? title : `${subject.name}. ${title}`;
  }
  const more: string[] = [];
  if (shared.type === 'vote' && shared.details !== null) {
    const { vote } = shared.details;
    if (vote.measure.title !== null) more.push(`${vote.measure.title.replace(/[.\s]+$/u, '')}.`);
    if (vote.yesMeant === 'stopped_measure') more.push(t('cards:sharedCard.yesStopped'));
  }
  if (shared.state === 'changed') more.push(t('cards:sharedCard.changed'));
  return [shareSentence(statement, t, ctx.locale), ...more].join(' ');
}

// ------------------------------------------------------------------------------------- the row

/** A shared thing as a row: what it says, and who or where on the line under it. */
export type SharedRowModel = {
  title: string;
  line: string | null;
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

/** The row a shared thing has in a message and wherever a whole card is too much. */
export function buildSharedRow(
  shared: SharedThing,
  t: TFunction,
  ctx: CardContext,
): SharedRowModel {
  const { statement, details } = shared;
  if (statement === null || details === null) {
    const { title, subject } = quietModel(shared, t);
    return { title: subject?.name ?? title, line: subject === null ? null : title, picture: null };
  }
  const title = shareTitle(statement, t, ctx.locale).replace(/\.$/u, '');
  if ('person' in details) {
    const { person } = details;
    const office = person.office?.title ?? null;
    return {
      title,
      line:
        shared.type === 'person'
          ? joined(t, office, person.office?.place ?? null)
          : statement.template === 'share.vote_motion'
            ? joined(t, person.name, statement.values.identifier)
            : joined(t, person.name, office),
      picture: { kind: 'person', name: person.name, avatar: person.avatar },
    };
  }
  const { office } = details;
  const place = placeWithState(office.jurisdiction.name, office.jurisdiction.state, t);
  const day =
    statement.template === 'share.office_filing'
      ? t('cards:deadline.closesOn', {
          date: formatDate(statement.values.closesOn, ctx.locale, 'short'),
        })
      : null;
  return {
    title,
    line: shared.type === 'result' ? joined(t, office.title, place) : joined(t, place, day),
    picture: { kind: 'office', officeTypeId: office.officeTypeId, level: office.level },
  };
}
