import { assertNever } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { validOutline } from '../art/district-shape.tsx';
import { illustrationFor } from '../art/illustration.ts';
import type { CardContext } from '../feed.ts';
import { foldForCanvas } from '../text/fold.ts';
import { publisherOf } from '../text/source-line.ts';
import { moneyText } from './figures.ts';
import { factMoneyText, officePay } from './office-facts.ts';
import { kickerModel, officeTitleText } from './office-text.ts';
import type { FactModel, KickerModel, SourceLines } from './region-models.ts';

// CARD-template-poster: what the two posters share, so CARD-sleeper-win and CARD-results differ
// only in their statement, second sentence, place line, facts and sources.

/** The model of a poster: a fact stated as a headline over the office's district. */
export type PosterModel = {
  kicker: KickerModel;
  /** A catalog sentence, drawn in ExtraBold. */
  statement: string;
  /** One plain sentence, or none. */
  second: string | null;
  office: string;
  placeLine: string;
  districtName: string;
  /** The office's outline when its path passes the outline rule; else null. */
  outline: { svg: string; bbox: [number, number, number, number] } | null;
  /** Drawn in the district's place when there is no outline. */
  illustrationId: string;
  facts: [FactModel, FactModel];
  sources: SourceLines;
};

/** The parts of a poster that come from the office alone. */
export type PosterFrame = Pick<
  PosterModel,
  'kicker' | 'office' | 'districtName' | 'outline' | 'illustrationId'
>;

/** The kicker, the office title, the district's name folded for the label face, the outline and the drawing. */
export function posterFrame(office: OfficeSummary, t: TFunction): PosterFrame {
  return {
    kicker: kickerModel(office, t),
    office: officeTitleText(office, t),
    districtName: foldForCanvas(office.district.name, 'label'),
    outline: office.outline !== null && validOutline(office.outline.svg) ? office.outline : null,
    illustrationId: illustrationFor(office.officeTypeId),
  };
}

/**
 * Pay as a poster's fact: the amount over the period it is paid for, "$0" over "Pay" for an unpaid
 * office, or the unknown phrase over "Pay". An amount of $10,000 or more is compact.
 */
export function posterPayFact(office: OfficeSummary, t: TFunction, ctx: CardContext): FactModel {
  const pay = officePay(office);
  if (pay === null) {
    return {
      kind: 'phrase',
      phrase: t('common:notKnownYet'),
      label: t('cards:fact.pay'),
      dateLine: null,
    };
  }
  return {
    kind: 'figure',
    value: pay.period === 'none' ? moneyText(0, ctx) : factMoneyText(pay.cents, t, ctx),
    aboutWord: pay.about ? t('common:about') : null,
    label: payLabel(pay.period, t),
    flag: false,
    dateLine: null,
  };
}

function payLabel(period: 'year' | 'month' | 'meeting' | 'day' | 'none', t: TFunction): string {
  switch (period) {
    case 'year':
      return t('cards:fact.payYear');
    case 'month':
      return t('cards:fact.payMonth');
    case 'meeting':
      return t('cards:fact.payMeeting');
    case 'day':
      return t('cards:fact.payDay');
    case 'none':
      return t('cards:fact.pay');
    default:
      return assertNever(period);
  }
}

/** The most characters of a source line. */
const SOURCE_LINE_MAX = 39;

/** What a shortened publisher ends with. */
const CUT = '…';

/**
 * A source line that names the publisher of `sourceUrl`, shortened so the rest of the line is never
 * cut; null when the link gives no publisher. `line` writes the line around a publisher. Where
 * `line` would have to cut the publisher's name, `compact` (the same facts in fewer words) is used
 * instead, so the publisher stays recognizable.
 */
export function publisherSourceLine(
  sourceUrl: string | null,
  line: (publisher: string) => string,
  compact?: (publisher: string) => string,
): string | null {
  const room = SOURCE_LINE_MAX - Array.from(line('')).length;
  const publisher = publisherOf(sourceUrl, room);
  if (publisher === null) return null;
  if (compact === undefined || !publisher.endsWith(CUT)) return line(publisher);
  const shorter = publisherOf(sourceUrl, SOURCE_LINE_MAX - Array.from(compact('')).length);
  return shorter === null ? line(publisher) : compact(shorter);
}
