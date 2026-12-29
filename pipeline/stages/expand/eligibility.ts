// An office's eligibility list (PIPE-expand step 2, B-offices): the template entry's own
// eligibility and job restrictions, with the state's common rules for kinds the entry does not
// set — and for `other`, keeping every shared rule unless an entry item matches its quote or value
// or marks `replaces_common`. Pure; imports nothing from the stage module.
import { EligibilityItemSchema } from '@citizenrun/shared';
import type { EligibilityItem } from '@citizenrun/shared';
import { citedConfidence } from '../../templates/output.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { TemplateEligibility } from '../../templates/schema.ts';

/** A template eligibility item with the grounding mark stage 3 gave its quote (PIPE-templates step 5). */
export type GroundedEligibility = TemplateEligibility & { readonly grounded: boolean };

/** The most items one office's merged list may hold (B-offices). */
export const MAX_ELIGIBILITY_ITEMS = 30;

const KIND_ORDER: readonly EligibilityItem['kind'][] = [
  'min_age',
  'residency',
  'registered_voter',
  'party_member',
  'outside_employment_ban',
  'resign_to_run',
  'other',
];

/** A merged list above the B-offices maximum; the state fails stage 4 and keeps its last good output. */
export class EligibilityTooLongError extends Error {
  override readonly name = 'EligibilityTooLongError';
  readonly officeKey: string;

  constructor(officeKey: string, count: number) {
    super(
      `the eligibility of office ${officeKey} has ${String(count)} items, more than ${String(MAX_ELIGIBILITY_ITEMS)}`,
    );
    this.officeKey = officeKey;
  }
}

function toItem(item: GroundedEligibility): EligibilityItem {
  return EligibilityItemSchema.parse({
    kind: item.kind,
    value: item.value,
    quote: item.quote,
    source_url: item.source_url,
    // One grounded source is medium (PIPE-templates step 3).
    confidence: item.grounded ? 'medium' : 'low',
  });
}

/**
 * The office's eligibility: entry items, common items for kinds the entry does not set (and for
 * `other`, every common item unless an entry or job-restriction `other` item has the same quote or
 * value, or explicitly sets `replaces_common`), then job restrictions, ordered by kind (min_age,
 * residency, registered_voter, party_member, outside_employment_ban, resign_to_run, other), entry
 * before common within a kind. Throws EligibilityTooLongError above 30 items. Pure.
 */
export function mergeEligibility(input: {
  entry: readonly GroundedEligibility[];
  jobRestrictions: readonly GroundedEligibility[];
  common: readonly GroundedEligibility[];
  officeKey: string;
}): EligibilityItem[] {
  const own = [...input.entry, ...input.jobRestrictions];
  const entryKinds = new Set(own.map((item) => item.kind));
  const ownOther = own.filter((item) => item.kind === 'other');
  const replacesAllCommonOther = ownOther.some((item) => item.replaces_common === true);
  const replacedCommonOtherKeys = new Set<string>(
    ownOther.flatMap((item) => (Array.isArray(item.replaces_common) ? item.replaces_common : [])),
  );
  const ownOtherQuotes = new Set(ownOther.map((item) => item.quote));
  const ownOtherValues = new Set(ownOther.map((item) => item.value));

  const keepCommon = (item: GroundedEligibility): boolean => {
    if (item.kind !== 'other') {
      return !entryKinds.has(item.kind);
    }
    if (replacesAllCommonOther) {
      return false;
    }
    if (ownOtherQuotes.has(item.quote) || ownOtherValues.has(item.value)) {
      return false;
    }
    if (replacedCommonOtherKeys.has(item.value) || replacedCommonOtherKeys.has(item.citation)) {
      return false;
    }
    return true;
  };

  const merged = [...input.entry, ...input.common.filter(keepCommon), ...input.jobRestrictions];
  if (merged.length > MAX_ELIGIBILITY_ITEMS) {
    throw new EligibilityTooLongError(input.officeKey, merged.length);
  }
  // Array.prototype.sort is stable: the order above holds within a kind.
  return merged
    .map((item, index) => ({ item, index, rank: KIND_ORDER.indexOf(item.kind) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => toItem(item));
}

/** The items of a template list with their grounding marks, read at `<path>.<index>`. */
export function groundedItems(
  out: TemplateOutput,
  path: string,
  items: readonly TemplateEligibility[],
): GroundedEligibility[] {
  return items.map((item, index) => ({
    ...item,
    grounded: citedConfidence(out, `${path}.${String(index)}`) === 'medium',
  }));
}

/**
 * The merged eligibility of one office made from a template entry at `path`, or null when neither
 * the entry nor the state's common list defines any rules (so the app displays "not known" rather
 * than a blank card).
 */
export function entryEligibility(
  out: TemplateOutput,
  entry: {
    readonly eligibility: readonly TemplateEligibility[];
    readonly job_restrictions: readonly TemplateEligibility[];
  },
  path: string,
  officeKey: string,
): EligibilityItem[] | null {
  const merged = mergeEligibility({
    entry: groundedItems(out, `${path}.eligibility`, entry.eligibility),
    jobRestrictions: groundedItems(out, `${path}.job_restrictions`, entry.job_restrictions),
    common: groundedItems(out, 'eligibility_common', out.template.eligibility_common),
    officeKey,
  });
  return merged.length === 0 ? null : merged;
}

/**
 * A legislative office's eligibility from its chamber entry (stage 2, PIPE-known-bodies step 3):
 * null without a template or a chamber entry of that office type, as for congressional offices.
 */
export function chamberEligibility(
  out: TemplateOutput | null,
  officeTypeId: string,
  officeKey: string,
): EligibilityItem[] | null {
  if (out === null) {
    return null;
  }
  const index = out.template.legislature.findIndex((entry) => entry.office_type === officeTypeId);
  const chamber = out.template.legislature[index];
  return chamber === undefined
    ? null
    : entryEligibility(out, chamber, `legislature.${String(index)}`, officeKey);
}
