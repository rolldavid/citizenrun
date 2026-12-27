import { FieldMetaRowSchema } from '../bundle/common.ts';
import { checkCadenceOf } from '../freshness/cadence.ts';
import { fieldFamily, isStoredPastTarget } from '../freshness/targets.ts';
import type { FreshnessContext, FreshnessFamily, FreshnessTable } from '../freshness/targets.ts';
import type { FieldMeta, NameProof } from './common.ts';
import { sendableAddress } from './source-address.ts';

// The one mapper from a stored field_meta entry to the wire FieldMeta (D-439): no other code
// reads the jsonb keys. `asOf` and `stale` are computed at read time and never stored (D-945).

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What decides whether a value is past its family's target at read time (PIPE-freshness). */
export type FieldMetaOptions = {
  /** The field's family, from `fieldFamily(table, column)`. */
  family: FreshnessFamily;
  now: Date;
  /** A filing window of the field's state is open (the office's filingStatus is `open`). */
  windowOpen?: boolean;
  /** For a result: the result is certified. */
  certified?: boolean;
  /** For a result: the election's date, `YYYY-MM-DD`. */
  electionDate?: string;
  /** The value's row is always stored with its last check, so its age gets no allowance (D-1119). */
  lastChecked?: boolean;
};

function contextOf(opts: FieldMetaOptions): FreshnessContext {
  // No stage writes the chambers in session yet, so `inSession` is null (PIPE-freshness).
  return {
    windowOpen: opts.windowOpen ?? false,
    inSession: null,
    ...(opts.certified === undefined ? {} : { certified: opts.certified }),
    ...(opts.electionDate === undefined ? {} : { electionDate: opts.electionDate }),
    ...(opts.lastChecked === undefined ? {} : { lastChecked: opts.lastChecked }),
  };
}

/** The as-of date and the past-target mark of a value checked at `checkedAt` (D-943 item 3, D-945). */
export function freshnessOf(
  checkedAt: string,
  opts: FieldMetaOptions,
): Pick<FieldMeta, 'asOf' | 'stale'> {
  return {
    // checkedAt is an ISO instant in UTC, so its first ten characters are its UTC date.
    asOf: checkedAt.slice(0, 10),
    stale: isStoredPastTarget(opts.family, checkedAt, opts.now, contextOf(opts)),
  };
}

/** The address of a stored source as an entry sends it, with the mark of one that is kept back. */
export function addressOf(stored: string | null): Pick<FieldMeta, 'sourceUrl' | 'sourceWithheld'> {
  const sourceUrl = sendableAddress(stored);
  return sourceUrl === null && stored !== null
    ? { sourceUrl, sourceWithheld: true }
    : { sourceUrl };
}

/**
 * FieldMeta from one stored field_meta entry; null when it does not parse as FieldMetaRow. An address
 * that holds personal data is not sent, which the entry says: the value is as sure as it was.
 */
export function toFieldMeta(row: unknown, opts: FieldMetaOptions): FieldMeta | null {
  const parsed = FieldMetaRowSchema.safeParse(row);
  if (!parsed.success) {
    return null;
  }
  const stored = parsed.data;
  const freshness = freshnessOf(stored.checked_at, opts);
  // With two sources in the proof the word would read as said of both. A low confidence may be of a
  // quote no check has found, which is stored with the time the data was built.
  const cadence =
    freshness.stale ||
    stored.confidence === 'low' ||
    stored.second_source_url !== undefined ||
    stored.conflict !== undefined
      ? null
      : checkCadenceOf(stored.source_url, stored.checked_at, opts.now);
  // population_source and population_year are not sent (D-439); a conflict's quote is not sent (D-944).
  return {
    ...addressOf(stored.source_url),
    quote: stored.quote,
    confidence: stored.confidence,
    checkedAt: stored.checked_at,
    ruleCitation: stored.rule_citation ?? null, // an absent optional key is a citation not stated
    ...freshness,
    secondSourceUrl: sendableAddress(stored.second_source_url ?? null),
    conflict:
      stored.conflict === undefined || stored.conflict.length === 0
        ? null
        : stored.conflict.map((item) => ({
            value: item.value,
            ...addressOf(item.source_url),
            checkedAt: item.checked_at,
          })),
    // The rule and the number of its inputs; the key is absent when the stored row has no mark (D-942 O-A).
    ...(stored.derived === undefined
      ? {}
      : { derived: { rule: stored.derived.rule, inputCount: stored.derived.inputs.length } }),
    ...(cadence === null ? {} : { cadence }),
  };
}

/**
 * The proof of a holder's name from the entry of the person (D-1140): the page, the day, the
 * confidence, the rule that worked it out and whether another source differs, each named here, so
 * the quotes and whoever the other source names stay behind.
 */
export function nameProofOf(
  meta: FieldMeta,
  listDay: Pick<NameProof, 'statedOn' | 'statedBy'> = { statedOn: null, statedBy: null },
): NameProof {
  return {
    sourceUrl: meta.sourceUrl,
    confidence: meta.confidence,
    checkedAt: meta.checkedAt,
    stale: meta.stale,
    derivedRule: meta.derived?.rule ?? null,
    sourceWithheld: meta.sourceWithheld === true,
    disputed: meta.conflict !== null,
    cadence: meta.cadence ?? null,
    statedOn: listDay.statedOn,
    statedBy: listDay.statedBy,
  };
}

/** The day of the list a holder's stored proof stands on; both null where the proof has none or does not parse. */
export function listDayOf(stored: unknown): Pick<NameProof, 'statedOn' | 'statedBy'> {
  const parsed = FieldMetaRowSchema.safeParse(stored);
  return {
    statedOn: parsed.data?.stated_on ?? null,
    statedBy: parsed.data?.stated_by ?? null,
  };
}

/** What fieldMetaEntries needs beside the stored map: the entity's table and the read's context. */
export type FieldMetaEntriesOptions = {
  table: FreshnessTable;
  now: Date;
  windowOpen?: boolean;
};

/**
 * The fieldMeta entries of one entity: one per pair whose value is not null and whose stored entry
 * parses, each with the family `fieldFamily(table, storedKey)`. `invalid` names the stored keys
 * that did not parse.
 */
export function fieldMetaEntries<K extends string>(
  stored: unknown,
  pairs: ReadonlyArray<readonly [wireKey: K, storedKey: string, value: unknown]>,
  opts: FieldMetaEntriesOptions,
): { entries: Partial<Record<K, FieldMeta>>; invalid: string[] } {
  const entries: Partial<Record<K, FieldMeta>> = {};
  const invalid: string[] = [];
  if (!isRecord(stored)) {
    return { entries, invalid };
  }
  for (const [wireKey, storedKey, value] of pairs) {
    // A null value has no entry, even when one is stored.
    if (value === null || value === undefined || !Object.hasOwn(stored, storedKey)) {
      continue;
    }
    const meta = toFieldMeta(stored[storedKey], {
      family: fieldFamily(opts.table, storedKey),
      now: opts.now,
      ...(opts.windowOpen === undefined ? {} : { windowOpen: opts.windowOpen }),
    });
    if (meta === null) {
      invalid.push(storedKey);
    } else {
      entries[wireKey] = meta;
    }
  }
  return { entries, invalid };
}
