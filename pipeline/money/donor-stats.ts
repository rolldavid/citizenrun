// Zero-PII donor count, check-size, and small-donor aggregate accumulator for federal and state
// campaign finance streams. Individual donor identifiers are hashed in memory with an ephemeral
// per-run 32-byte random salt and discarded on finish(); no name, ZIP code, or hash ever leaves
// memory or enters the returned snapshot.
import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';

/** Minimum positive contributions and distinct donors required before publishing aggregate stats. */
export const MIN_DONOR_STATS_COUNT = 5;

/** Small-donor ceiling in cents ($200.00), matching the federal itemisation boundary. */
export const SMALL_DONOR_CAP_CENTS = 20_000;

/** Size in bytes of the ephemeral per-run HMAC salt. */
const SALT_BYTES = 32;

const NON_DIGITS = /\D/gu;
const COMBINING_MARKS = /\p{Mn}/gu;
const NON_ALNUM = /[^A-Z0-9]+/gu;

/**
 * Statutory individual-contribution itemisation thresholds in cents across federal and every
 * state and local finance scope. Each threshold is documented with its official statute and agency
 * URL in `data/funding/thresholds.yaml`.
 */
export const STATE_ITEMISATION_THRESHOLDS_CENTS: Readonly<Record<string, number>> = Object.freeze({
  // 52 U.S.C. 30104(b)(3)(A); 11 CFR 104.3(a)(4) ($200 aggregate per election cycle)
  federal: 20_000,
  // Ark. Code Ann. 7-6-207(b)(1)(B) ($200 aggregate per election)
  AR: 20_000,
  // A.R.S. 16-926(B)(2)(a) ($100 aggregate per election cycle)
  AZ: 10_000,
  // Cal. Gov. Code 84211(f) ($100 cumulative in a calendar year)
  CA: 10_000,
  // L.A.M.C. 49.7.1; Cal. Gov. Code 84211(f) ($100 cumulative)
  'CA-LAC': 10_000,
  // Oakland Mun. Code 3.12; Cal. Gov. Code 84211(f) ($100 cumulative)
  'CA-OAK': 10_000,
  // S.F. C&GCC 1.106; Cal. Gov. Code 84211(f) ($100 cumulative)
  'CA-SF': 10_000,
  // C.R.S. 1-45-108(1)(a)(I) ($20 or more in a reporting period)
  CO: 2_000,
  // Aurora City Code 54-103; C.R.S. 1-45-108 ($20 or more in a reporting period)
  'CO-AUR': 2_000,
  // Conn. Gen. Stat. 9-608(c)(1) (all individual contributions itemised from $0)
  CT: 0,
  // D.C. Code 1-1163.09(c)(2) ($50 aggregate in a calendar year)
  DC: 5_000,
  // Fla. Stat. 106.07(4)(a) (all contributions itemised from $0)
  FL: 0,
  // O.C.G.A. 21-5-34(b)(1)(A) ($100 aggregate)
  GA: 10_000,
  // Haw. Rev. Stat. 11-333(b) ($100 aggregate in an election period)
  HI: 10_000,
  // Iowa Code 68A.402A(1)(b) ($25 in a calendar year)
  IA: 2_500,
  // Idaho Code 67-6612(1)(a) ($50 aggregate in a calendar year)
  ID: 5_000,
  // 10 ILCS 5/9-11(b)(1) ($150 aggregate in a reporting period)
  IL: 15_000,
  // K.S.A. 25-4148(b)(2) ($50 aggregate in a reporting period)
  KS: 5_000,
  // KRS 121.180(3)(a)(2) ($100 aggregate in an election)
  KY: 10_000,
  // La. R.S. 18:1495.5(B)(4) (all contributions itemised from $0)
  LA: 0,
  // M.G.L. c. 55 s. 18 ($50 aggregate in a calendar year)
  MA: 5_000,
  // Md. Election Law 13-304 (all contributions itemised from $0)
  MD: 0,
  // 21-A M.R.S. 1017(5) ($50 aggregate in an election)
  ME: 5_000,
  // MCL 169.226(1)(e) (all contributions itemised from $0)
  MI: 0,
  // Minn. Stat. 10A.20, subd. 3(b) ($200 aggregate in a calendar year)
  MN: 20_000,
  // Minn. Stat. 383B.048 ($100 aggregate for Hennepin/Minneapolis local offices)
  'MN-MSP': 10_000,
  // MCA 13-37-229(1)(a) ($50 aggregate)
  MT: 5_000,
  // N.C.G.S. 163-278.11(a)(1) ($50 cumulative per election)
  NC: 5_000,
  // N.D.C.C. 16.1-08.1-02.3 ($200 aggregate in a calendar year)
  ND: 20_000,
  // Neb. Rev. Stat. 49-1455(1)(d) ($250 aggregate)
  NE: 25_000,
  // N.J.S.A. 19:44A-16(f) ($200 cumulative per election)
  NJ: 20_000,
  // NMSA 1978, 1-19-31 (all individual contributions itemised from $0)
  NM: 0,
  // Albuquerque City Charter Art. XIII (all contributions itemised from $0)
  'NM-ABQ': 0,
  // N.Y. Elec. Law 14-102(1) ($99 aggregate; above $99 itemised)
  NY: 9_900,
  // N.Y.C. Admin. Code 3-703(6) (all contributions itemised from $0)
  'NY-NYC': 0,
  // 11 O.S. 56-106; 19 O.S. 138.15 ($50 aggregate for Oklahoma local offices)
  'OK-LOCAL': 5_000,
  // 25 P.S. 3246(b)(1)-(2) ($50 aggregate in a reporting period)
  PA: 5_000,
  // Puerto Rico Law 222-2011 Art. 7.000 ($200 aggregate)
  PR: 20_000,
  // S.C. Code Ann. 8-13-1308(F)(1) ($100 aggregate in an election cycle)
  SC: 10_000,
  // SDCL 12-27-24 ($100 aggregate in a calendar year)
  SD: 10_000,
  // T.C.A. 2-10-107(a)(2)(A)(i) ($100 aggregate per reporting period)
  TN: 10_000,
  // Tex. Elec. Code 254.031(a)(1); 1 TAC 18.31 ($110 CPI-adjusted threshold)
  TX: 11_000,
  // Austin City Code 2-2-21; Tex. Elec. Code 254.031(a)(1) ($110 threshold)
  'TX-AUS': 11_000,
  // Dallas City Code Ch. 15A; Tex. Elec. Code 254.031(a)(1) ($110 threshold)
  'TX-DAL': 11_000,
  // Utah Code 20A-11-204(4)(c) ($50 threshold)
  UT: 5_000,
  // Va. Code 24.2-947.4(B)(2) ($100 aggregate in an election cycle)
  VA: 10_000,
  // 17 V.S.A. 2963(b)(1) ($100 aggregate in an election cycle)
  VT: 10_000,
  // RCW 42.17A.240(2); WAC 390-05-400 ($100 aggregate)
  WA: 10_000,
  // Wis. Stat. 11.0204(1)(a)1 (all contributions itemised from $0)
  WI: 0,
  // W. Va. Code 3-8-5a(a)(3) (all contributions itemised from $0)
  WV: 0,
  // Wyo. Stat. 22-25-106(a)(iv) ($100 aggregate)
  WY: 10_000,
});

