import {
  assertNever,
  filledAt,
  formatDate,
  isIssueId,
  partyLabel,
  sentOrNull,
  termRunOut,
} from '@citizenrun/shared';
import type { OfficeSummary, PartyLabel, TFunction } from '@citizenrun/shared';
import { hasOfficeType } from '../art/illustration.ts';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { HOLDER_COLUMN } from '../regions/holder-column.ts';
import { canDraw, foldForCanvas } from '../text/fold.ts';
import { camelKey } from './keys.ts';
import { pictureVote } from './office-facts.ts';
import type { KickerModel, OfficeTopModel } from './region-models.ts';
import type { RunAgainstData } from './run-against.ts';

// The words of an office canvas's top zone (CARD-region-office-top, CARD-text-fold): each string is
// translated, formatted and folded for the face it is set in.

/** The lead issue of an office: its headline issue, else its first issue; null for none, or for an issue this build does not know. */
export function leadIssueId(office: OfficeSummary): string | null {
  const id = office.headlineIssueId ?? office.issues[0]?.issueId ?? null;
  return id !== null && isIssueId(id) ? id : null;
}

/** The level of an office as a label: "County office". */
export function levelLabel(level: OfficeSummary['level'], t: TFunction): string {
  switch (level) {
    case 'local':
      return t('cards:kicker.levelLocal');
    case 'county':
      return t('cards:kicker.levelCounty');
    case 'state':
      return t('cards:kicker.levelState');
    case 'federal':
      return t('cards:kicker.levelFederal');
    case 'special':
      return t('cards:kicker.levelSpecial');
    default:
      return assertNever(level);
  }
}

/** The kicker of an office canvas: the lead issue's short name behind its tile, or the level label alone. */
export function kickerModel(office: OfficeSummary, t: TFunction): KickerModel {
  const issueId = leadIssueId(office);
  if (issueId === null) {
    return { issueId: null, label: levelLabel(office.level, t) };
  }
  return { issueId, label: t(`common:issueShort.${camelKey(issueId)}`) };
}

/**
 * The title a canvas draws: the office's own title when the face has every character of it, else
 * the office type's short name, else the level label for an office type this build does not know.
 * A title is never folded.
 */
export function officeTitleText(office: OfficeSummary, t: TFunction): string {
  if (canDraw(office.title, 'medium')) {
    return office.title;
  }
  if (hasOfficeType(office.officeTypeId)) {
    return t(`cards:officeType.${camelKey(office.officeTypeId)}`);
  }
  return levelLabel(office.level, t);
}

/** The place around `name`: the name alone for a state, else the name with the state's code; '' for no name. */
function placeOf(name: string, office: OfficeSummary, t: TFunction): string {
  if (name === '') {
    return '';
  }
  if (office.jurisdiction.kind === 'state') {
    return name;
  }
  return t('cards:place.inState', { place: name, state: office.jurisdiction.state });
}

/** The place line of a canvas, with the jurisdiction's name folded for the face; '' when nothing of it can be drawn. */
export function placeText(office: OfficeSummary, t: TFunction): string {
  return placeOf(foldForCanvas(office.jurisdiction.name, 'medium'), office, t);
}

/** The place as the alt text says it, with the jurisdiction's name as written. */
export function placeAltText(office: OfficeSummary, t: TFunction): string {
  return placeOf(office.jurisdiction.name.trim(), office, t);
}

/**
 * The election line: the vote the picture names, by its kind with its date. With no vote it says only that
 * filing has closed, where it has. Every other office with no vote gets '', and the canvas draws
 * no line. An office whose government ended has the day it ended in this line's place (D-1111), and a
 * party seat that no election fills says where it is filled.
 */
export function electionLineText(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const endedOn = sentOrNull(office.endedOn);
  if (endedOn !== null) {
    return t('cards:election.ended', { date: formatDate(endedOn, ctx.locale, 'medium') });
  }
  const vote = pictureVote(office, ctx);
  if (vote === null) {
    if (office.filingStatus === 'no_election' && office.retiredAt !== null) {
      // Of an office that is no longer listed no next election is looked for.
      return '';
    }
    const filled = filledAt(office);
    if (filled !== null) {
      return filled === 'caucus' ? t('cards:election.caucus') : t('cards:election.partyMeeting');
    }
    switch (office.filingStatus) {
      case 'closed':
        return t('cards:election.filingClosed');
      case 'no_election':
      case 'dates_not_known':
      case 'not_open_yet':
      case 'open':
      case 'opens_not_known':
        return '';
      default:
        return assertNever(office.filingStatus);
    }
  }
  const { election, expected } = vote;
  const date = formatDate(election.electionDate, ctx.locale, 'medium');
  if (expected) {
    return t('cards:thumb.votesExpected', { date });
  }
  switch (election.kind) {
    case 'general':
      return t('cards:election.general', { date });
    case 'primary':
      return t('cards:election.primary', { date });
    case 'primary_runoff':
      return t('cards:election.primaryRunoff', { date });
    case 'general_runoff':
      return t('cards:election.generalRunoff', { date });
    case 'special':
      return t('cards:election.special', { date });
    case 'retention':
      return t('cards:election.retention', { date });
    default:
      return assertNever(election.kind);
  }
}

/**
 * That a seat is open: only where it is vacant. What the lists and the terms make likely is not said
 * as a fact, and the holder stands there (D-1175).
 */
export function openSeatLines(t: TFunction): { line1: string; line2: string } {
  return { line1: t('cards:holder.openSeat'), line2: t('cards:holder.vacant') };
}

/** The second holder line as the top zone sets it: its face and size, and the holder column it is cut to. */
const HOLDER_LINE = { face: 'regular', size: CANVAS.type.holderSecond } as const;
const HOLDER_LINE_WIDTH = HOLDER_COLUMN;

