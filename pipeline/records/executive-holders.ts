// PIPE-records-executive's holder rule (DL-S17 R1) and the step every source module ends with: the
// offices, officeholders, people and jurisdictions of the newest published `full` bundle become a
// holder index; each draft becomes a B-executive_actions row with the holder on its date, a queue
// entry where a second source names someone else, and the report's counts. No money row and no
// vote is read here; a name never links a person on its own.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import {
  BExecutiveActionSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  EXECUTIVE_ACTION_KINDS,
  IsoDateSchema,
  SourceKeySchema,
  nameKey,
  parseName,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { executiveActionKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import { appendAll } from '../lib/arrays.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import type {
  AgencyUnmatchedEntry,
  ExecutiveDraft,
  ExecutiveOutput,
  ExecutiveReport,
  ExecutiveRow,
  HolderConflictEntry,
  HolderReason,
} from './executive-types.ts';
import { HOLDER_REASONS } from './executive-types.ts';
import { FullBundleInvalidError, FullBundleMissingError } from './own-words-people.ts';

export { FullBundleInvalidError, FullBundleMissingError };

// Only the columns read here; the bundle's own schemas checked the rest when it was written.
export const HolderPersonRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  name: z.string(),
  first_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
});
export const HolderOfficeholderRowSchema = z.looseObject({
  office_key: z.string().min(1),
  person_key: SourceKeySchema,
  since: IsoDateSchema.nullable(),
  until: IsoDateSchema.nullable(),
});
export const HolderOfficeRowSchema = z.looseObject({
  source_key: z.string().min(1),
  office_type_id: z.string().min(1),
  jurisdiction_key: z.string().min(1),
});
export const HolderJurisdictionRowSchema = z.looseObject({
  source_key: z.string().min(1),
  kind: z.string().min(1),
  name: z.string(),
  state: z.string(),
});

export type HolderPersonRow = z.infer<typeof HolderPersonRowSchema>;
export type HolderOfficeholderRow = z.infer<typeof HolderOfficeholderRowSchema>;
export type HolderOfficeRow = z.infer<typeof HolderOfficeRowSchema>;
export type HolderJurisdictionRow = z.infer<typeof HolderJurisdictionRowSchema>;

/** One officeholder row of an office: who, from when, until when. */
export type HolderTerm = {
  readonly personKey: string;
  readonly since: string | null;
  readonly until: string | null;
};

/** One office of the index with the jurisdiction facts findOffices compares. */
export type HolderOffice = {
  readonly officeTypeId: string;
  readonly jurisdictionKey: string;
  /** The jurisdiction's state code (`US` for the nation); null when the bundle has no such jurisdiction. */
  readonly state: string | null;
  readonly jurisdictionKind: string | null;
  /** The jurisdiction's name key with its kind word (`County`, `city`) left out. */
  readonly placeKey: string | null;
};

