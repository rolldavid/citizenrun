// The individuals' totals of a state adapter (PIPE-money-state step 4, PIPE-money-categories;
// D-946). Inside its reading function an adapter passes each individual's employer and occupation
// to the run's classifier with the keyed hash of the name and ZIP code, and keeps only the code it
// gets back; the totals here are summed per filer, class and category (`industryKey`), with the
// distinct contributors of each total counted from those hashes and capped at SMALL_GROUP_MIN. No
// name, ZIP code, employer or occupation reaches a total (12b invariant 6).
import { createHmac, randomBytes } from 'node:crypto';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { SMALL_GROUP_MIN } from '@citizenrun/shared/funding';
import type { CategoryResult, ContributorHash } from '../categories/classify.ts';
import { normaliseText } from '../categories/employer-key.ts';
import { EMPTY_GIFT_FIGURES, computeGiftFigures } from '../categories/gift-figures.ts';
import type { GiftFigures } from '../categories/gift-figures.ts';
import type { CategoryCents, StateClassifier, StateContributionRow } from './types.ts';

/** Small-donor cumulative window ceiling in cents ($200.00). */
export const SMALL_DONOR_CAP_CENTS = 20_000;

/** State and local per-campaign-cycle gift figures and small-donor money. */
export type StateGiftFigures = GiftFigures & {
  readonly small_donor_cents: number | null;
};

/** Suppressed state/local gift figures when privacy floors or required inputs are not met. */
export const EMPTY_STATE_GIFT_FIGURES: StateGiftFigures = Object.freeze({
  ...EMPTY_GIFT_FIGURES,
  small_donor_cents: null,
});

export type StateGiftFiguresOptions = {
  /** Unitemised individual contribution total in cents for the window, or null when unknown. */
  readonly unitemisedCents?: number | null;
  /**
   * Scope statutory itemisation threshold in cents (0 means every gift is itemised by law, so
   * unitemised money is zero even when no separate summary line is filed).
   */
  readonly itemisationThresholdCents?: number | null;
};

type FilerGiftBucket = {
  readonly donorTotals: Map<ContributorHash, number>;
  readonly amounts: number[];
  latestDate: string | null;
};

/**
 * In-memory per-filer accumulator for state and local gift figures and small-donor totals.
 * Counts only positive, named, individual receipts (never candidate self-contributions or refunds),
 * enforces the five-distinct-donor floor for gift figures, and enforces the two-sided anonymity
 * floor for small_donor_cents (suppressed whenever donors at or under $200, or donors above $200,
 * number between 1 and 4). All contributor hashes are wiped on clear().
 */
export class StateGiftFiguresAccumulator {
  readonly #byFiler = new Map<string, FilerGiftBucket>();

  add(part: IndividualPart): void {
    if (
      !part.classified ||
      !part.counted ||
      part.contributor === null ||
      !Number.isSafeInteger(part.amountCents) ||
      part.amountCents <= 0
    ) {
      return;
    }
    let bucket = this.#byFiler.get(part.filerId);
    if (bucket === undefined) {
      bucket = { donorTotals: new Map(), amounts: [], latestDate: null };
      this.#byFiler.set(part.filerId, bucket);
    }
    bucket.donorTotals.set(
      part.contributor,
      (bucket.donorTotals.get(part.contributor) ?? 0) + part.amountCents,
    );
    bucket.amounts.push(part.amountCents);
    if (
      IsoDateSchema.safeParse(part.date).success &&
      (bucket.latestDate === null || part.date > bucket.latestDate)
    ) {
      bucket.latestDate = part.date;
    }
  }