/** Look up the statutory itemisation threshold in cents for a scope, or null when unmapped. */
export function itemisationThresholdForScope(scope: string): number | null {
  return Object.hasOwn(STATE_ITEMISATION_THRESHOLDS_CENTS, scope)
    ? (STATE_ITEMISATION_THRESHOLDS_CENTS[scope] ?? null)
    : null;
}

/** Strict Zod schema guaranteeing only privacy-safe aggregate counts and cent statistics exist. */
export const DonorStatsSnapshotSchema = z.strictObject({
  scope: z.string().min(1).max(32),
  itemisation_threshold_cents: z.int().min(0).nullable(),
  individual_contribution_count: z.int().min(MIN_DONOR_STATS_COUNT).nullable(),
  distinct_itemised_donors: z.int().min(MIN_DONOR_STATS_COUNT).nullable(),
  average_itemised_gift_cents: z.int().min(1).nullable(),
  median_itemised_gift_cents: z.int().min(1).nullable(),
  small_donor_contribution_count: z.int().min(0).nullable(),
  small_donor_cents: z.int().min(0).nullable(),
  small_donor_share_bp: z.int().min(0).max(10_000).nullable(),
});

export type DonorStatsSnapshot = z.infer<typeof DonorStatsSnapshotSchema>;

/** One raw contribution tuple fed into DonorStatsAccumulator. */
export type DonorContributionTuple = {
  readonly normalizedDonorName: string;
  readonly zip5: string | null;
  readonly amountCents: number;
  readonly isIndividual: boolean;
};