export type HolderIndex = {
  readonly fullVersion: string;
  /** Publication timestamp of the full bundle this index was loaded from, when known. */
  readonly publishedAt?: string;
  readonly offices: ReadonlyMap<string, HolderOffice>;
  /** Office key to its officeholder rows, in person-key, since and until order. */
  readonly terms: ReadonlyMap<string, readonly HolderTerm[]>;
  /** Person key to the name as the bundle writes it and the person's L-name-key forms. */
  readonly people: ReadonlyMap<
    string,
    { readonly name: string; readonly nameKeys: readonly string[] }
  >;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The name key of a name as a source writes it, first and last name only (L-name-key). */
export function actorNameKey(name: string): string | null {
  const parts = parseName(name, 'first_last');
  return nameKey(parts.first, parts.last);
}

// The words a jurisdiction's name carries for its kind, left out of the place key so that
// "Collier", "Collier County" and "Collier county" compare equal. Longest first.
const PLACE_SUFFIX =
  / (city and borough|census area|municipality|borough|county|parish|city|town|village|township)$/u;
const PLACE_PREFIX = /^(city|town|village|borough|county|parish) of /u;

/** The name key of a place's name without its kind word; null when nothing is left. */
export function placeKey(name: string): string | null {
  const key = nameKey(name, null);
  if (key === null) return null;
  const bare = key.replace(PLACE_PREFIX, '').replace(PLACE_SUFFIX, '').trim();
  return bare === '' ? key : bare;
}

/** The holder index of one full bundle's rows (pure; loadHolderIndex reads the rows). */
export function buildHolderIndex(input: {
  readonly fullVersion: string;
  readonly publishedAt?: string;
  readonly people: readonly HolderPersonRow[];
  readonly officeholders: readonly HolderOfficeholderRow[];
  readonly offices: readonly HolderOfficeRow[];
  readonly jurisdictions: readonly HolderJurisdictionRow[];
}): HolderIndex {
  const jurisdictions = new Map<string, HolderJurisdictionRow>();
  for (const row of input.jurisdictions) {
    if (!jurisdictions.has(row.source_key)) jurisdictions.set(row.source_key, row);
  }
  const offices = new Map<string, HolderOffice>();
  for (const row of input.offices) {
    if (offices.has(row.source_key)) continue;
    const place = jurisdictions.get(row.jurisdiction_key);
    offices.set(row.source_key, {
      officeTypeId: row.office_type_id,
      jurisdictionKey: row.jurisdiction_key,
      state: place?.state ?? null,
      jurisdictionKind: place?.kind ?? null,
      placeKey: place === undefined ? null : placeKey(place.name),
    });
  }
  const terms = new Map<string, HolderTerm[]>();
  for (const row of input.officeholders) {
    const list = terms.get(row.office_key) ?? [];
    list.push({ personKey: row.person_key, since: row.since, until: row.until });
    terms.set(row.office_key, list);
  }
  for (const list of terms.values()) {
    list.sort(
      (a, b) =>
        byteOrder(a.personKey, b.personKey) ||
        byteOrder(a.since ?? '', b.since ?? '') ||
        byteOrder(a.until ?? '', b.until ?? ''),
    );
  }
  const people = new Map<string, { name: string; nameKeys: string[] }>();
  for (const row of input.people) {
    if (people.has(row.source_key)) continue;
    const keys = new Set<string>();
    const fromParts = nameKey(row.first_name ?? null, row.last_name ?? null);
    if (row.first_name != null && row.last_name != null && fromParts !== null) keys.add(fromParts);
    const fromName = actorNameKey(row.name);
    if (fromName !== null) keys.add(fromName);
    people.set(row.source_key, { name: row.name, nameKeys: [...keys].sort(byteOrder) });
  }
  return {
    fullVersion: input.fullVersion,
    ...(input.publishedAt === undefined ? {} : { publishedAt: input.publishedAt }),
    offices,
    terms,
    people,
  };
}

/** A manifest path resolved against its bundle folder; it never leaves `bundles/`. */
function bundleKey(version: string, path: string): string {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  if (!key.startsWith('bundles/') || key.split('/').includes('..')) {
    throw new FullBundleInvalidError('a manifest path leaves bundles/');
  }
  return key;
}

/** Every row of the manifest's files of one name, each file checked against its entry. */
async function readRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  name: 'people' | 'officeholders' | 'offices' | 'jurisdictions',
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (const entry of manifest.files.filter((file) => file.name === name)) {
    const bytes = await ctx.bucket.getBytes(bundleKey(manifest.version, entry.path));
    if (bytes === null) throw new FullBundleInvalidError(`the ${name} file is absent`);
    if (
      bytes.byteLength !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      throw new FullBundleInvalidError(`the ${name} file differs from its manifest entry`);
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * The holder index of the full bundle `bundles/index/full.json` names (PIPE-records "Outputs": the
 * newest published `full` bundle). FullBundleMissingError when the pointer is absent;
 * FullBundleInvalidError when its manifest or a file cannot be read.
 */
export async function loadHolderIndex(ctx: RunContext): Promise<HolderIndex> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) throw new FullBundleMissingError();
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null) throw new FullBundleInvalidError('the manifest is absent');
  return buildHolderIndex({
    fullVersion: manifest.version,
    publishedAt: pointer.published_at,
    people: await readRows(ctx, manifest, 'people', HolderPersonRowSchema),
    officeholders: await readRows(ctx, manifest, 'officeholders', HolderOfficeholderRowSchema),
    offices: await readRows(ctx, manifest, 'offices', HolderOfficeRowSchema),
    jurisdictions: await readRows(ctx, manifest, 'jurisdictions', HolderJurisdictionRowSchema),
  });
}

export type HolderResolution = {
  readonly personKey: string | null;
  readonly basis: 'term_dates' | 'term_dates_and_source' | null;
  readonly conflict: { readonly named: string; readonly byDates: string | null } | null;
  readonly reason: HolderReason;
};

type Detail = HolderResolution & {
  /** The one person the dates place, kept for the queue entry even when the source differs. */
  readonly byDatesKey: string | null;
};

function covers(term: HolderTerm, date: string): boolean {
  return term.since !== null && term.since <= date && (term.until === null || term.until >= date);
}

