import type { TFunction } from 'i18next';
import { formatDate, formatMoney, formatNumber, formatShare } from '@citizenrun/shared';
import type { TrackRecordFunding, TFunction as ShareT } from '@citizenrun/shared';
import { SMALL_DONOR_LIMIT_CENTS } from '@citizenrun/shared/funding';

import type { TrackRecordHalf, TrackRecordProps } from '@/ui/components/track-record';

import type { PresentCtx } from './present-funding';
import { periodName, placeOf } from './present-money-depth';

/** The translate function this presenter reads its catalogs with; the app's own `t` is one. */
export type TrackRecordT = TFunction<readonly ['common', 'funding', 'record']>;

/** What this presenter reads of a body a person voted in. The API's track record body is one. */
export type TrackBodyShape = {
  bodyKey: string;
  name: string;
  relation: 'current' | 'prior_office';
  years: { from: number; to: number };
  votesCast: number | null;
};

export type TrackRecordShape = {
  /** Null or absent while no one's votes are shown, or from an older server. */
  votes: { bodies: readonly TrackBodyShape[] } | null;
  funding: TrackRecordFunding | null;
};

/** The body and the person's years in it, and that it is an earlier office where it is one. */
function placeAndYears(body: TrackBodyShape, t: TrackRecordT): string {
  const { from, to } = body.years;
  const place =
    from === to
      ? t('record:ui.track.year', { body: body.name, from })
      : t('record:ui.track.years', { body: body.name, from, to });
  return body.relation === 'prior_office' ? t('record:ui.priorOffice', { name: place }) : place;
}

/**
 * Votes cast: the first body with a count leads with its number and every other is a line of its own.
 * Votes of two bodies are never added, and one with no count is not named. Null with no count at all.
 */
function votesOf(
  bodies: readonly TrackBodyShape[],
  t: TrackRecordT,
  ctx: PresentCtx,
): TrackRecordHalf | null {
  const [lead, ...others] = bodies.flatMap((body) =>
    body.votesCast === null ? [] : [{ count: body.votesCast, place: placeAndYears(body, t) }],
  );
  if (lead === undefined) {
    return null;
  }
  return {
    label: t('record:ui.track.votes'),
    figure: formatNumber(lead.count, ctx.locale),
    lines: [
      lead.place,
      ...others.map(({ count, place }) => t('record:ui.track.otherVotes', { count, place })),
    ],
  };
}

/** The money of the one period sent, by its own label: a state's total is not "raised"; null without one. */
function moneyOf(
  funding: TrackRecordFunding,
  t: TrackRecordT,
  ctx: PresentCtx,
  form: TrackRecordProps['form'],
): TrackRecordHalf | null {
  const { period } = funding;
  if (period === null) {
    return null;
  }
  const { through, smallDonorShareBp, giftCount, averageGiftCents } = period;
  return {
    label:
      period.level === 'federal' ? t('record:ui.track.raised') : t('record:ui.track.contributions'),
    figure: formatMoney(period.raisedCents, ctx.locale),
    lines: [
      ...(period.severalCampaigns ? [t('funding:ui.glance.someMissing')] : []),
      t('record:ui.track.campaign', {
        place: placeOf(period, t),
        period: periodName(period, t, ctx),
      }),
      // The day of a state's list is the one of its last gift, and no report ends on it.
      ...(through === null || period.level !== 'federal'
        ? []
        : [t('record:ui.track.through', { date: formatDate(through, ctx.locale, 'medium') })]),
      ...(giftCount === null || averageGiftCents === null
        ? []
        : [
            t('record:ui.track.gifts', {
              count: giftCount,
              average: formatMoney(averageGiftCents, ctx.locale),
            }),
          ]),
      // A list keeps to the pair of figures; the person's own page has the room for the share.
      ...(form === 'card' && smallDonorShareBp !== null
        ? [
            t('record:ui.track.smallDonors', {
              share: formatShare(smallDonorShareBp, ctx.locale, t as unknown as ShareT),
              limit: formatMoney(SMALL_DONOR_LIMIT_CENTS, ctx.locale),
            }),
          ]
        : []),
    ],
  };
}

/** A person's track record, by one rule for everyone; null when neither half says a figure. */
export function presentTrackRecord(
  record: TrackRecordShape,
  name: string,
  t: TrackRecordT,
  ctx: PresentCtx,
  bind: { form: TrackRecordProps['form']; testID: string },
): TrackRecordProps | null {
  const votes = record.votes === null ? null : votesOf(record.votes.bodies, t, ctx);
  const money = record.funding === null ? null : moneyOf(record.funding, t, ctx, bind.form);
  if (votes === null && money === null) {
    return null;
  }
  return {
    label: t('record:ui.track.label', { name }),
    votes,
    money,
    form: bind.form,
    testID: bind.testID,
  };
}
