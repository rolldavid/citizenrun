import { z } from 'zod';
import { IsoDateSchema } from '../bundle/value-shapes.ts';
import { fieldFamily, isStoredPastTarget } from '../freshness/targets.ts';
import type { FreshnessContext, FreshnessFamily } from '../freshness/targets.ts';
import { sendableAddress } from '../schemas/source-address.ts';

// L-party-label (D-944): the one pure function that turns a person's (or a candidacy's) party key
// and an office's `partisan` into the label every holder and candidate shape carries. It reads no
// clock: `now` is an argument.

export const PARTY_LABEL_KINDS = ['party', 'independent', 'nonpartisan', 'unknown'] as const;
export const PartyLabelKindSchema = z.enum(PARTY_LABEL_KINDS);
export type PartyLabelKind = z.infer<typeof PartyLabelKindSchema>;

/** The party key every source's "independent", "unaffiliated" or "no party preference" normalises to (PC-05). */
export const INDEPENDENT_PARTY_KEY = 'independent';

/** One party line of a fusion candidate on the official list. */
export const PartyLineSchema = z.object({ key: z.string(), name: z.string() });
export type PartyLine = z.infer<typeof PartyLineSchema>;

/** A holder's or candidate's party in an office's context, or a person's own (PartyLabel, D-944). */
export const PartyLabelSchema = z
  .object({
    kind: PartyLabelKindSchema,
    key: z.string().nullable(),
    name: z.string().nullable(),
    lines: z.array(PartyLineSchema),
    sourceUrl: z.string().nullable(),
    asOf: IsoDateSchema.nullable(),
    stale: z.boolean(),
    conflict: z.boolean(),
  })
  .refine(
    (label) =>
      label.kind === 'party'
        ? label.key !== null
        : label.key === null && label.name === null && label.lines.length === 0,
    'a party label carries its key; no other label carries a key, a name or lines',
  )
  .meta({ id: 'PartyLabel' });
export type PartyLabel = z.infer<typeof PartyLabelSchema>;

/** Where a value was read: a field_meta entry's source and check time, and whether another source disagrees. */
export type PartyProof = {
  readonly sourceUrl: string | null;
  readonly checkedAt: string | null; // ISO 8601 UTC instant
  readonly conflict: boolean;
  /** The check time is always the last one, so its age gets no allowance (D-1119). */
  readonly lastChecked?: boolean;
};

export type PartyLabelInput = {
  /** The person's (or candidacy's) party key (PC-05); null when no source states one. */
  readonly partyKey: string | null;
  /** The office's `partisan`; undefined without an office in context (a person's own label). */
  readonly officePartisan: boolean | null | undefined;
  /** A fusion candidate's party keys on the official list, main line first (the earliest filed first). */
  readonly lines?: readonly string[];
  /** The display name of each party key (`parties.name`). */
  readonly names: ReadonlyMap<string, string>;
  /** The proof of the party key: `people.field_meta.party`, or a candidacy's source. */
  readonly proof: PartyProof;
  /** The proof of the office's `partisan` (its `field_meta.partisan`), shown on a nonpartisan label. */
  readonly officeProof?: PartyProof | null;
  readonly now: Date;
};

/** No filing window or session decides the target of a party or of an office's partisan proof. */
const NO_CONTEXT: FreshnessContext = { windowOpen: false, inSession: null };
const PARTY_FAMILY: FreshnessFamily = fieldFamily('people', 'party');
const PARTISAN_FAMILY: FreshnessFamily = fieldFamily('offices', 'partisan');

function sourced(
  proof: PartyProof | null | undefined,
  family: FreshnessFamily,
  now: Date,
): Pick<PartyLabel, 'sourceUrl' | 'asOf' | 'stale' | 'conflict'> {
  const checkedAt = proof?.checkedAt ?? null;
  const context = { ...NO_CONTEXT, lastChecked: proof?.lastChecked ?? false };
  return {
    sourceUrl: sendableAddress(proof?.sourceUrl ?? null),
    // checkedAt is an ISO instant in UTC, so its first ten characters are its UTC date.
    asOf: checkedAt === null ? null : checkedAt.slice(0, 10),
    stale: checkedAt === null ? false : isStoredPastTarget(family, checkedAt, now, context),
    conflict: proof?.conflict ?? false,
  };
}

/** The named lines of a fusion candidate, in order and once each; [] unless two or more are named. */
function fusionLines(
  keys: readonly string[] | undefined,
  names: ReadonlyMap<string, string>,
): PartyLine[] {
  const lines: PartyLine[] = [];
  for (const key of keys ?? []) {
    const name = names.get(key);
    // A line whose name no source gives is left out rather than named by judgement (never invent data).
    if (name !== undefined && !lines.some((line) => line.key === key)) {
      lines.push({ key, name });
    }
  }
  return lines.length >= 2 ? lines : [];
}

/**
 * The PartyLabel (L-party-label): with an office in context, `partisan === false` gives
 * `nonpartisan` with the office's proof whatever the key; otherwise the key `independent` gives
 * `independent`, any other key `party` with its name and lines, and null `unknown`. Without an
 * office (`officePartisan` undefined) the label is never `nonpartisan`.
 */
export function toPartyLabel(input: PartyLabelInput): PartyLabel {
  const { partyKey, names, now } = input;
  if (input.officePartisan === false) {
    return {
      kind: 'nonpartisan',
      key: null,
      name: null,
      lines: [],
      ...sourced(input.officeProof, PARTISAN_FAMILY, now),
      conflict: false,
    };
  }
  if (partyKey === null) {
    return {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    };
  }
  if (partyKey === INDEPENDENT_PARTY_KEY) {
    return {
      kind: 'independent',
      key: null,
      name: null,
      lines: [],
      ...sourced(input.proof, PARTY_FAMILY, now),
    };
  }
  return {
    kind: 'party',
    key: partyKey,
    name: names.get(partyKey) ?? null,
    lines: fusionLines(input.lines, names),
    ...sourced(input.proof, PARTY_FAMILY, now),
  };
}
