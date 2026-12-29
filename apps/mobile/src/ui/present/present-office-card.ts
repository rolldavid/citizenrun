import {
  assertNever,
  filledAt,
  filingWindowState,
  formatDate,
  formatLocalTime,
  formatMoney,
  isAbout,
  issuesOnFile,
  payMinimum,
  payMinimumSentence,
  sentOrNull,
} from '@citizenrun/shared';
import type { FieldMeta, OfficeSummary, TFunction } from '@citizenrun/shared';
import { illustrationFor, issueMatchLine } from '@citizenrun/cards';
import type { CardContext } from '@citizenrun/cards';
import type { ReactElement } from 'react';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { closingLineText } from '@/ui/components/deadline-line';
import type { ClosingInput } from '@/ui/components/deadline-line';
import type { OfficeCardProps } from '@/ui/components/office-card';

import { issueShortName } from './issue-short-name';
import { officePayMaximum } from './office-row-parts';
import { officeWinLine, WIN_LINE_BUDGET } from './office-win-line';
import { deadlineDate } from './present-deadline-block';
import { presentOfficeToggles, presentRunSlot } from './present-run-slot';

/** What a card's caller knows that the office entry does not hold. */
export type OfficeCardContext = {
  /** Why the card is shown: a feed item's reason, or the line an office list words for itself. */
  reason: string;
  viewerIssueIds: readonly string[];
  onOpenSources: () => void;
  onOpenEffort: () => void;
  /**
   * What the canvas over the rows says of the closing: its date, or its date and its hour. The card
   * does not say it a second time.
   */
  canvasCloses?: 'date' | 'dateAndTime' | null;
  testID: string;
};

type Confidence = FieldMeta['confidence'];
type MeterInput = NonNullable<OfficeCardProps['ease']>;

/** The ease score from which an office is easier than most, and from which it is average (PC6B-04). */
const EASE_HIGH_FROM = 67;
const EASE_MEDIUM_FROM = 34;
/** Impact is high above this score, and medium from the lower one up to it. */
const IMPACT_HIGH_ABOVE = 50;
const IMPACT_MEDIUM_FROM = 25;

const CONFIDENCE_ORDER: Readonly<Record<Confidence, number>> = { low: 0, medium: 1, high: 2 };

function easePhrase(office: OfficeSummary, t: TFunction): string | null {
  const { ease, easeConfidence } = office;
  if (ease === null) {
    return null;
  }
  const about = isAbout(
    ease,
    easeConfidence === null ? null : { confidence: easeConfidence },
    null,
  );
  if (ease >= EASE_HIGH_FROM) {
    return about ? t('office:meter.ease.high_about') : t('office:meter.ease.high');
  }
  if (ease >= EASE_MEDIUM_FROM) {
    return about ? t('office:meter.ease.medium_about') : t('office:meter.ease.medium');
  }
  return about ? t('office:meter.ease.low_about') : t('office:meter.ease.low');
}

/** The Impact of an office; null, not known, while no issue on file says what it decides. */
function impactOf(office: OfficeSummary): number | null {
  return issuesOnFile(office) ? office.impact : null;
}

function impactPhrase(office: OfficeSummary, t: TFunction): string | null {
  const impact = impactOf(office);
  if (impact === null) {
    return null;
  }
  // In single-issue mode the score is about the issue the viewer chose.
  const issueId =
    office.impactMode === 'single_issue' ? office.impactIssueId : office.headlineIssueId;
  if (issueId === null) {
    return t('office:meter.impact.none');
  }
  const issue = issueShortName(issueId, t);
  if (issue === null) {
    // An issue this build has no words for: the meter says so.
    return null;
  }
  if (impact > IMPACT_HIGH_ABOVE) {
    return t('office:meter.impact.high', { issue });
  }
  return impact >= IMPACT_MEDIUM_FROM
    ? t('office:meter.impact.medium', { issue })
    : t('office:meter.impact.low', { issue });
}

