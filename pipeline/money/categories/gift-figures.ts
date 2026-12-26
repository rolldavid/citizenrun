// Per-campaign-cycle gift figures accumulator for itemised individual contributions.
// Tracks distinct individual donors in memory using an ephemeral per-run 32-byte random HMAC salt:
// normalised name and five-digit ZIP code for the displayed donor count, and normalised name alone
// for the five-distinct-people privacy floor. Hashes and salt never leave memory and are wiped on
// finish(). Aggregate figures are emitted only at or above the five-distinct-people floor and are
// never tracked per category.
import { createHmac, randomBytes } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import { SMALL_GROUP_MIN } from '@citizenrun/shared/funding';
import { z } from 'zod';
import { normaliseText } from './employer-key.ts';

/** Minimum number of distinct individual donors required before emitting gift figures. */
export const MIN_GIFT_DONORS = SMALL_GROUP_MIN;

/** Number of random bytes drawn for each accumulator's ephemeral HMAC key. */
const SALT_BYTES = 32;
const NOT_DIGIT = /\D/g;
const ZIP_DIGITS = 5;

/**
 * FEC individual-file transaction types that are never itemised individual gifts to a recipient
 * campaign: candidate self-contributions, refunds, intermediary pass-throughs, and tribal rows.
 */
const EXCLUDED_FEC_TYPES: ReadonlySet<string> = new Set([
  '11',
  '15C',
  '15I',
  '15T',
  '20Y',
  '21Y',
  '22Y',
  '24I',
  '24T',
  '30T',
  '31T',
  '32T',
  '40T',
  '40Y',
  '41T',
  '41Y',
  '42T',
  '42Y',
]);

/** The five gift-figure columns for one campaign cycle, set together or all null. */
export type GiftFigures = {
  readonly gift_donor_count: number | null;
  readonly gift_count: number | null;
  readonly gift_cents: number | null;
  readonly gift_median_cents: number | null;
  readonly gift_through: string | null;
};

/** Suppressed gift figures when fewer than five distinct donors (or invalid inputs) were seen. */
export const EMPTY_GIFT_FIGURES: GiftFigures = Object.freeze({
  gift_donor_count: null,
  gift_count: null,
  gift_cents: null,
  gift_median_cents: null,
  gift_through: null,
});

/** Strict validation schema enforcing all-or-nothing emission, five-donor floor, and median bound. */
export const GiftFiguresSchema: z.ZodType<GiftFigures> = z
  .strictObject({
    gift_donor_count: z.int().min(MIN_GIFT_DONORS).nullable(),
    gift_count: z.int().min(MIN_GIFT_DONORS).nullable(),
    gift_cents: z.int().min(1).max(Number.MAX_SAFE_INTEGER).nullable(),
    gift_median_cents: z.int().min(1).max(Number.MAX_SAFE_INTEGER).nullable(),
    gift_through: IsoDateSchema.nullable(),
  })
  .superRefine((value, ctx) => {
    const present = [
      value.gift_donor_count !== null,
      value.gift_count !== null,
      value.gift_cents !== null,
      value.gift_median_cents !== null,
      value.gift_through !== null,
    ];
    const some = present.some(Boolean);
    const all = present.every(Boolean);
    if (some && !all) {
      ctx.addIssue({
        code: 'custom',
        message: 'gift figure fields must all be set or all be null',
      });
      return;
    }
    if (!all) {
      return;
    }
    if ((value.gift_count ?? 0) < (value.gift_donor_count ?? 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['gift_count'],
        message: 'gift_count must be at least gift_donor_count',
      });
    }
    if ((value.gift_median_cents ?? 0) * 3 > (value.gift_cents ?? 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['gift_median_cents'],
        message: 'gift_median_cents must not exceed one third of gift_cents',
      });
    }
  });

/**
 * Median of positive integer cent amounts, rounded half up for even counts.
 * Returns null for an empty list.
 */
export function giftMedianCents(amounts: readonly number[]): number | null {
  if (amounts.length === 0) {
    return null;
  }
  const sorted = [...amounts].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  const lower = sorted[middle - 1] ?? 0;
  return Math.floor((lower + upper + 1) / 2);
}

/**
 * Computes privacy-checked gift figures from a campaign cycle's distinct donor count, distinct
 * normalised-name count (defaults to `distinctDonors` when omitted), positive itemised gift
 * amounts, and latest gift date. Returns EMPTY_GIFT_FIGURES when fewer than MIN_GIFT_DONORS
 * distinct people are present, when dates are absent, or when the median exceeds one third of the
 * sum.
 */
export function computeGiftFigures(input: {
  readonly distinctDonors: number;
  readonly distinctNames?: number;
  readonly amounts: readonly number[];
  readonly through: string | null;
}): GiftFigures {
  const { distinctDonors, distinctNames = distinctDonors, amounts, through } = input;
  if (
    distinctDonors < MIN_GIFT_DONORS ||
    distinctNames < MIN_GIFT_DONORS ||
    amounts.length < distinctDonors ||
    through === null ||
    !IsoDateSchema.safeParse(through).success
  ) {
    return EMPTY_GIFT_FIGURES;
  }
  let sum = 0;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return EMPTY_GIFT_FIGURES;
    }
    sum += amount;
  }
  const median = giftMedianCents(amounts);
  if (median === null || median <= 0 || sum <= 0 || median * 3 > sum) {
    return EMPTY_GIFT_FIGURES;
  }
  return Object.freeze(
    GiftFiguresSchema.parse({
      gift_donor_count: distinctDonors,
      gift_count: amounts.length,
      gift_cents: sum,
      gift_median_cents: median,
      gift_through: through,
    }),
  );
}

