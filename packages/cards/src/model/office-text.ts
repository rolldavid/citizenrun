import { assertNever, formatDate, isIssueId, partyLabel } from '@citizenrun/shared';
import type { OfficeSummary, PartyLabel, TFunction } from '@citizenrun/shared';
import { hasOfficeType } from '../art/office-art.tsx';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { capitals } from '../regions/kicker.tsx';
import { STICKER_MAX_WIDTH } from '../regions/office-top.tsx';
import { canDraw, foldForCanvas } from '../text/fold.ts';
import { camelKey } from './keys.ts';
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

/** True when the Run-for kicker applies (PC12D-25): no featured person and no open-seat status. */
export function runForApplies(data: RunAgainstData): boolean {
  return data.featuredPerson === null && data.office.openSeat === null;
}

/**
 * The office named in the Run-for kicker: the title when its capitals can be drawn in the label
 * face; else the office type's short name; else the level label. Never folded (D-271).
 */
export function kickerOfficeText(office: OfficeSummary, t: TFunction): string {
  if (canDraw(capitals(office.title), 'label')) {
    return office.title;
  }
  if (hasOfficeType(office.officeTypeId)) {
    return t(`cards:officeType.${camelKey(office.officeTypeId)}`);
  }
  return levelLabel(office.level, t);
}

/**
 * The Run-for kicker, or null when it does not apply. The lead issue's tile still leads it; the
 * label is in sentence case, and the office in it is data, which the region may cut.
 */
export function runForKicker(data: RunAgainstData, t: TFunction): KickerModel | null {
  if (!runForApplies(data)) {
    return null;
  }
  return {
    issueId: kickerModel(data.office, t).issueId,
    label: t('cards:kicker.runFor', { office: kickerOfficeText(data.office, t) }),
  };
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
 * The election line: the next election by its kind with its date. With no election it says why
 * only where the office does: none is scheduled, or filing has closed. Every other office with no
 * election gets '', and the canvas draws no line: a reason with no source is never stated.
 */
export function electionLineText(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const election = office.nextElection;
  if (election === null) {
    switch (office.filingStatus) {
      case 'no_election':
        return t('cards:election.none');
      case 'closed':
        return t('cards:election.filingClosed');
      case 'dates_not_known':
      case 'not_open_yet':
      case 'open':
      case 'opens_not_known':
        return '';
      default:
        return assertNever(office.filingStatus);
    }
  }
  const date = formatDate(election.electionDate, ctx.locale, 'medium');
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

function openSeatLine(openSeat: NonNullable<OfficeSummary['openSeat']>, t: TFunction): string {
  switch (openSeat) {
    case 'not_running':
      return t('cards:holder.notRunning');
    case 'term_limited':
      return t('cards:holder.termLimited');
    case 'vacant':
      return t('cards:holder.vacant');
    default:
      return assertNever(openSeat);
  }
}

/** The second holder line as the top zone sets it: its face and size, and the holder column it is cut to. */
const HOLDER_LINE = { face: 'regular', size: CANVAS.type.holderSecond } as const;
const HOLDER_LINE_WIDTH = STICKER_MAX_WIDTH;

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
function partyWords(label: PartyLabel, t: TFunction): string | null {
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
 * The line under the holder's name (CARD-run-against): how long the holder has held the office,
 * after the party where it has room. A seat on a nonpartisan ballot says so, whatever the holder's
 * party. A line with a party that cannot be drawn whole gives way to the line without it: the year
 * is never dropped. Null with no person featured.
 */
export function holderLine(
  data: Pick<RunAgainstData, 'office' | 'featuredPerson'>,
  t: TFunction,
): HolderLine | null {
  const label = featuredPartyLabel(data);
  if (label === null) {
    return null;
  }
  const { office } = data;
  const year = office.featuredHolderSince === null ? null : office.featuredHolderSince.slice(0, 4);
  const plain: HolderLine = {
    text: year === null ? t('cards:holder.current') : t('cards:holder.since', { year }),
    party: null,
  };
  let named: HolderLine;
  if (office.partisan === false || label.kind === 'nonpartisan') {
    named = {
      text:
        year === null
          ? t('cards:holder.nonpartisanCurrent')
          : t('cards:holder.nonpartisanSince', { year }),
      party: t('common:party.nonpartisan'),
    };
  } else {
    const party = partyWords(label, t);
    if (party === null) {
      return plain;
    }
    named = {
      text:
        year === null
          ? t('cards:holder.partyCurrent', { party })
          : t('cards:holder.partySince', { party, year }),
      party,
    };
  }
  return holderLineFits(named.text) ? named : plain;
}

/**
 * The holder block: an open seat and why it is open, else the holder's folded name over the holder
 * line; null when there is no holder, or nothing of the name can be drawn. The same two lines for
 * every person: never initials, never a disc.
 */
export function holderModel(
  data: Pick<RunAgainstData, 'office' | 'featuredPerson'>,
  t: TFunction,
): OfficeTopModel['holder'] {
  const { office, featuredPerson } = data;
  if (office.openSeat !== null) {
    return { line1: t('cards:holder.openSeat'), line2: openSeatLine(office.openSeat, t) };
  }
  if (featuredPerson === null) {
    return null;
  }
  const name = foldForCanvas(featuredPerson.name, 'medium');
  if (name === '') {
    return null;
  }
  return { line1: name, line2: holderLine(data, t)?.text ?? null };
}