/** The office's headline deadline at `ctx.now`, as the closing line takes it. */
function closingInput(office: OfficeSummary, t: TFunction, ctx: CardContext): ClosingInput {
  const deadline = office.filingDeadline;
  const zone = deadline?.timezone ?? office.jurisdiction.timezone;
  let state: ClosingInput['state'];
  if (office.filingStatus === 'no_election') {
    state = 'none';
  } else if (deadline === null) {
    // No date to name, whatever the status says.
    state = 'unknown';
  } else if (office.filingStatus === 'closed') {
    state = 'closed';
  } else {
    state = filingWindowState(
      { opensOn: null, closesOn: deadline.date, closesTime: deadline.time, zone },
      ctx.now,
    ).state;
  }
  return {
    state,
    date: deadline === null ? null : deadlineDate(deadline.date, zone, ctx),
    // A closing hour only where a source states one, in its own zone.
    time:
      deadline === null || deadline.time === null ? null : formatLocalTime(deadline.time, zone, t),
  };
}

/**
 * The closing line and the cost line. Under a canvas that states the closing date no line repeats
 * it: what is left, the hour where the canvas has none, and the caution, ends the cost line.
 */
function closingAndCost(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
  canvasCloses: OfficeCardContext['canvasCloses'],
): Pick<OfficeCardProps, 'closingLine' | 'costLine'> {
  const closing = closingInput(office, t, ctx);
  const cost = costLine(office, t, ctx);
  // Of a government that has ended no next election is awaited (D-1111).
  const endedOn = sentOrNull(office.endedOn);
  if (endedOn !== null) {
    const date = formatDate(endedOn, ctx.locale, 'long');
    return { closingLine: t('office:notice.ended', { date }), costLine: cost };
  }
  // Nor of an office that is no longer listed, which the Run button says.
  if (closing.state === 'none' && office.retiredAt !== null) {
    return { closingLine: null, costLine: cost };
  }
  // A party seat that no one files for has no closing date to know.
  const filled = office.filingDeadline === null ? filledAt(office) : null;
  if (filled !== null) {
    return {
      closingLine:
        filled === 'caucus'
          ? t('office:partySelection.caucus')
          : t('office:partySelection.partyMeeting'),
      costLine: cost,
    };
  }
  if (closing.state !== 'open' || canvasCloses === undefined || canvasCloses === null) {
    return { closingLine: closingLineText(closing, t), costLine: cost };
  }
  const hour =
    closing.time === null || canvasCloses === 'dateAndTime'
      ? null
      : t('feed:card.closesAtHour', { time: closing.time });
  return {
    closingLine: null,
    costLine: [cost, hour, t('common:confirmBeforeFiling')]
      .filter((part): part is string => part !== null)
      .join(' '),
  };
}

/** The pay of an office known only as its maximum, as a sentence; null when the pay is known or no maximum is. */
function payMaximumSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const max = officePayMaximum(office);
  if (max === null) {
    return null;
  }
  const amount = formatMoney(max.cents, ctx.locale);
  switch (max.period) {
    case 'year':
      return t('cards:deal.payUpToYear', { amount });
    case 'month':
      return t('cards:deal.payUpToMonth', { amount });
    case 'meeting':
      return t('cards:deal.payUpToMeeting', { amount });
    case 'day':
      return t('cards:deal.payUpToDay', { amount });
    default:
      return assertNever(max.period);
  }
}

/** The most the law lets the office pay, else the least, where that is all that is known of the pay. */
function payLimitSentence(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const max = payMaximumSentence(office, t, ctx);
  const min = payMinimum(office);
  return max ?? (min === null ? null : payMinimumSentence(min, t, ctx.locale));
}

/**
 * The cost line: the most or the least the law lets the office pay, where that is all that is known
 * of the pay, then what it costs to file and to run. Null when neither is known.
 */
function costLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const parts = [payLimitSentence(office, t, ctx), filingCostLine(office, t, ctx)].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join(' ');
}