/** One itemised individual receipt handed to the federal gift-figures accumulator. */
export type FederalGiftInput = {
  /** Grouping key (committee ID or campaign-cycle key). */
  readonly key: string;
  readonly name: string;
  readonly zip: string | null;
  readonly amountCents: number;
  readonly date: string | null;
  readonly memo?: boolean;
  readonly transactionType?: string;
  readonly isCandidateSelf?: boolean;
  readonly fileNum?: number | null;
};

export type FederalGiftAccumulatorOptions = {
  /** Optional set of superseded filing numbers per grouping key to exclude. */
  readonly supersededFiles?: ReadonlyMap<string, ReadonlySet<number>>;
};

type CampaignBucket = {
  readonly donors: Set<string>;
  readonly names: Set<string>;
  readonly amounts: number[];
  latestDate: string | null;
};

/**
 * In-memory per-campaign-cycle accumulator for federal itemised individual gift figures.
 * Excludes memo rows, refunds (non-positive amounts or refund transaction types), candidate
 * self-contributions, intermediary pass-throughs, and superseded filings.
 * Never persists donor hashes or the ephemeral salt; wipes all state on finish().
 */
export class FederalGiftFiguresAccumulator {
  #salt: Buffer | null = randomBytes(SALT_BYTES);
  readonly #buckets = new Map<string, CampaignBucket>();
  readonly #supersededFiles: ReadonlyMap<string, ReadonlySet<number>>;
  #finished: ReadonlyMap<string, GiftFigures> | null = null;

  constructor(opts: FederalGiftAccumulatorOptions = {}) {
    this.#supersededFiles = opts.supersededFiles ?? new Map();
  }

  /** Records one itemised individual gift if eligible; ignores memos, refunds, and self gifts. */
  add(input: FederalGiftInput): void {
    if (this.#finished !== null || this.#salt === null) {
      throw new Error('FederalGiftFiguresAccumulator already finished');
    }
    if (input.memo === true || input.isCandidateSelf === true) {
      return;
    }
    if (
      input.transactionType !== undefined &&
      EXCLUDED_FEC_TYPES.has(input.transactionType.toUpperCase())
    ) {
      return;
    }
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
      return;
    }
    if (
      input.fileNum !== undefined &&
      input.fileNum !== null &&
      this.#supersededFiles.get(input.key)?.has(input.fileNum) === true
    ) {
      return;
    }
    const canonicalName = normaliseText(input.name);
    if (canonicalName === '') {
      return;
    }
    const zip5 = input.zip === null ? '' : input.zip.replace(NOT_DIGIT, '').slice(0, ZIP_DIGITS);
    const digest = createHmac('sha256', this.#salt)
      .update(`${canonicalName}|${zip5}`, 'utf8')
      .digest('hex');
    const nameDigest = createHmac('sha256', this.#salt).update(canonicalName, 'utf8').digest('hex');

    let bucket = this.#buckets.get(input.key);
    if (bucket === undefined) {
      bucket = { donors: new Set(), names: new Set(), amounts: [], latestDate: null };
      this.#buckets.set(input.key, bucket);
    }
    bucket.donors.add(digest);
    bucket.names.add(nameDigest);
    bucket.amounts.push(input.amountCents);
    if (
      input.date !== null &&
      IsoDateSchema.safeParse(input.date).success &&
      (bucket.latestDate === null || input.date > bucket.latestDate)
    ) {
      bucket.latestDate = input.date;
    }
  }

  /**
   * Computes privacy-safe aggregate gift figures per key, clears all donor hashes and amounts,
   * zeroes and discards the ephemeral salt, and returns the resulting read-only map.
   */
  finish(): ReadonlyMap<string, GiftFigures> {
    if (this.#finished !== null) {
      return this.#finished;
    }
    const out = new Map<string, GiftFigures>();
    for (const [key, bucket] of [...this.#buckets.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      out.set(
        key,
        computeGiftFigures({
          distinctDonors: bucket.donors.size,
          distinctNames: bucket.names.size,
          amounts: bucket.amounts,
          through: bucket.latestDate,
        }),
      );
      bucket.donors.clear();
      bucket.names.clear();
      bucket.amounts.length = 0;
    }
    this.#buckets.clear();
    if (this.#salt !== null) {
      this.#salt.fill(0);
      this.#salt = null;
    }
    this.#finished = out;
    return out;
  }

  /** Discards all in-memory hashes, amounts, and salt without building a snapshot. */
  clear(): void {
    for (const bucket of this.#buckets.values()) {
      bucket.donors.clear();
      bucket.names.clear();
      bucket.amounts.length = 0;
    }
    this.#buckets.clear();
    if (this.#salt !== null) {
      this.#salt.fill(0);
      this.#salt = null;
    }
    this.#finished = new Map();
  }
}