/** Options for constructing a DonorStatsAccumulator. */
export type DonorStatsOptions = {
  readonly scope: string;
  /** Explicit itemisation threshold in cents; defaults to STATE_ITEMISATION_THRESHOLDS_CENTS[scope]. */
  readonly itemisationThresholdCents?: number | null;
  /** Unitemised individual contributions in cents (e.g. FEC Form 3 Line 11(a)(ii) or state summary). */
  readonly individualUnitemisedCents?: number | null;
  /** Optional denominator override for small_donor_share_bp (defaults to positive itemised + unitemised). */
  readonly totalIndividualCents?: number | null;
};

/** Normalises a donor name into uppercase ASCII alphanumeric tokens for in-memory hashing only. */
export function normaliseDonorKeyName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toUpperCase()
    .replace(NON_ALNUM, ' ')
    .trim();
}

/** Extracts up to five ASCII digits from a postal code for in-memory hashing only. */
export function normaliseZip5(zip: string | null | undefined): string {
  if (zip === null || zip === undefined) {
    return '';
  }
  return zip.replace(NON_DIGITS, '').slice(0, 5);
}

function medianCents(sorted: readonly number[]): number {
  const len = sorted.length;
  const mid = Math.floor(len / 2);
  if (len % 2 === 1) {
    return sorted[mid] ?? 0;
  }
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return Math.round((low + high) / 2);
}

function clampBasisPoints(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  const raw = Math.round((numerator * 10_000) / denominator);
  if (raw < 0) return 0;
  if (raw > 10_000) return 10_000;
  return raw;
}

/**
 * Streaming-friendly, zero-PII donor and check-size accumulator.
 *
 * Each instance draws an ephemeral 32-byte random salt via `randomBytes(32)` and computes
 * HMAC-SHA-256 digests of `(normalisedDonorName, zip5)` solely in RAM to count distinct itemised
 * donors. On `finish()`, the hash set, amount buffer, and salt buffer are wiped immediately.
 */
export class DonorStatsAccumulator {
  readonly #scope: string;
  readonly #thresholdCents: number | null;
  #unitemisedCents: number | null;
  #totalIndividualCents: number | null;
  #salt: Buffer | null;
  readonly #donorHashes = new Set<string>();
  readonly #amounts: number[] = [];
  #positiveCount = 0;
  #positiveSumCents = 0;
  #smallDonorContributionCount = 0;
  #itemisedSmallDonorCents = 0;
  #finished: DonorStatsSnapshot | null = null;

  constructor(options: DonorStatsOptions | string) {
    const resolved: DonorStatsOptions = typeof options === 'string' ? { scope: options } : options;
    this.#scope = resolved.scope;
    this.#thresholdCents =
      resolved.itemisationThresholdCents !== undefined
        ? resolved.itemisationThresholdCents
        : itemisationThresholdForScope(resolved.scope);
    this.#unitemisedCents = resolved.individualUnitemisedCents ?? null;
    this.#totalIndividualCents = resolved.totalIndividualCents ?? null;
    this.#salt = randomBytes(SALT_BYTES);
  }