  /**
   * Computes privacy-safe gift figures and small-donor total across all linked filers of one
   * campaign cycle. Merges cumulative donor totals across filers using the run's keyed hashes so
   * a donor giving across two filers of the same campaign is evaluated once against $200.
   */
  computeForFilers(
    filerIds: readonly string[],
    opts: StateGiftFiguresOptions = {},
  ): StateGiftFigures {
    const mergedDonors = new Map<ContributorHash, number>();
    const amounts: number[] = [];
    let latestDate: string | null = null;

    for (const filerId of new Set(filerIds)) {
      const bucket = this.#byFiler.get(filerId);
      if (bucket === undefined) {
        continue;
      }
      for (const [donor, cents] of bucket.donorTotals) {
        mergedDonors.set(donor, (mergedDonors.get(donor) ?? 0) + cents);
      }
      for (const amount of bucket.amounts) {
        amounts.push(amount);
      }
      if (bucket.latestDate !== null && (latestDate === null || bucket.latestDate > latestDate)) {
        latestDate = bucket.latestDate;
      }
    }

    const gifts = computeGiftFigures({
      distinctDonors: mergedDonors.size,
      amounts,
      through: latestDate,
    });

    let smallDonorCount = 0;
    let largeDonorCount = 0;
    let itemisedSmallCents = 0;
    for (const cumulativeCents of mergedDonors.values()) {
      if (cumulativeCents <= SMALL_DONOR_CAP_CENTS) {
        smallDonorCount += 1;
        itemisedSmallCents += cumulativeCents;
      } else {
        largeDonorCount += 1;
      }
    }

    const smallInBlockedRange = smallDonorCount >= 1 && smallDonorCount < SMALL_GROUP_MIN;
    const largeInBlockedRange = largeDonorCount >= 1 && largeDonorCount < SMALL_GROUP_MIN;

    let smallDonorCents: number | null = null;
    if (!smallInBlockedRange && !largeInBlockedRange) {
      const unitemised = opts.unitemisedCents ?? null;
      const threshold = opts.itemisationThresholdCents ?? null;
      if (unitemised !== null) {
        if (Number.isSafeInteger(unitemised) && unitemised >= 0) {
          smallDonorCents = unitemised + itemisedSmallCents;
        }
      } else if (threshold === 0 && mergedDonors.size > 0) {
        smallDonorCents = itemisedSmallCents;
      }
    }

    return Object.freeze({
      ...gifts,
      small_donor_cents: smallDonorCents,
    });
  }

  /** Wipes all in-memory donor hashes and gift amounts. */
  clear(): void {
    for (const bucket of this.#byFiler.values()) {
      bucket.donorTotals.clear();
      bucket.amounts.length = 0;
    }
    this.#byFiler.clear();
  }
}

/** The answer for a row nothing classifies: a candidate's own money, or a row with no text. */
export const NO_CATEGORY: CategoryResult = Object.freeze({ code: null, method: null });

const SALT_BYTES = 32;
const NOT_DIGIT = /\D/g;
const ZIP_DIGITS = 5;

/**
 * A contributor hash function: HMAC-SHA-256 of the normalised name and the five-digit ZIP code,
 * with a salt drawn here at random and held only in the returned function, never written.
 */
export function contributorHasher(): (name: string, zip: string | null) => ContributorHash {
  const salt = randomBytes(SALT_BYTES);
  return (name, zip) => {
    const zip5 = zip === null ? '' : zip.replace(NOT_DIGIT, '').slice(0, ZIP_DIGITS);
    const digest = createHmac('sha256', salt)
      .update(`${normaliseText(name)}|${zip5}`, 'utf8')
      .digest('hex');
    return digest as ContributorHash; // a brand: the compiler cannot know a digest is a contributor hash
  };
}

/**
 * A classifier that decides no category but still counts contributors: an adapter built without
 * the run's pass (its own tests, a hand run) yields every `industryKey` null.
 */
export function unclassifiedStateClassifier(): StateClassifier {
  return { classify: () => NO_CATEGORY, hash: contributorHasher() };
}

/**
 * Whether a reader may read an optional column that carries an individual's employer or
 * occupation: only when the file has it and the dataset's recorded field list names it, so no such
 * column is read on a guess (PIPE-money-categories).
 */
export function textColumnReadable(
  column: string,
  header: ReadonlySet<string>,
  recorded: readonly string[] | null,
): boolean {
  return header.has(column) && recorded !== null && recorded.includes(column);
}

/**
 * Whether a reader may read an optional column it hashes to count contributors (a name or a ZIP
 * code): when the file has it and the recorded field list, where there is one, names it.
 */
export function countColumnReadable(
  column: string,
  header: ReadonlySet<string>,
  recorded: readonly string[] | null,
): boolean {
  return header.has(column) && (recorded === null || recorded.includes(column));
}

/** Individuals' cents by the classifier's method, over every individual part summed. */
export class CategoryCentsTally {
  #rule = 0;
  #model = 0;
  #none = 0;

  add(result: CategoryResult, cents: number): void {
    if (result.method === 'rule') this.#rule += cents;
    else if (result.method === 'model') this.#model += cents;
    else this.#none += cents;
  }

