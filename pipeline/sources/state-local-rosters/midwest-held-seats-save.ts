// Permanent private-bucket empty-seat loader for verified local officeholders in Ohio, Illinois,
// and Minnesota (`midwest-held-seats-save`).
//
// Reads ONLY from the private data bucket (`ctx.bucket`, either via the owner-saves index JSON
// projections or an explicit private bucket object key). NEVER commits or loads any CSV or
// personal names from the public repository.
//
// Strict guardrails:
// 1. Loads ONLY rows explicitly marked `load = yes` (ignores `no`, blank, or any other value).
// 2. Fills ONLY empty seats — never overwrites or duplicates an existing confirmed officeholder
//    from live readers, directories, or certified election results.
// 3. Requires a verified `https://` `source_url`, valid ISO `read_on` / `checked_at`, and
//    official proof metadata; strips all PII/contact fields and rejects contact-like strings.
// 4. Applies statutory term ends:
//    - Ohio trustees, mayors, and council of 2023 -> 2027-12-31
//    - Ohio trustees, mayors, and council of 2025 -> 2029-12-31
//    - Ohio fiscal officers of 2023 -> 2028-03-31
//    - Illinois April 2023 winners -> 2027-05-01 (spring 2027 handover)
//    - Interest statements / candidate filings -> end on the office's next election date (never
//      fabricating a multi-year term)
//    - Minnesota entries without a term -> keep `termEnd: null`
// 5. Degrades cleanly when no private bucket object is uploaded yet (returning empty holdings and
//    structured counts with zero errors).
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { SafeUrlSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import type { BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import type { RosterHolding } from '../../stages/s09-local.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import { hasUnsafeComma, holderName, words } from './types.ts';

export type HeldEmptySeatsState = 'OH' | 'IL' | 'MN';

export type HeldEmptySeatsStateConfig = {
  readonly state: HeldEmptySeatsState;
  readonly itemId: string;
  readonly folder: string;
  readonly filePrefix: string;
  readonly defaultBucketKey: string;
};

export const HELD_EMPTY_SEATS_CONFIG: Readonly<
  Record<HeldEmptySeatsState, HeldEmptySeatsStateConfig>
> = Object.freeze({
  OH: {
    state: 'OH',
    itemId: 'oh-held-empty-seats',
    folder: 'oh-held-seats',
    filePrefix: 'held-seats-oh',
    defaultBucketKey: 'owner-saves/oh-held-seats/latest.json',
  },
  IL: {
    state: 'IL',
    itemId: 'il-held-empty-seats',
    folder: 'il-held-seats',
    filePrefix: 'held-seats-il',
    defaultBucketKey: 'owner-saves/il-held-seats/latest.json',
  },
  MN: {
    state: 'MN',
    itemId: 'mn-held-empty-seats',
    folder: 'mn-held-seats',
    filePrefix: 'held-seats-mn',
    defaultBucketKey: 'owner-saves/mn-held-seats/latest.json',
  },
});

export const HELD_EMPTY_SEATS_MAX_BYTES = 20_000_000;

export const HeldEvidenceKindSchema = z.enum([
  'election_results',
  'county_list',
  'official_roster',
  'interest_statement',
]);
export type HeldEvidenceKind = z.infer<typeof HeldEvidenceKindSchema>;

const IsoDateSchema = z.iso.date();
const IsoDateTimeSchema = z.iso.datetime();

const HttpsSourceUrlSchema = SafeUrlSchema.refine((u) => {
  try {
    return new URL(u).protocol === 'https:';
  } catch {
    return false;
  }
}, 'source_url must use https');

const ContactFreeTextSchema = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => !/[<>@]|https?:|www\./iu.test(text) && !looksPersonal(text), 'contact text');

/** Contact-free schema for one verified held-seat entry stored in the private bucket projection. */
export const HeldEmptySeatEntrySchema = z.strictObject({
  load: z.literal('yes'),
  state: z.enum(['OH', 'IL', 'MN']),
  office_slug: z.string().regex(/^(?:oh|il|mn)-[a-z0-9][a-z0-9-]{2,140}$/u),
  name: ContactFreeTextSchema(120).refine((text) => !/\d/u.test(text), 'digits in name'),
  source_url: HttpsSourceUrlSchema,
  read_on: IsoDateSchema,
  checked_at: IsoDateTimeSchema,
  evidence_kind: HeldEvidenceKindSchema,
  office_kind: z.string().max(80).nullable(),
  election_year: z.number().int().min(2018).max(2035).nullable(),
  term_end: IsoDateSchema.nullable(),
  next_election: IsoDateSchema.nullable(),
  source_note: ContactFreeTextSchema(240),
});
export type HeldEmptySeatEntry = z.infer<typeof HeldEmptySeatEntrySchema>;

export const HeldEmptySeatsProjectionSchema = z.strictObject({
  version: z.literal(1),
  state: z.enum(['OH', 'IL', 'MN']),
  captured_at: IsoDateTimeSchema,
  entries: z.array(HeldEmptySeatEntrySchema).max(25_000),
});
export type HeldEmptySeatsProjection = z.infer<typeof HeldEmptySeatsProjectionSchema>;

/** Whitelisted raw row shape accepted from a private CSV or JSON table (extra PII columns are ignored). */
export type RawHeldEmptySeatRow = {
  readonly load?: string | null | undefined;
  readonly state?: string | null | undefined;
  readonly office_slug?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly read_on?: string | null | undefined;
  readonly checked_at?: string | null | undefined;
  readonly evidence_kind?: string | null | undefined;
  readonly source_kind?: string | null | undefined;
  readonly office_kind?: string | null | undefined;
  readonly election_year?: string | number | null | undefined;
  readonly vote_date?: string | null | undefined;
  readonly term_end?: string | null | undefined;
  readonly next_election?: string | null | undefined;
  readonly source_note?: string | null | undefined;
  readonly source_title?: string | null | undefined;
  readonly quote?: string | null | undefined;
};

const CONTACT_RE =
  /[\w.+-]+@[\w-]+\.[\w.-]*\w|\(?[2-9]\d{2}\)?[\s.-/]{1,2}\d{3}[\s.-]\d{4}|\bP\.?\s*O\.?\s*Box\s+\w+/iu;

function normalizeDateCell(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = words(raw);
  if (trimmed === '') return null;
  if (/^20\d{2}-\d{2}-\d{2}$/u.test(trimmed)) {
    return IsoDateSchema.safeParse(trimmed).success ? trimmed : null;
  }
  const isoPrefix = /^(20\d{2}-\d{2}-\d{2})T/u.exec(trimmed)?.[1];
  if (isoPrefix !== undefined && IsoDateSchema.safeParse(isoPrefix).success) {
    return isoPrefix;
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(trimmed);
  if (us?.[1] && us[2] && us[3]) {
    const iso = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function normalizeDateTimeCell(
  checkedAtRaw: string | null | undefined,
  readOn: string,
): string | null {
  const trimmed = words(checkedAtRaw ?? '');
  if (trimmed === '') {
    return `${readOn}T00:00:00.000Z`;
  }
  if (IsoDateTimeSchema.safeParse(trimmed).success) {
    return trimmed;
  }
  const asDate = normalizeDateCell(trimmed);
  return asDate !== null ? `${asDate}T00:00:00.000Z` : null;
}

function normalizeEvidenceKind(raw: string | null | undefined): HeldEvidenceKind {
  const lower = words(raw ?? '').toLowerCase();
  if (
    lower === 'interest_statement' ||
    /\b(?:interest|economic\s+interest|sei|filing|filed)\b/u.test(lower)
  ) {
    return 'interest_statement';
  }
  if (lower === 'county_list' || /\b(?:county\s+list|county\s+directory)\b/u.test(lower)) {
    return 'county_list';
  }
  if (lower === 'official_roster' || /\b(?:roster|directory|officials)\b/u.test(lower)) {
    return 'official_roster';
  }
  return 'election_results';
}

function parseElectionYear(
  rawYear: string | number | null | undefined,
  voteDate: string | null,
): number | null {
  if (
    typeof rawYear === 'number' &&
    Number.isInteger(rawYear) &&
    rawYear >= 2018 &&
    rawYear <= 2035
  ) {
    return rawYear;
  }
  const str = words(String(rawYear ?? ''));
  const m = /\b(20[1-3]\d)\b/u.exec(str);
  if (m?.[1] !== undefined) return Number(m[1]);
  if (voteDate !== null) {
    const y = Number(voteDate.slice(0, 4));
    if (Number.isInteger(y) && y >= 2018 && y <= 2035) return y;
  }
  return null;
}

/**
 * Computes the statutory term end date for a verified held-seat entry:
 * - Interest statements: show who filed, not a multi-year term -> end on `nextElection` (or null).
 * - Ohio 2023 fiscal officers -> `2028-03-31`.
 * - Ohio 2023 trustees, mayors, and council -> `2027-12-31`.
 * - Ohio 2025 trustees, mayors, and council -> `2029-12-31`.
 * - Illinois April 2023 winners -> `2027-05-01` (spring 2027 handover).
 * - Minnesota entries without an explicit term -> `null`.
 */
export function computeHeldSeatTermEnd(input: {
  readonly state: HeldEmptySeatsState;
  readonly officeSlug: string;
  readonly officeKind: string | null;
  readonly evidenceKind: HeldEvidenceKind;
  readonly electionYear: number | null;
  readonly voteDate: string | null;
  readonly explicitTermEnd: string | null;
  readonly nextElection: string | null;
}): string | null {
  if (input.evidenceKind === 'interest_statement') {
    return input.nextElection;
  }
  if (input.explicitTermEnd !== null) {
    return input.explicitTermEnd;
  }

  const descriptor = `${input.officeSlug} ${input.officeKind ?? ''}`.toLowerCase();

  if (input.state === 'OH') {
    const isFiscalOfficer = /\bfiscal[-_\s]*officer\b/u.test(descriptor);
    const isTrusteeMayorCouncil =
      /\b(?:trustee|township[-_\s]*board|mayor|council|alderman|village[-_\s]*council|city[-_\s]*council)\b/u.test(
        descriptor,
      );
    if (isFiscalOfficer && input.electionYear === 2023) {
      return '2028-03-31';
    }
    if (isTrusteeMayorCouncil && input.electionYear === 2023) {
      return '2027-12-31';
    }
    if (isTrusteeMayorCouncil && input.electionYear === 2025) {
      return '2029-12-31';
    }
    return null;
  }

  if (input.state === 'IL') {
    const isApril2023 =
      (input.voteDate !== null && input.voteDate.startsWith('2023-04-')) ||
      input.electionYear === 2023;
    if (isApril2023) {
      return '2027-05-01';
    }
    return null;
  }

  // Minnesota names carrying no explicit term stay null (never fabricate a term end).
  return null;
}

export type SanitizeHeldRowOutcome =
  | { readonly status: 'accepted'; readonly entry: HeldEmptySeatEntry }
  | { readonly status: 'skipped_load_no' }
  | { readonly status: 'skipped_invalid'; readonly reason: string };

/**
 * Validates and sanitizes a single raw row into a contact-free `HeldEmptySeatEntry`.
 * Rejects any row where `load !== 'yes'`, strips/blocks PII, requires `https://` `source_url`
 * and valid `read_on`/`checked_at`, and computes statutory term ends.
 */
export function sanitizeHeldEmptySeatRow(
  raw: RawHeldEmptySeatRow,
  opts: { readonly today: string; readonly expectedState?: HeldEmptySeatsState },
): SanitizeHeldRowOutcome {
  const loadFlag = words(raw.load ?? '').toLowerCase();
  if (loadFlag !== 'yes') {
    return { status: 'skipped_load_no' };
  }

  const officeSlug = words(raw.office_slug ?? '').toLowerCase();
  const rawState = words(raw.state ?? '').toUpperCase();
  const inferredState =
    rawState !== ''
      ? rawState
      : officeSlug.startsWith('oh-')
        ? 'OH'
        : officeSlug.startsWith('il-')
          ? 'IL'
          : officeSlug.startsWith('mn-')
            ? 'MN'
            : '';

  if (inferredState !== 'OH' && inferredState !== 'IL' && inferredState !== 'MN') {
    return { status: 'skipped_invalid', reason: 'unsupported_state' };
  }
  const state: HeldEmptySeatsState = inferredState;
  if (opts.expectedState !== undefined && state !== opts.expectedState) {
    return { status: 'skipped_invalid', reason: 'state_mismatch' };
  }
  if (!officeSlug.startsWith(`${state.toLowerCase()}-`)) {
    return { status: 'skipped_invalid', reason: 'office_slug_state_mismatch' };
  }

  const rawName = words(raw.name ?? '');
  if (rawName === '' || CONTACT_RE.test(rawName) || looksPersonal(rawName) || /\d/u.test(rawName)) {
    return { status: 'skipped_invalid', reason: 'invalid_or_contact_name' };
  }
  const parsedName = holderName(rawName);
  if (
    parsedName === null ||
    !parsedName.first ||
    !parsedName.last ||
    hasUnsafeComma(rawName, parsedName) ||
    !nameKey(parsedName.first, parsedName.last)
  ) {
    return { status: 'skipped_invalid', reason: 'unparseable_person_name' };
  }

  const sourceUrl = words(raw.source_url ?? '');
  if (!HttpsSourceUrlSchema.safeParse(sourceUrl).success || looksPersonal(sourceUrl)) {
    return { status: 'skipped_invalid', reason: 'invalid_source_url' };
  }

  const readOn = normalizeDateCell(raw.read_on) ?? normalizeDateCell(raw.checked_at);
  if (readOn === null || readOn > opts.today) {
    return { status: 'skipped_invalid', reason: 'invalid_read_on' };
  }
  const checkedAt = normalizeDateTimeCell(raw.checked_at, readOn);
  if (checkedAt === null || checkedAt.slice(0, 10) > opts.today) {
    return { status: 'skipped_invalid', reason: 'invalid_checked_at' };
  }

  const evidenceKind = normalizeEvidenceKind(raw.evidence_kind ?? raw.source_kind);
  const voteDate = normalizeDateCell(raw.vote_date);
  const electionYear = parseElectionYear(raw.election_year, voteDate);
  const explicitTermEnd = normalizeDateCell(raw.term_end);
  const nextElection = normalizeDateCell(raw.next_election);
  const officeKind = words(raw.office_kind ?? '') || null;

  const termEnd = computeHeldSeatTermEnd({
    state,
    officeSlug,
    officeKind,
    evidenceKind,
    electionYear,
    voteDate,
    explicitTermEnd,
    nextElection,
  });

  const rawNote = words(raw.source_note ?? raw.source_title ?? raw.quote ?? '');
  const fallbackNote =
    evidenceKind === 'interest_statement'
      ? 'Official candidate interest statement'
      : evidenceKind === 'county_list'
        ? 'Official county elected officials list'
        : evidenceKind === 'official_roster'
          ? 'Official local officeholder roster'
          : 'Official certified election results';
  const sourceNote =
    rawNote !== '' && !CONTACT_RE.test(rawNote) && !looksPersonal(rawNote)
      ? rawNote.slice(0, 240)
      : fallbackNote;

  const candidate: HeldEmptySeatEntry = {
    load: 'yes',
    state,
    office_slug: officeSlug,
    name: parsedName.full,
    source_url: sourceUrl,
    read_on: readOn,
    checked_at: checkedAt,
    evidence_kind: evidenceKind,
    office_kind: officeKind,
    election_year: electionYear,
    term_end: termEnd,
    next_election: nextElection,
    source_note: sourceNote,
  };

  const validated = HeldEmptySeatEntrySchema.safeParse(candidate);
  if (!validated.success) {
    return { status: 'skipped_invalid', reason: 'schema_validation_failed' };
  }
  return { status: 'accepted', entry: validated.data };
}

/** Parses a CSV buffer strictly in memory, reading only whitelisted non-PII columns. */
export async function parseHeldEmptySeatsCsv(
  bytes: Uint8Array,
  opts: { readonly today: string; readonly expectedState?: HeldEmptySeatsState },
): Promise<{
  readonly entries: readonly HeldEmptySeatEntry[];
  readonly skippedLoadNo: number;
  readonly skippedInvalid: number;
}> {
  let headerMap: ReadonlyMap<string, number> | null = null;
  const entries: HeldEmptySeatEntry[] = [];
  let skippedLoadNo = 0;
  let skippedInvalid = 0;

  const stream = readDelimited(Readable.from([Buffer.from(bytes)]), {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  });
  for await (const { record } of stream) {
    if (headerMap === null) {
      headerMap = new Map(record.map((col, idx) => [col.trim().toLowerCase(), idx]));
      continue;
    }
    const cell = (...names: readonly string[]): string => {
      for (const col of names) {
        const idx = headerMap?.get(col);
        if (idx !== undefined) {
          const val = record[idx];
          if (val !== undefined && val.trim() !== '') return val;
        }
      }
      return '';
    };
    const outcome = sanitizeHeldEmptySeatRow(
      {
        load: cell('load'),
        state: cell('state'),
        office_slug: cell('office_slug', 'office', 'slug'),
        name: cell('name', 'holder', 'person_name', 'winner'),
        source_url: cell('source_url', 'source', 'url'),
        read_on: cell('read_on', 'day_read', 'read_date'),
        checked_at: cell('checked_at', 'read_at'),
        evidence_kind: cell('evidence_kind', 'source_kind', 'paper_kind', 'kind'),
        office_kind: cell('office_kind', 'office_title', 'title'),
        election_year: cell('election_year', 'year'),
        vote_date: cell('vote_date', 'election_date'),
        term_end: cell('term_end', 'term_ends'),
        next_election: cell('next_election', 'next_vote'),
        source_note: cell('source_note', 'source_title', 'paper', 'quote'),
      },
      opts,
    );
    if (outcome.status === 'accepted') {
      entries.push(outcome.entry);
    } else if (outcome.status === 'skipped_load_no') {
      skippedLoadNo += 1;
    } else {
      skippedInvalid += 1;
    }
  }
  return { entries, skippedLoadNo, skippedInvalid };
}

export function heldEmptySeatsFilename(state: HeldEmptySeatsState, capturedAt: string): string {
  return `${HELD_EMPTY_SEATS_CONFIG[state].filePrefix}-${capturedAt.slice(0, 10)}.json`;
}

/** Projects sanitized entries for one state into a validated contact-free JSON buffer. */
export function projectHeldEmptySeats(
  state: HeldEmptySeatsState,
  entries: readonly HeldEmptySeatEntry[],
  capturedAt: Date,
): { readonly name: string; readonly body: Buffer } | null {
  const iso = capturedAt.toISOString();
  const parsed = HeldEmptySeatsProjectionSchema.safeParse({
    version: 1,
    state,
    captured_at: iso,
    entries,
  });
  if (!parsed.success) return null;
  const body = Buffer.from(JSON.stringify(parsed.data));
  return body.length <= HELD_EMPTY_SEATS_MAX_BYTES
    ? { name: heldEmptySeatsFilename(state, iso), body }
    : null;
}

export type HeldSeatOfficeSpec = {
  readonly slug: string;
  readonly seats: number;
  readonly nextElection?: string | null;
};

export type HeldEmptySeatsLoadStats = {
  readonly offered: number;
  readonly filled: number;
  readonly skippedOccupied: number;
  readonly skippedLoadNo: number;
  readonly skippedInvalid: number;
  readonly skippedExpired: number;
  readonly skippedUnknownOffice: number;
  readonly missingBucketObject: boolean;
};

export type HeldEmptySeatsLoadResult = {
  readonly holdings: readonly RosterHolding[];
  readonly stats: HeldEmptySeatsLoadStats;
};

function holdingOfEntry(
  entry: HeldEmptySeatEntry,
  nextElection: string | null,
): RosterHolding | null {
  const parsed = holderName(entry.name);
  if (parsed === null || !parsed.first || !parsed.last) return null;
  const resolvedTermEnd =
    entry.evidence_kind === 'interest_statement'
      ? (entry.next_election ?? nextElection ?? entry.term_end)
      : entry.term_end;

  const proof: FieldMetaRow = {
    source_url: entry.source_url,
    quote: entry.source_note,
    confidence: 'high',
    checked_at: entry.checked_at,
  };

  return {
    kind: 'directory',
    directory: HELD_EMPTY_SEATS_CONFIG[entry.state].itemId,
    coverage: 'partial',
    officeKey: entry.office_slug,
    name: parsed.full,
    first: parsed.first,
    middle: parsed.middle,
    last: parsed.last,
    suffix: parsed.suffix,
    seatLabel: null,
    since: null,
    termEnd: resolvedTermEnd,
    proof,
    sinceProof: null,
    termEndProof: resolvedTermEnd !== null ? proof : null,
    website: null,
    listedOn: entry.read_on,
    firstSeenOn: entry.read_on,
  };
}

/**
 * Fills ONLY empty seats from verified held entries — NEVER overwrites or duplicates an existing
 * confirmed officeholder (whether from live readers, directories, or active `officeholders`).
 */
export function fillEmptySeatsFromHeldEntries(input: {
  readonly entries: readonly HeldEmptySeatEntry[];
  readonly offices: ReadonlyMap<string, HeldSeatOfficeSpec>;
  readonly existingHoldings: readonly RosterHolding[];
  readonly existingOfficeholders?: readonly BOfficeholder[] | undefined;
  readonly existingPeople?: ReadonlyMap<string, BPerson> | undefined;
  readonly today: string;
  readonly preSkippedLoadNo?: number | undefined;
  readonly preSkippedInvalid?: number | undefined;
}): HeldEmptySeatsLoadResult {
  const occupied = new Map<string, { count: number; nameKeys: Set<string> }>();
  const ensure = (officeKey: string) => {
    let slot = occupied.get(officeKey);
    if (slot === undefined) {
      slot = { count: 0, nameKeys: new Set<string>() };
      occupied.set(officeKey, slot);
    }
    return slot;
  };

  for (const h of input.existingHoldings) {
    const slot = ensure(h.officeKey);
    const key = h.first && h.last ? nameKey(h.first, h.last) : null;
    if (key !== null) {
      if (!slot.nameKeys.has(key)) {
        slot.nameKeys.add(key);
        slot.count += 1;
      }
    } else {
      slot.count += 1;
    }
  }

  if (input.existingOfficeholders !== undefined) {
    for (const row of input.existingOfficeholders) {
      if (row.until !== null) continue;
      const slot = ensure(row.office_key);
      const person = input.existingPeople?.get(row.person_key);
      const key =
        person?.first_name && person.last_name
          ? nameKey(person.first_name, person.last_name)
          : null;
      if (key !== null) {
        if (!slot.nameKeys.has(key)) {
          slot.nameKeys.add(key);
          slot.count += 1;
        }
      } else {
        slot.count += 1;
      }
    }
  }

  const holdings: RosterHolding[] = [];
  let skippedOccupied = 0;
  let skippedExpired = 0;
  let skippedUnknownOffice = 0;
  let skippedInvalid = input.preSkippedInvalid ?? 0;

  for (const entry of input.entries) {
    const office = input.offices.get(entry.office_slug);
    if (office === undefined) {
      skippedUnknownOffice += 1;
      continue;
    }

    const effectiveTermEnd =
      entry.evidence_kind === 'interest_statement'
        ? (entry.next_election ?? office.nextElection ?? entry.term_end)
        : entry.term_end;

    if (effectiveTermEnd !== null && effectiveTermEnd < input.today) {
      skippedExpired += 1;
      continue;
    }

    const holding = holdingOfEntry(entry, office.nextElection ?? null);
    if (holding === null || !holding.first || !holding.last) {
      skippedInvalid += 1;
      continue;
    }
    const personKey = nameKey(holding.first, holding.last);
    if (personKey === null) {
      skippedInvalid += 1;
      continue;
    }

    const slot = ensure(entry.office_slug);
    if (slot.count >= office.seats || slot.nameKeys.has(personKey)) {
      skippedOccupied += 1;
      continue;
    }

    slot.nameKeys.add(personKey);
    slot.count += 1;
    holdings.push(holding);
  }

  return {
    holdings,
    stats: {
      offered: input.entries.length,
      filled: holdings.length,
      skippedOccupied,
      skippedLoadNo: input.preSkippedLoadNo ?? 0,
      skippedInvalid,
      skippedExpired,
      skippedUnknownOffice,
      missingBucketObject: false,
    },
  };
}

/**
 * Permanent private-bucket loader for verified OH, IL, and MN held empty-seat records.
 * Reads ONLY from `ctx.bucket` (owner-saves index JSON projection first, then optional direct
 * private bucket key). Returns empty holdings cleanly when no private object has been uploaded.
 */
export async function loadHeldEmptySeatsFromBucket(
  ctx: RunContext,
  opts: {
    readonly state: HeldEmptySeatsState;
    readonly offices: ReadonlyMap<string, HeldSeatOfficeSpec>;
    readonly existingHoldings: readonly RosterHolding[];
    readonly existingOfficeholders?: readonly BOfficeholder[];
    readonly existingPeople?: ReadonlyMap<string, BPerson>;
    /** Optional explicit private bucket object key (JSON projection or private CSV). */
    readonly bucketKey?: string;
  },
): Promise<HeldEmptySeatsLoadResult> {
  const cfg = HELD_EMPTY_SEATS_CONFIG[opts.state];
  const entries: HeldEmptySeatEntry[] = [];
  let skippedLoadNo = 0;
  let skippedInvalid = 0;
  let loadedAnyObject = false;

  // 1. Check owner-saves index for verified contact-free JSON projections (same integrity model as oh-officials-save.ts).
  const index = await readOwnerSavesIndex(ctx);
  if (index !== null && Date.parse(index.generated_at) <= ctx.now.getTime()) {
    const saves = index.saves
      .filter(
        (save) =>
          save.item_id === cfg.itemId &&
          save.folder === cfg.folder &&
          save.name.startsWith(`${cfg.filePrefix}-`) &&
          save.via === 'folder' &&
          save.content_type === 'application/json' &&
          save.bytes <= HELD_EMPTY_SEATS_MAX_BYTES &&
          save.save_id === saveIdOf(save.sha256) &&
          Date.parse(save.saved_at) <= Date.parse(index.generated_at),
      )
      .sort((a, b) => byteOrder(b.name, a.name) || Date.parse(b.saved_at) - Date.parse(a.saved_at));

    for (const save of saves) {
      const bytes = await ctx.bucket.getBytes(
        bucketKeys.ownerSave(cfg.folder, save.save_id, 'json'),
      );
      if (
        bytes === null ||
        bytes.length !== save.bytes ||
        createHash('sha256').update(bytes).digest('hex') !== save.sha256
      ) {
        continue;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        continue;
      }
      const parsed = HeldEmptySeatsProjectionSchema.safeParse(raw);
      if (
        !parsed.success ||
        parsed.data.state !== opts.state ||
        save.name !== heldEmptySeatsFilename(opts.state, parsed.data.captured_at) ||
        Date.parse(parsed.data.captured_at) > Date.parse(save.saved_at)
      ) {
        continue;
      }
      loadedAnyObject = true;
      entries.push(...parsed.data.entries);
      // Use the newest valid projection for this state.
      break;
    }
  }

  // 2. Fallback to direct private bucket object (explicit key or default private key), supporting JSON or CSV.
  if (!loadedAnyObject) {
    const key = opts.bucketKey ?? cfg.defaultBucketKey;
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes !== null && bytes.length > 0 && bytes.length <= HELD_EMPTY_SEATS_MAX_BYTES) {
      loadedAnyObject = true;
      const trimmedHead = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
      if (trimmedHead.startsWith('{') || trimmedHead.startsWith('[')) {
        try {
          const raw: unknown = JSON.parse(new TextDecoder().decode(bytes));
          const parsedProj = HeldEmptySeatsProjectionSchema.safeParse(raw);
          if (parsedProj.success && parsedProj.data.state === opts.state) {
            entries.push(...parsedProj.data.entries);
          } else if (Array.isArray(raw)) {
            for (const row of raw) {
              const out = sanitizeHeldEmptySeatRow(row as RawHeldEmptySeatRow, {
                today: ctx.today,
                expectedState: opts.state,
              });
              if (out.status === 'accepted') entries.push(out.entry);
              else if (out.status === 'skipped_load_no') skippedLoadNo += 1;
              else skippedInvalid += 1;
            }
          } else {
            skippedInvalid += 1;
          }
        } catch {
          skippedInvalid += 1;
        }
      } else {
        const csvParsed = await parseHeldEmptySeatsCsv(bytes, {
          today: ctx.today,
          expectedState: opts.state,
        });
        entries.push(...csvParsed.entries);
        skippedLoadNo += csvParsed.skippedLoadNo;
        skippedInvalid += csvParsed.skippedInvalid;
      }
    }
  }

  if (!loadedAnyObject) {
    return {
      holdings: [],
      stats: {
        offered: 0,
        filled: 0,
        skippedOccupied: 0,
        skippedLoadNo: 0,
        skippedInvalid: 0,
        skippedExpired: 0,
        skippedUnknownOffice: 0,
        missingBucketObject: true,
      },
    };
  }

  return fillEmptySeatsFromHeldEntries({
    entries,
    offices: opts.offices,
    existingHoldings: opts.existingHoldings,
    existingOfficeholders: opts.existingOfficeholders,
    existingPeople: opts.existingPeople,
    today: ctx.today,
    preSkippedLoadNo: skippedLoadNo,
    preSkippedInvalid: skippedInvalid,
  });
}