  /**
   * Streams one raw contribution tuple into the accumulator. Non-individual rows, refunds, zero
   * entries, and non-integer amounts are ignored for positive gift statistics.
   */
  add(
    normalizedDonorName: string,
    zip5: string | null,
    amountCents: number,
    isIndividual: boolean,
  ): void {
    if (this.#finished !== null || this.#salt === null) {
      throw new Error('DonorStatsAccumulator already finished');
    }
    if (!isIndividual || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      return;
    }
    this.#positiveCount += 1;
    this.#positiveSumCents += amountCents;
    this.#amounts.push(amountCents);

    const canonicalName = normaliseDonorKeyName(normalizedDonorName);
    if (canonicalName !== '') {
      const canonicalZip = normaliseZip5(zip5);
      const digest = createHmac('sha256', this.#salt)
        .update(`${canonicalName}\u0000${canonicalZip}`, 'utf8')
        .digest('hex');
      this.#donorHashes.add(digest);
    }

    if (
      this.#thresholdCents !== null &&
      this.#thresholdCents < SMALL_DONOR_CAP_CENTS &&
      amountCents <= SMALL_DONOR_CAP_CENTS
    ) {
      this.#smallDonorContributionCount += 1;
      this.#itemisedSmallDonorCents += amountCents;
    }
  }

  /** Convenience wrapper accepting an object tuple. */
  addTuple(tuple: DonorContributionTuple): void {
    this.add(tuple.normalizedDonorName, tuple.zip5, tuple.amountCents, tuple.isIndividual);
  }

  /** Sets or updates the unitemised individual contribution total in cents prior to finish(). */
  setUnitemisedIndividualCents(cents: number | null): void {
    if (this.#finished !== null) {
      throw new Error('DonorStatsAccumulator already finished');
    }
    this.#unitemisedCents = cents;
  }

  /** Sets or updates the total individual contribution denominator in cents prior to finish(). */
  setTotalIndividualCents(cents: number | null): void {
    if (this.#finished !== null) {
      throw new Error('DonorStatsAccumulator already finished');
    }
    this.#totalIndividualCents = cents;
  }

  /**
   * Finalises aggregate statistics, applies the privacy floor (`MIN_DONOR_STATS_COUNT = 5`),
   * wipes all in-memory donor hashes and ephemeral salt bytes, and returns a frozen snapshot.
   */
  finish(): DonorStatsSnapshot {
    if (this.#finished !== null) {
      return this.#finished;
    }

    const positiveCount = this.#positiveCount;
    const distinctDonors = this.#donorHashes.size;
    const positiveSumCents = this.#positiveSumCents;
    const smallCount = this.#smallDonorContributionCount;
    const itemisedSmallCents = this.#itemisedSmallDonorCents;
    const sortedAmounts =
      positiveCount >= MIN_DONOR_STATS_COUNT && distinctDonors >= MIN_DONOR_STATS_COUNT
        ? [...this.#amounts].sort((a, b) => a - b)
        : [];

    // Immediately discard all in-memory hashes, amounts, and ephemeral salt.
    this.#donorHashes.clear();
    this.#amounts.length = 0;
    if (this.#salt !== null) {
      this.#salt.fill(0);
      this.#salt = null;
    }

    if (positiveCount < MIN_DONOR_STATS_COUNT || distinctDonors < MIN_DONOR_STATS_COUNT) {
      this.#finished = Object.freeze({
        scope: this.#scope,
        itemisation_threshold_cents: this.#thresholdCents,
        individual_contribution_count: null,
        distinct_itemised_donors: null,
        average_itemised_gift_cents: null,
        median_itemised_gift_cents: null,
        small_donor_contribution_count: null,
        small_donor_cents: null,
        small_donor_share_bp: null,
      });
      return this.#finished;
    }

    const unitemisedCents =
      this.#unitemisedCents !== null &&
      Number.isSafeInteger(this.#unitemisedCents) &&
      this.#unitemisedCents >= 0
        ? this.#unitemisedCents
        : null;
    const explicitTotal =
      this.#totalIndividualCents !== null &&
      Number.isSafeInteger(this.#totalIndividualCents) &&
      this.#totalIndividualCents >= 0
        ? this.#totalIndividualCents
        : null;

    let smallDonorContributionCount: number | null = null;
    let smallDonorCents: number | null = null;
    let smallDonorShareBp: number | null = null;

    if (this.#thresholdCents !== null && this.#thresholdCents < SMALL_DONOR_CAP_CENTS) {
      smallDonorContributionCount = smallCount;
      smallDonorCents = itemisedSmallCents + (unitemisedCents ?? 0);
      const denominator = explicitTotal ?? positiveSumCents + (unitemisedCents ?? 0);
      smallDonorShareBp = clampBasisPoints(smallDonorCents, denominator);
    } else if (unitemisedCents !== null) {
      smallDonorContributionCount = null;
      smallDonorCents = unitemisedCents;
      const denominator = explicitTotal ?? positiveSumCents + unitemisedCents;
      smallDonorShareBp = clampBasisPoints(smallDonorCents, denominator);
    }

    const snapshot: DonorStatsSnapshot = DonorStatsSnapshotSchema.parse({
      scope: this.#scope,
      itemisation_threshold_cents: this.#thresholdCents,
      individual_contribution_count: positiveCount,
      distinct_itemised_donors: distinctDonors,
      average_itemised_gift_cents: Math.round(positiveSumCents / positiveCount),
      median_itemised_gift_cents: medianCents(sortedAmounts),
      small_donor_contribution_count: smallDonorContributionCount,
      small_donor_cents: smallDonorCents,
      small_donor_share_bp: smallDonorShareBp,
    });
    this.#finished = Object.freeze(snapshot);
    return this.#finished;
  }
}