/** What it costs to file and to run; null when the fee is not known. The cost to run is always an estimate. */
function filingCostLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  const { filingFeeCents, costToRunCents, signaturesRequired } = office;
  if (filingFeeCents === null) {
    return null;
  }
  const cost = costToRunCents === null ? null : formatMoney(costToRunCents, ctx.locale);
  if (filingFeeCents === 0) {
    return cost === null
      ? t('office:card.cost.noFee')
      : t('office:card.cost.noFeeAndRun_about', { cost });
  }
  const fee = formatMoney(filingFeeCents, ctx.locale);
  if (cost === null) {
    return t('office:card.cost.feeOnly', { fee });
  }
  return signaturesRequired === null
    ? t('office:card.cost.feeAndRun_about', { fee, cost })
    : t('office:card.cost.feeSignaturesAndRun_about', { fee, count: signaturesRequired, cost });
}

function sourceText(confidence: Confidence | null, t: TFunction): string {
  switch (confidence) {
    case 'high':
      return t('office:card.source.high');
    case 'medium':
      return t('office:card.source.medium');
    case 'low':
      return t('office:card.source.low');
    case null:
      return t('office:card.source.none');
    default:
      return assertNever(confidence);
  }
}

/** The proof of the pay the canvas shows: of its maximum or its minimum where that is all it shows. */
function payProof(office: OfficeSummary): FieldMeta | undefined {
  const { fieldMeta } = office;
  if (officePayMaximum(office) !== null) {
    return fieldMeta.payMaxCents;
  }
  return payMinimum(office) !== null
    ? fieldMeta.payMinCents
    : (fieldMeta.payAnnualCents ?? fieldMeta.payAmountCents);
}

/** The lowest confidence among the proofs the card's canvas shows: pay and the filing deadline. */
function lowestConfidence(office: OfficeSummary): Confidence | null {
  const proofs = [payProof(office), office.fieldMeta.filingDeadline];
  let lowest: Confidence | null = null;
  for (const proof of proofs) {
    if (
      proof !== undefined &&
      (lowest === null || CONFIDENCE_ORDER[proof.confidence] < CONFIDENCE_ORDER[lowest])
    ) {
      lowest = proof.confidence;
    }
  }
  return lowest;
}

/**
 * C-OfficeCard's props for an office in a list or the feed: the header's two lines, the action
 * row, the two meters once the office is scored, the closing line, the win line, the cost line
 * and the source row. The caller builds the canvas and fills `card`.
 */
export function presentOfficeCard(
  entry: OfficeEntry,
  canvas: { element: ReactElement; altText: string },
  t: TFunction,
  ctx: CardContext,
  card: OfficeCardContext,
): OfficeCardProps {
  const { office, actions, itemKey } = entry;
  const impact = impactOf(office);
  // A card with neither score has no meter row.
  const scored = office.ease !== null || impact !== null;
  const meter = (name: string, score: number | null, phrase: string | null): MeterInput => ({
    name,
    score,
    phrase,
    onPress: card.onOpenEffort,
    itemKey,
  });
  const confidence = lowestConfidence(office);
  return {
    header: {
      illustration: illustrationFor(office.officeTypeId),
      reason: card.reason,
      match: issueMatchLine(office, card.viewerIssueIds, t),
    },
    canvas: canvas.element,
    altText: canvas.altText,
    href: entry.href,
    actions: {
      kind: 'office',
      layout: 'row',
      run: presentRunSlot(actions, t),
      ...presentOfficeToggles(office, actions),
      onRun: actions.onRun,
      itemKey,
      testID: `${card.testID}-actions`,
    },
    ease: scored ? meter(t('office:meter.easeName'), office.ease, easePhrase(office, t)) : null,
    impact: scored ? meter(t('office:meter.impactName'), impact, impactPhrase(office, t)) : null,
    ...closingAndCost(office, t, ctx, card.canvasCloses),
    winLine: officeWinLine(office, t, ctx, WIN_LINE_BUDGET.card),
    source: {
      confidence,
      text: sourceText(confidence, t),
      onPress: card.onOpenSources,
    },
    // The card menu comes with the feed.
    onOpenMenu: null,
    itemKey,
    testID: card.testID,
  };
}