function mayCover(term: HolderTerm, date: string): boolean {
  return term.since === null && (term.until === null || term.until >= date);
}

function resolveDetail(
  index: HolderIndex,
  officeKey: string,
  date: string,
  namedActor: string | null,
): Detail {
  const terms = index.terms.get(officeKey) ?? [];
  // Rows of one person are one holder: a person whose two terms meet on a day is still one person.
  const covering = [...new Set(terms.filter((t) => covers(t, date)).map((t) => t.personKey))];
  const unknown = [...new Set(terms.filter((t) => mayCover(t, date)).map((t) => t.personKey))];
  let byDatesKey: string | null = null;
  let reason: HolderReason;
  if (covering.length > 1) {
    reason = 'several_rows';
  } else if (unknown.some((key) => !covering.includes(key))) {
    // A row with no `since` may cover the date; R1 leaves the person unset.
    reason = 'since_unknown';
  } else if (covering.length === 1) {
    reason = 'resolved';
    byDatesKey = covering[0] ?? null;
  } else {
    reason = 'no_row';
  }
  const namedKey = namedActor === null ? null : actorNameKey(namedActor);
  if (namedActor === null || namedKey === null) {
    return byDatesKey === null
      ? { personKey: null, basis: null, conflict: null, reason, byDatesKey }
      : { personKey: byDatesKey, basis: 'term_dates', conflict: null, reason, byDatesKey };
  }
  const nameKeysOf = (key: string): readonly string[] => index.people.get(key)?.nameKeys ?? [];
  if (byDatesKey !== null) {
    if (nameKeysOf(byDatesKey).includes(namedKey)) {
      return {
        personKey: byDatesKey,
        basis: 'term_dates_and_source',
        conflict: null,
        reason,
        byDatesKey,
      };
    }
    return {
      personKey: null,
      basis: null,
      conflict: { named: namedActor, byDates: index.people.get(byDatesKey)?.name ?? null },
      reason: 'named_differs',
      byDatesKey,
    };
  }
  // The dates place no one person. The source's name agrees when it is one of the people the rows
  // could place; otherwise it is a kept conflict. Either way the name links no one (R1).
  const possible = [...covering, ...unknown];
  if (possible.some((key) => nameKeysOf(key).includes(namedKey))) {
    return { personKey: null, basis: null, conflict: null, reason, byDatesKey };
  }
  return {
    personKey: null,
    basis: null,
    conflict: { named: namedActor, byDates: null },
    reason,
    byDatesKey,
  };
}

/**
 * The holder of `officeKey` on `date` by R1: the one person whose officeholder row has `since` on
 * or before the date and `until` null or on or after it. Several such people (`several_rows`), a
 * row with no `since` that may cover the date (`since_unknown`) or none (`no_row`) leave the
 * person unset. A named actor is compared by L-name-key: agreement gives `term_dates_and_source`;
 * a different name gives `named_differs` with no person and a conflict naming both. A name the
 * dates cannot be compared with (no one placed) is a conflict with `byDates` null unless it is one
 * of the people the rows could place. The dates are never adjusted.
 */
export function resolveHolder(
  index: HolderIndex,
  officeKey: string,
  date: string,
  namedActor: string | null,
): HolderResolution {
  const { personKey, basis, conflict, reason } = resolveDetail(index, officeKey, date, namedActor);
  return { personKey, basis, conflict, reason };
}

/**
 * The office keys of one type in one state (`US` for the nation), in byte order; with a
 * jurisdiction name, only those whose jurisdiction's place key equals the name's ("Collier" finds
 * "Collier County"). An office whose jurisdiction the bundle lacks matches no state.
 */
export function findOffices(
  index: HolderIndex,
  query: {
    readonly officeTypeId: string;
    readonly state: string;
    readonly jurisdictionName?: string;
    readonly jurisdictionKinds?: readonly string[];
  },
): string[] {
  const wanted =
    query.jurisdictionName === undefined ? undefined : placeKey(query.jurisdictionName);
  if (wanted === null) return [];
  const out: string[] = [];
  for (const [key, office] of index.offices) {
    if (office.officeTypeId !== query.officeTypeId || office.state !== query.state) continue;
    if (
      query.jurisdictionKinds !== undefined &&
      (office.jurisdictionKind === null ||
        !query.jurisdictionKinds.includes(office.jurisdictionKind))
    ) {
      continue;
    }
    if (wanted !== undefined && office.placeKey !== wanted) continue;
    out.push(key);
  }
  return out.sort(byteOrder);
}

// T-measures' cut: a longer value is cut at the last space at or before its (max - 1)th character
// and ends with an ellipsis (U+2026).
const ELLIPSIS = '…';