/** True when the second holder line can be drawn whole: every character is in its face and it keeps to its column. */
function holderLineFits(line: string): boolean {
  return canDraw(line, HOLDER_LINE.face) && measureText(line, HOLDER_LINE) <= HOLDER_LINE_WIDTH;
}

/** The party label of the person a canvas features: the office's label of its holder, else the person's own. */
function featuredPartyLabel(
  data: Pick<RunAgainstData, 'office' | 'featuredPerson'>,
): PartyLabel | null {
  const { office, featuredPerson } = data;
  if (featuredPerson === null) {
    return null;
  }
  return office.featuredOfficeholder?.id === featuredPerson.id &&
    office.featuredHolderParty !== null
    ? office.featuredHolderParty
    : featuredPerson.partyLabel;
}

/**
 * The party a canvas may name beside its holder (D-944): one party a source gives, with every
 * line of a fusion holder in ballot order, or that the holder is independent. Null for a party
 * that is not known or that sources differ on: the page says so, a canvas never does.
 */
export function partyWords(label: PartyLabel, t: TFunction): string | null {
  if (label.conflict) {
    return null;
  }
  switch (label.kind) {
    case 'party': {
      const { key } = label;
      if (key === null) {
        return null;
      }
      const lines = [key, ...label.lines.map((line) => line.key).filter((line) => line !== key)];
      return lines.map((line) => partyLabel(line, t)).join(t('common:party.fusionJoin'));
    }
    case 'independent':
      return partyLabel('independent', t);
    case 'nonpartisan':
    case 'unknown':
      return null;
    default:
      return assertNever(label.kind);
  }
}

/** The second holder line, and the party word it carries; null where the line names no party. */
export type HolderLine = { text: string; party: string | null };

/**
 * Whether the last day of the featured holder's term has passed: that person is then said to have
 * taken office, or to be the last known holder, and never to hold it now.
 */
export function featuredTermIsOver(office: OfficeSummary, ctx: Pick<CardContext, 'now'>): boolean {
  const seat = {
    since: office.featuredHolderSince,
    termEnd: office.featuredHolderTermEnd,
    termEndedOn: sentOrNull(office.featuredHolderTermEndedOn),
    fieldMeta: { termEnd: office.fieldMeta.featuredHolderTermEnd },
  };
  return termRunOut(seat, office.jurisdiction.timezone, ctx.now) !== null;
}

function plainHolderText(year: string | null, over: boolean, t: TFunction): string {
  if (over) {
    return year === null ? t('cards:holder.lastKnown') : t('cards:holder.took', { year });
  }
  return year === null ? t('cards:holder.current') : t('cards:holder.since', { year });
}

function nonpartisanHolderText(year: string | null, over: boolean, t: TFunction): string {
  if (over) {
    return year === null
      ? t('cards:holder.nonpartisanLastKnown')
      : t('cards:holder.nonpartisanTook', { year });
  }
  return year === null
    ? t('cards:holder.nonpartisanCurrent')
    : t('cards:holder.nonpartisanSince', { year });
}

function partyHolderText(party: string, year: string | null, over: boolean, t: TFunction): string {
  if (over) {
    return year === null
      ? t('cards:holder.partyLastKnown', { party })
      : t('cards:holder.partyTook', { party, year });
  }
  return year === null
    ? t('cards:holder.partyCurrent', { party })
    : t('cards:holder.partySince', { party, year });
}

/**
 * The line under the holder's name (CARD-run-against): how long the holder has held the office,
 * after the party where it has room. A seat on a nonpartisan ballot says so, whatever the holder's
 * party. A line with a party that cannot be drawn whole gives way to the line without it: the year
 * is never dropped. Of a term whose last day has passed it says the year the holder took office. A
 * holder whose term ended by law with no successor on file has the words for that and no party or year
 * (D-1111). Null with no person featured.
 */
export function holderLine(
  data: Pick<RunAgainstData, 'office' | 'featuredPerson'>,
  t: TFunction,
  ctx: Pick<CardContext, 'now'>,
): HolderLine | null {
  const label = featuredPartyLabel(data);
  if (label === null) {
    return null;
  }
  const { office } = data;
  if (sentOrNull(office.featuredHolderTermEndedOn) !== null) {
    return { text: t('cards:holder.ended'), party: null };
  }
  const year = office.featuredHolderSince === null ? null : office.featuredHolderSince.slice(0, 4);
  const over = featuredTermIsOver(office, ctx);
  const plain: HolderLine = { text: plainHolderText(year, over, t), party: null };
  if (office.partisan === false || label.kind === 'nonpartisan') {
    const text = nonpartisanHolderText(year, over, t);
    return holderLineFits(text) ? { text, party: t('common:party.nonpartisan') } : plain;
  }
  const party = partyWords(label, t);
  if (party === null) {
    return plain;
  }
  const text = partyHolderText(party, year, over, t);
  return holderLineFits(text) ? { text, party } : plain;
}

/**
 * The holder block: an open seat, else the holder's folded name over the holder line; null when there
 * is no holder, or nothing of the name can be drawn. The same two lines for every person: never
 * initials, never a disc.
 */
export function holderModel(
  data: Pick<RunAgainstData, 'office' | 'featuredPerson'>,
  t: TFunction,
  ctx: Pick<CardContext, 'now'>,
): OfficeTopModel['holder'] {
  const { office, featuredPerson } = data;
  if (office.openSeat === 'vacant') {
    return openSeatLines(t);
  }
  if (featuredPerson === null) {
    return null;
  }
  const name = foldForCanvas(featuredPerson.name, 'medium');
  if (name === '') {
    return null;
  }
  return {
    line1: name,
    line2: holderLine(data, t, ctx)?.text ?? null,
  };
}