  snapshot(): CategoryCents {
    return { rule: this.#rule, model: this.#model, none: this.#none };
  }
}

/** One individual's or the candidate's own receipt as a reading function leaves it: no text. */
export type IndividualPart = {
  readonly filerId: string;
  readonly contributorClass: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  /** The classifier's answer; NO_CATEGORY for the candidate's own money, which is never classified. */
  readonly category: CategoryResult;
  /** False for the candidate's own money: never an industry and never in the individuals' split. */
  readonly classified: boolean;
  /** The contributor's keyed hash; null when the row names nobody (an anonymous gift). */
  readonly contributor: ContributorHash | null;
  /** True when the source gave the name columns the hash is made from. */
  readonly counted: boolean;
};

type Sum = {
  readonly filerId: string;
  readonly contributorClass: string;
  readonly industryKey: string | null;
  cents: number;
  date: string;
  reportId: string;
  readonly contributors: Set<string>;
  counted: boolean;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The totals of one read: one per filer, class and `industryKey`, its date and report those of its
 * latest dated part (ties: the greater report by `reportOrder`), and `contributorsCapped` the
 * distinct hashes seen, capped at SMALL_GROUP_MIN, or null when no part could be counted.
 */
export class IndividualSums {
  readonly #sums = new Map<string, Sum>();
  readonly #gifts = new StateGiftFiguresAccumulator();
  readonly #tally: CategoryCentsTally;
  readonly #reportOrder: (a: string, b: string) => number;

  constructor(
    tally: CategoryCentsTally,
    reportOrder: (a: string, b: string) => number = byteOrder,
  ) {
    this.#tally = tally;
    this.#reportOrder = reportOrder;
  }

  add(part: IndividualPart): void {
    this.#gifts.add(part);
    const industryKey = part.classified ? part.category.code : null;
    const key = `${part.filerId}\u0000${part.contributorClass}\u0000${industryKey ?? ''}`;
    let sum = this.#sums.get(key);
    if (sum === undefined) {
      sum = {
        filerId: part.filerId,
        contributorClass: part.contributorClass,
        industryKey,
        cents: 0,
        date: part.date,
        reportId: part.reportId,
        contributors: new Set(),
        counted: false,
      };
      this.#sums.set(key, sum);
    } else if (
      part.date > sum.date ||
      (part.date === sum.date && this.#reportOrder(part.reportId, sum.reportId) > 0)
    ) {
      sum.date = part.date;
      sum.reportId = part.reportId;
    }
    sum.cents += part.amountCents;
    sum.counted ||= part.counted;
    if (part.contributor !== null && sum.contributors.size < SMALL_GROUP_MIN) {
      sum.contributors.add(part.contributor);
    }
    if (part.classified) this.#tally.add(part.category, part.amountCents);
  }

  /** Computes gift figures and small-donor totals for the given filers prior to calling rows(). */
  giftFiguresFor(
    filerIds: readonly string[],
    opts: StateGiftFiguresOptions = {},
  ): StateGiftFigures {
    return this.#gifts.computeForFilers(filerIds, opts);
  }

  /** The totals, by filer, class and `industryKey` (none first); the hashes are dropped. */
  rows(): StateContributionRow[] {
    const out = [...this.#sums.values()]
      .sort(
        (a, b) =>
          byteOrder(a.filerId, b.filerId) ||
          byteOrder(a.contributorClass, b.contributorClass) ||
          byteOrder(a.industryKey ?? '', b.industryKey ?? ''),
      )
      .map((sum): StateContributionRow => ({
        filerId: sum.filerId,
        reportId: sum.reportId,
        date: sum.date,
        amountCents: sum.cents,
        contributorClass: sum.contributorClass,
        organisationName: null,
        industryKey: sum.industryKey,
        contributorsCapped: sum.counted ? Math.min(sum.contributors.size, SMALL_GROUP_MIN) : null,
      }));
    this.#sums.clear();
    this.#gifts.clear();
    return out;
  }
}

/**
 * An organisation's filed name when safe to keep and classify: null when empty, when it holds
 * personal contact data (address, phone, email), or when it has a person's `LAST, FIRST` shape
 * without an organisation word.
 */
export function safeOrganisationName(name: string | null): string | null {
  if (name === null) {
    return null;
  }
  const trimmed = name.trim();
  if (trimmed === '' || looksPersonal(trimmed) || looksLikePersonName(trimmed)) {
    return null;
  }
  return trimmed;
}

/** An organisation's row: its filed name to the classifier, whose code is only a proposal (R3). */
export function organisationProposal(
  classifier: StateClassifier,
  name: string | null,
  cents: number,
): string | null {
  const safe = safeOrganisationName(name);
  return safe === null
    ? null
    : classifier.classify({ kind: 'organisation', name: safe, connectedOrg: null }, null, cents)
        .code;
}
