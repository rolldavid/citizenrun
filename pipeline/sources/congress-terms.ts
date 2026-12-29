// The terms of the current members of Congress, from `legislators-current.yaml` of the
// congress-legislators project (PIPE-known-bodies step 5, O-D). Only `id.bioguide` and each term's
// `type`, `start`, `end`, `state`, `district` and `class` are read; names, biographies, the other
// ids and every contact key of a term (address, phone, office, URL, contact form) are dropped as the
// file is parsed (D-084).
//
// The past members come from `legislators-historical.yaml` of the same project (D-1024): the terms
// that end on or after 2017-01-03, with the member's name, the bioguide, LIS, FEC and ICPSR ids and
// each kept term's party. Biographies and every contact key are dropped as that file is parsed.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { DatasetFileMissingError, requireDatasetFile } from './dataset.ts';

export const CONGRESS_HISTORY_DATASET = 'congress-legislators-historical';
export const SOURCE_IDS = ['congress-legislators-terms', CONGRESS_HISTORY_DATASET] as const;

export const CONGRESS_TERMS_DATASET = 'congress-legislators-terms';
export const LEGISLATORS_YAML_FILE = 'legislators-current.yaml';
export const LEGISLATORS_YAML_URL =
  'https://unitedstates.github.io/congress-legislators/legislators-current.yaml';
export const LEGISLATORS_HISTORICAL_FILE = 'legislators-historical.yaml';
export const LEGISLATORS_HISTORICAL_URL =
  'https://unitedstates.github.io/congress-legislators/legislators-historical.yaml';

/** The first day of the 115th Congress: a term that ended before it is not kept (D-1024). */
export const PAST_TERMS_FROM = '2017-01-03';

/** A gap longer than this between one term's end and the next term's start breaks a run (A9). */
export const RUN_GAP_DAYS = 31;

const MS_PER_DAY = 86_400_000;
const BIOGUIDE = /^[A-Z]\d{6}$/;

export type CongressTerm = {
  readonly type: 'rep' | 'sen';
  readonly start: string;
  readonly end: string;
  readonly state: string;
  /** A representative's district, 0 for an at-large seat or a delegate; null for a senator. */
  readonly district: number | null;
  readonly senateClass: 1 | 2 | 3 | null;
};

