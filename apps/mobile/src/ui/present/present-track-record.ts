import type { TFunction } from 'i18next';
import { formatDate, formatMoney, formatNumber, formatShare, sentOrNull } from '@citizenrun/shared';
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
  /** True where some of the votes are on file and not all; absent from an older server. */
  incomplete?: boolean;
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
 * Votes cast: the first body sent leads with its number and every other is a line of its own. Votes
 * of two bodies are never added.
 */
function votesOf(
  bodies: readonly TrackBodyShape[],
  t: TrackRecordT,
  ctx: PresentCtx,
): TrackRecordHalf {
  const [lead, ...others] = bodies;
  const label = t('record:ui.track.votes');
  if (lead === undefined) {
    return { label, figure: null, lines: [] };
  }
  return {
    label,
    figure: lead.votesCast === null ? null : formatNumber(lead.votesCast, ctx.locale),
    ...(lead.incomplete === true ? { missing: t('record:ui.track.notComplete') } : {}),
    lines: [
      placeAndYears(lead, t),
      ...others.map((body) => {
        const place = placeAndYears(body, t);
        return body.votesCast === null
          ? body.incomplete === true
            ? t('record:ui.track.otherNotComplete', { place })
            : t('record:ui.track.otherNotKnown', { place })
          : t('record:ui.track.otherVotes', { count: body.votesCast, place });
      }),
    ],
  };
}

/** The money of the one period sent, by its own label: a state's total is not "raised". */
function moneyOf(
  funding: TrackRecordFunding,
  t: TrackRecordT,
  ctx: PresentCtx,
  form: TrackRecordProps['form'],
): TrackRecordHalf {
  const { period } = funding;
  if (period === null) {
    return { label: t('record:ui.track.money'), figure: null, lines: [] };
  }
  const { through, smallDonorShareBp, giftCount, averageGiftCents } = period;
  // An older answer does not send it.
  const together = sentOrNull(period.campaignsTogether);
  return {
    label:
      period.level === 'federal' ? t('record:ui.track.raised') : t('record:ui.track.contributions'),
    figure: formatMoney(period.raisedCents, ctx.locale),
    lines: [
      t('record:ui.track.campaign', {
        place: placeOf(period, t),
        period: periodName(period, t, ctx),
      }),
      ...(together === null
        ? []
        : [
            period.level === 'federal'
              ? t('funding:ui.glance.together', { count: together })
              : t('funding:ui.glance.accountsTogether', { count: together }),
          ]),
      ...(through === null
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

/** A person's track record, by one rule for everyone; null when neither half is shown to anyone. */
export function presentTrackRecord(
  record: TrackRecordShape,
  name: string,
  t: TrackRecordT,
  ctx: PresentCtx,
  bind: { form: TrackRecordProps['form']; testID: string },
): TrackRecordProps | null {
  if (record.votes === null && record.funding === null) {
    return null;
  }
  return {
    label: t('record:ui.track.label', { name }),
    votes: record.votes === null ? null : votesOf(record.votes.bodies, t, ctx),
    money: record.funding === null ? null : moneyOf(record.funding, t, ctx, bind.form),
    form: bind.form,
    testID: bind.testID,
  };
}