/** Control characters become spaces and runs of white space one space; the words are the source's. */
export function cleanSourceText(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code <= 0x1f || code === 0x7f ? ' ' : char;
  }
  return out.replace(/\s+/gu, ' ').trim();
}

/** `value` cut as T-measures cuts a title longer than `max` characters. */
export function cutAtSpace(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  const head = chars.slice(0, max - 1).join('');
  const space = head.lastIndexOf(' ');
  const kept = (space > 0 ? head.slice(0, space) : head).trimEnd();
  return `${kept}${ELLIPSIS}`;
}

const TITLE_MAX = 2000;
const IDENTIFIER_MAX = 80;
const ACTION_TEXT_MAX = 500;

function sourceText(value: string, max: number): string {
  return cutAtSpace(cleanSourceText(value), max);
}

function optionalText(value: string | null, max: number): string | null {
  if (value === null) return null;
  const cleaned = sourceText(value, max);
  return cleaned === '' ? null : cleaned;
}

/** A draft that cannot become a valid row; the builder counts it and writes nothing. */
export class ExecutiveDraftError extends Error {
  override readonly name = 'ExecutiveDraftError';
}

/** One draft as a B-executive_actions row with its holder; throws ExecutiveDraftError when it is not valid. */
export function rowFromDraft(
  index: HolderIndex,
  draft: ExecutiveDraft,
  checkedAt: string,
): { row: ExecutiveRow; reason: HolderReason; conflict: HolderConflictEntry | null } {
  let key: string;
  try {
    key = executiveActionKey({ scope: draft.scope, kind: draft.kind, ref: draft.ref });
  } catch {
    throw new ExecutiveDraftError('the draft has no valid key');
  }
  const holder = resolveDetail(index, draft.officeKey, draft.date, draft.namedActor);
  const candidate = {
    key,
    kind: draft.kind,
    scope: draft.scope,
    office_key: draft.officeKey,
    person_key: holder.personKey,
    holder_basis: holder.basis,
    holder_conflict: holder.conflict !== null,
    measure_key: draft.measureKey,
    identifier: optionalText(draft.identifier, IDENTIFIER_MAX),
    title: sourceText(draft.title, TITLE_MAX),
    action_date: draft.date,
    action_text: sourceText(draft.actionText, ACTION_TEXT_MAX),
    number: draft.number === null ? null : cleanSourceText(draft.number) || null,
    agreement_model: draft.agreementModel,
    source_url: draft.sourceUrl,
    document_url: draft.documentUrl,
    checked_at: checkedAt,
  };
  const parsed = BExecutiveActionSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ExecutiveDraftError('the draft is not a valid executive action row');
  }
  const conflict: HolderConflictEntry | null =
    holder.conflict === null
      ? null
      : {
          key,
          kind: draft.kind,
          office_key: draft.officeKey,
          action_date: draft.date,
          named: cutAtSpace(cleanSourceText(holder.conflict.named), 200),
          by_dates:
            holder.conflict.byDates === null ? null : cutAtSpace(holder.conflict.byDates, 200),
          by_dates_person_key: holder.byDatesKey,
        };
  return { row: parsed.data, reason: holder.reason, conflict };
}

function countsOf<K extends string>(keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = 0;
  return out;
}

function sortedCounters(counters: ReadonlyMap<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...counters.keys()].sort(byteOrder)) out[key] = counters.get(key) ?? 0;
  return out;
}

function compareConflicts(a: HolderConflictEntry, b: HolderConflictEntry): number {
  return byteOrder(a.key, b.key);
}

function compareAgencies(a: AgencyUnmatchedEntry, b: AgencyUnmatchedEntry): number {
  return (
    byteOrder(a.state, b.state) || byteOrder(a.agency, b.agency) || byteOrder(a.reason, b.reason)
  );
}

/**
 * Every draft of one scope as rows, sorted by key, with the holder conflicts queue and the report.
 * A draft of another scope is an error; a draft that is not a valid row is counted `invalid_row`
 * and a later draft with a key already written is counted `duplicate_key`, neither written.
 * `dropped` holds the module's own counters (an unknown action text, a refused host), and
 * `agenciesUnmatched` its unmatched agencies.
 */