export type CongressMember = {
  readonly bioguide: string;
  /** Wikidata Q-id when present in the Congress archive. */
  readonly wikidata?: string;
  /** In the file's order, which is the order of service. */
  readonly terms: readonly CongressTerm[];
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

// z.object, not strictObject: the keys this module does not read are dropped at parse.
const TermSchema = z.object({
  type: z.enum(['rep', 'sen']),
  start: DateValue,
  end: DateValue,
  state: z.string().regex(/^[A-Z]{2}$/),
  district: z.int().min(-1).max(99).optional(),
  class: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
});

const MemberSchema = z.object({
  id: z.object({
    bioguide: z.string().regex(BIOGUIDE),
    wikidata: z
      .string()
      .regex(/^Q\d+$/)
      .optional(),
  }),
  terms: z.array(z.unknown()).min(1).max(100),
});

export type ParsedCongressTerms =
  | { readonly ok: true; readonly members: readonly CongressMember[]; readonly invalid: number }
  | { readonly ok: false };

/**
 * The members of the file, read for the listed keys only. A member whose id or any term does not
 * match is dropped and counted in `invalid`; a file that is not a YAML list is `ok: false`.
 */
export function parseCongressTerms(text: string): ParsedCongressTerms {
  let raw: unknown;
  try {
    raw = parseYaml(text, LEGISLATORS_YAML_FILE);
  } catch (error) {
    if (error instanceof DataFileError) {
      return { ok: false };
    }
    throw error;
  }
  if (!Array.isArray(raw)) {
    return { ok: false };
  }
  const members: CongressMember[] = [];
  let invalid = 0;
  for (const item of raw) {
    const member = MemberSchema.safeParse(item);
    if (!member.success) {
      invalid += 1;
      continue;
    }
    const terms: CongressTerm[] = [];
    for (const termItem of member.data.terms) {
      const term = TermSchema.safeParse(termItem);
      if (!term.success) {
        break;
      }
      const t = term.data;
      terms.push({
        type: t.type,
        start: t.start,
        end: t.end,
        state: t.state,
        district: t.type === 'rep' ? (t.district ?? null) : null,
        senateClass: t.type === 'sen' ? (t.class ?? null) : null,
      });
    }
    if (terms.length !== member.data.terms.length) {
      invalid += 1;
      continue;
    }
    members.push({
      bioguide: member.data.id.bioguide,
      ...(member.data.id.wikidata === undefined ? {} : { wikidata: member.data.id.wikidata }),
      terms,
    });
  }
  return { ok: true, members, invalid };
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/**
 * Resolves the statutory term end date for a Congress term. Under 48 U.S.C. § 891, the Resident
 * Commissioner of Puerto Rico serves a four-year term beginning January 3 following each
 * presidential election year; upstream `legislators-current.yaml` periodically lists a two-year
 * end date (`YYYY+2-01-03`) for that seat, which would prematurely expire the seat mid-term.
 */
export function statutoryCongressTermEnd(
  term: Pick<CongressTerm, 'type' | 'state' | 'start' | 'end'>,
): string {
  if (term.state === 'PR' && term.type === 'rep') {
    const startYear = Number(term.start.slice(0, 4));
    if (Number.isSafeInteger(startYear) && startYear >= 1917) {
      const offset = (((startYear - 1) % 4) + 4) % 4;
      const cycleStart = startYear - offset;
      if (term.end === `${String(cycleStart + 2)}-01-03`) {
        return `${String(cycleStart + 4)}-01-03`;
      }
    }
  }
  return term.end;
}

/** Whether `next` continues the run of `previous`: same chamber, state and House district, no long gap. */
function continues(previous: CongressTerm, next: CongressTerm): boolean {
  return (
    previous.type === next.type &&
    previous.state === next.state &&
    (next.type === 'sen' || previous.district === next.district) &&
    dayNumber(next.start) - dayNumber(statutoryCongressTermEnd(previous)) <= RUN_GAP_DAYS
  );
}

/**
 * The member's current holding (PIPE-known-bodies step 5): `since` the start of the earliest term
 * of the last unbroken run of terms in the same chamber and state (and, for the House, district),
 * `termEnd` and `currentStart` the end and start of the current (last) term. A gap of more than 31
 * days between one term's end and the next term's start breaks the run.
 */
export function memberTerms(
  member: CongressMember,
): { since: string; termEnd: string; currentStart: string } | null {
  const current = member.terms[member.terms.length - 1];
  if (current === undefined) {
    return null;
  }
  let first = current;
  for (let i = member.terms.length - 2; i >= 0; i -= 1) {
    const previous = member.terms[i];
    if (previous === undefined || !continues(previous, first)) {
      break;
    }
    first = previous;
  }
  return {
    since: first.start,
    termEnd: statutoryCongressTermEnd(current),
    currentStart: current.start,
  };
}

export type CongressTerms = {
  readonly key: string;
  readonly members: ReadonlyMap<string, CongressMember>;
  readonly invalid: number;
};

/** The file is not a YAML list of members. */
export class CongressTermsUnreadableError extends Error {
  override readonly name = 'CongressTermsUnreadableError';
}

const loads = new WeakMap<RunContext, Promise<CongressTerms>>();

/**
 * Today's edition of the file, downloaded through the fetcher once per run (memoised by the run's
 * context) and parsed. Throws DatasetUnavailableError when it cannot be had and
 * CongressTermsUnreadableError when it does not parse.
 */
export function loadCongressTerms(ctx: RunContext): Promise<CongressTerms> {
  let load = loads.get(ctx);
  if (load === undefined) {
    load = (async () => {
      const key = await requireDatasetFile(ctx, {
        dataset: CONGRESS_TERMS_DATASET,
        edition: ctx.today,
        file: LEGISLATORS_YAML_FILE,
        url: LEGISLATORS_YAML_URL,
      });
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) {
        throw new DatasetFileMissingError(key);
      }
      const parsed = parseCongressTerms(new TextDecoder('utf-8').decode(bytes));
      if (!parsed.ok) {
        throw new CongressTermsUnreadableError('legislators-current.yaml is not a list of members');
      }
      return {
        key,
        members: new Map(parsed.members.map((member) => [member.bioguide, member])),
        invalid: parsed.invalid,
      };
    })();
    // A failed download is not kept, so a later state of the run may try again.
    load.catch(() => loads.delete(ctx));
    loads.set(ctx, load);
  }
  return load;
}

/** The parts of a past member's name the file states. */
export type CongressName = {
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly suffix: string | null;
  /** `official_full` when the file has it, else first, middle and last, and the suffix. */
  readonly full: string;
};

/** A past member's ids other than the bioguide id. */
export type CongressIds = {
  readonly lis: string | null;
  readonly fec: readonly string[];
  readonly icpsr: number | null;
  readonly wikidata?: string;
};

/** A member of `legislators-historical.yaml`, with the terms ended on or after PAST_TERMS_FROM. */
export type PastCongressMember = CongressMember & {
  readonly name: CongressName;
  readonly ids: CongressIds;
  /** The party of each kept term, in the order of `terms`; null where the term names none. */
  readonly parties: readonly (string | null)[];
};

const NamePart = z
  .string()
  .max(100)
  .transform((value) => value.replace(/\s+/g, ' ').trim());

// z.object, not strictObject: the keys this module does not read are dropped at parse.
const PastMemberSchema = z.object({
  id: z.object({
    bioguide: z.string().regex(BIOGUIDE),
    lis: z
      .string()
      .regex(/^S\d{3}$/)
      .optional(),
    fec: z
      .array(z.string().regex(/^[HSP][0-9A-Z]{8}$/))
      .max(20)
      .optional(),
    icpsr: z.int().min(1).max(999_999).optional(),
    wikidata: z
      .string()
      .regex(/^Q\d+$/)
      .optional(),
  }),
  name: z.object({
    first: NamePart.pipe(z.string().min(1)),
    middle: NamePart.optional(),
    last: NamePart.pipe(z.string().min(1)),
    suffix: NamePart.optional(),
    official_full: NamePart.optional(),
  }),
  terms: z.array(z.unknown()).min(1).max(100),
});

const TermEnd = z.object({ end: DateValue });
const TermParty = z.object({ party: z.string().max(100).optional() });
const WithTerms = z.object({ terms: z.array(z.unknown()) });

const blankToNull = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

export type ParsedPastCongress =
  | { readonly ok: true; readonly members: readonly PastCongressMember[]; readonly invalid: number }
  | { readonly ok: false };

/**
 * The members of `legislators-historical.yaml` with a term that ends on or after PAST_TERMS_FROM,
 * each with those terms only. A member with none is skipped unread; one whose ids, name or a kept
 * term does not match is dropped and counted in `invalid`; a file that is not a YAML list is
 * `ok: false`.
 */
export function parsePastCongress(text: string): ParsedPastCongress {
  let raw: unknown;
  try {
    raw = parseYaml(text, LEGISLATORS_HISTORICAL_FILE);
  } catch (error) {
    if (error instanceof DataFileError) {
      return { ok: false };
    }
    throw error;
  }
  if (!Array.isArray(raw)) {
    return { ok: false };
  }
  const members: PastCongressMember[] = [];
  let invalid = 0;
  for (const item of raw) {
    const listed = WithTerms.safeParse(item);
    const recent = (listed.success ? listed.data.terms : []).filter((term) => {
      const end = TermEnd.safeParse(term);
      return end.success && end.data.end >= PAST_TERMS_FROM;
    });
    if (recent.length === 0) {
      continue;
    }
    const member = PastMemberSchema.safeParse(item);
    if (!member.success) {
      invalid += 1;
      continue;
    }
    const terms: CongressTerm[] = [];
    const parties: (string | null)[] = [];
    for (const termItem of recent) {
      const term = TermSchema.safeParse(termItem);
      if (!term.success) {
        break;
      }
      const t = term.data;
      terms.push({
        type: t.type,
        start: t.start,
        end: t.end,
        state: t.state,
        district: t.type === 'rep' ? (t.district ?? null) : null,
        senateClass: t.type === 'sen' ? (t.class ?? null) : null,
      });
      const party = TermParty.safeParse(termItem);
      parties.push(party.success ? blankToNull(party.data.party?.trim()) : null);
    }
    if (terms.length !== recent.length) {
      invalid += 1;
      continue;
    }
    const { id, name } = member.data;
    const middle = blankToNull(name.middle);
    const suffix = blankToNull(name.suffix);
    const assembled = [name.first, middle, name.last].filter((part) => part !== null).join(' ');
    members.push({
      bioguide: id.bioguide,
      terms,
      parties,
      name: {
        first: name.first,
        middle,
        last: name.last,
        suffix,
        full:
          blankToNull(name.official_full) ??
          (suffix === null ? assembled : `${assembled}, ${suffix}`),
      },
      ids: {
        lis: id.lis ?? null,
        fec: id.fec ?? [],
        icpsr: id.icpsr ?? null,
        ...(id.wikidata === undefined ? {} : { wikidata: id.wikidata }),
      },
    });
  }
  return { ok: true, members, invalid };
}

/**
 * A member's past terms (D-1024): the terms that end on or after PAST_TERMS_FROM and, for a member
 * of `legislators-current.yaml` (`current`), are not in the run of terms `memberTerms` reads, which
 * the current holding already covers.
 */
export function pastTerms(member: CongressMember, current: boolean): readonly CongressTerm[] {
  let runStart = member.terms.length;
  const last = member.terms[member.terms.length - 1];
  if (current && last !== undefined) {
    runStart = member.terms.length - 1;
    let first = last;
    for (let i = member.terms.length - 2; i >= 0; i -= 1) {
      const previous = member.terms[i];
      if (previous === undefined || !continues(previous, first)) {
        break;
      }
      first = previous;
      runStart = i;
    }
  }
  return member.terms.filter((term, index) => index < runStart && term.end >= PAST_TERMS_FROM);
}

export type PastCongress = {
  readonly key: string;
  readonly members: ReadonlyMap<string, PastCongressMember>;
  readonly invalid: number;
};

const pastLoads = new WeakMap<RunContext, Promise<PastCongress>>();

/**
 * Today's edition of `legislators-historical.yaml`, under the current file's dataset, downloaded
 * through the fetcher (a conditional request) once per run and read for the members with a term
 * since PAST_TERMS_FROM. Throws DatasetUnavailableError when it cannot be had and
 * CongressTermsUnreadableError when it does not parse.
 */
export function loadPastCongress(ctx: RunContext): Promise<PastCongress> {
  let load = pastLoads.get(ctx);
  if (load === undefined) {
    load = (async () => {
      const key = await requireDatasetFile(ctx, {
        dataset: CONGRESS_TERMS_DATASET,
        edition: ctx.today,
        file: LEGISLATORS_HISTORICAL_FILE,
        url: LEGISLATORS_HISTORICAL_URL,
      });
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) {
        throw new DatasetFileMissingError(key);
      }
      const parsed = parsePastCongress(new TextDecoder('utf-8').decode(bytes));
      if (!parsed.ok) {
        throw new CongressTermsUnreadableError(
          'legislators-historical.yaml is not a list of members',
        );
      }
      const members = new Map<string, PastCongressMember>();
      const seen = new Set<string>();
      let invalid = parsed.invalid;
      for (const member of parsed.members) {
        if (seen.has(member.bioguide)) {
          members.delete(member.bioguide);
          invalid += 1;
          continue;
        }
        seen.add(member.bioguide);
        members.set(member.bioguide, member);
      }
      return { key, members, invalid };
    })();
    // A failed download is not kept, so a later state of the run may try again.
    load.catch(() => pastLoads.delete(ctx));
    pastLoads.set(ctx, load);
  }
  return load;
}