export function buildExecutiveOutput(
  index: HolderIndex,
  input: {
    readonly scope: string;
    readonly drafts: Iterable<ExecutiveDraft>;
    readonly checkedAt: string;
    readonly dropped?: Readonly<Record<string, number>>;
    readonly agenciesUnmatched?: readonly AgencyUnmatchedEntry[];
  },
): ExecutiveOutput {
  const rows = new Map<string, ExecutiveRow>();
  const reasons = new Map<string, HolderReason>();
  const conflicts: HolderConflictEntry[] = [];
  const singleSource = new Set<string>();
  const dropped = new Map<string, number>(Object.entries(input.dropped ?? {}));
  const bump = (name: string): void => {
    dropped.set(name, (dropped.get(name) ?? 0) + 1);
  };
  for (const draft of input.drafts) {
    if (draft.scope !== input.scope) {
      throw new ExecutiveDraftError('a draft of another scope');
    }
    let built: ReturnType<typeof rowFromDraft>;
    try {
      built = rowFromDraft(index, draft, input.checkedAt);
    } catch (error) {
      if (error instanceof ExecutiveDraftError) {
        bump('invalid_row');
        continue;
      }
      throw error;
    }
    if (rows.has(built.row.key)) {
      bump('duplicate_key');
      continue;
    }
    rows.set(built.row.key, built.row);
    reasons.set(built.row.key, built.reason);
    if (built.conflict !== null) conflicts.push(built.conflict);
    if (draft.namedActor === null) singleSource.add(built.row.key);
  }
  const sorted = [...rows.values()].sort((a, b) => byteOrder(a.key, b.key));
  const agencies = [...(input.agenciesUnmatched ?? [])].sort(compareAgencies);
  const holder = countsOf(HOLDER_REASONS);
  for (const reason of reasons.values()) holder[reason] += 1;
  const report = reportOf(input.scope, sorted, {
    holder,
    singleSource: singleSource.size,
    agencies: agencies.length,
    dropped,
  });
  return {
    rows: sorted,
    queues: { holderConflicts: conflicts.sort(compareConflicts), agenciesUnmatched: agencies },
    report,
  };
}

function reportOf(
  scope: string,
  rows: readonly ExecutiveRow[],
  parts: {
    holder: Readonly<Record<HolderReason, number>>;
    singleSource: number;
    agencies: number;
    dropped: ReadonlyMap<string, number>;
  },
): ExecutiveReport {
  const byKind = countsOf(EXECUTIVE_ACTION_KINDS);
  for (const row of rows) byKind[row.kind] += 1;
  const holder = countsOf(HOLDER_REASONS);
  for (const reason of HOLDER_REASONS) holder[reason] = parts.holder[reason];
  return {
    scope,
    rows: rows.length,
    by_kind: byKind,
    holder,
    single_source: parts.singleSource,
    source_agreed: rows.filter((row) => row.holder_basis === 'term_dates_and_source').length,
    holder_conflicts: rows.filter((row) => row.holder_conflict).length,
    agencies_unmatched: parts.agencies,
    dropped: sortedCounters(parts.dropped),
  };
}

/**
 * The outputs of several modules for one scope as one (a state's governors, sheriffs and mayors):
 * rows by key, the queues joined and the counts summed. Two outputs that share a key are an error:
 * each module writes kinds no other writes.
 */
export function mergeExecutiveOutputs(
  scope: string,
  outputs: readonly ExecutiveOutput[],
): ExecutiveOutput {
  const rows = new Map<string, ExecutiveRow>();
  const conflicts: HolderConflictEntry[] = [];
  const agencies: AgencyUnmatchedEntry[] = [];
  const dropped = new Map<string, number>();
  const holder = countsOf(HOLDER_REASONS);
  let singleSource = 0;
  for (const output of outputs) {
    if (output.report.scope !== scope) {
      throw new ExecutiveDraftError('an output of another scope');
    }
    for (const row of output.rows) {
      if (rows.has(row.key)) {
        throw new ExecutiveDraftError('two outputs share an executive action key');
      }
      rows.set(row.key, row);
    }
    appendAll(conflicts, output.queues.holderConflicts);
    appendAll(agencies, output.queues.agenciesUnmatched);
    for (const [name, count] of Object.entries(output.report.dropped)) {
      dropped.set(name, (dropped.get(name) ?? 0) + count);
    }
    for (const reason of HOLDER_REASONS) holder[reason] += output.report.holder[reason];
    singleSource += output.report.single_source;
  }
  const sorted = [...rows.values()].sort((a, b) => byteOrder(a.key, b.key));
  return {
    rows: sorted,
    queues: {
      holderConflicts: conflicts.sort(compareConflicts),
      agenciesUnmatched: agencies.sort(compareAgencies),
    },
    report: reportOf(scope, sorted, { holder, singleSource, agencies: agencies.length, dropped }),
  };
}
