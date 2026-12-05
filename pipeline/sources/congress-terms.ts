// The terms of the current members of Congress, from `legislators-current.yaml` of the
// congress-legislators project (PIPE-known-bodies step 5, O-D). Only `id.bioguide` and each term's
// `type`, `start`, `end`, `state`, `district` and `class` are read; names, biographies, the other
// ids and every contact key of a term (address, phone, office, URL, contact form) are dropped as the
// file is parsed (D-084).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { DatasetFileMissingError, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['congress-legislators-terms'] as const;

export const CONGRESS_TERMS_DATASET = 'congress-legislators-terms';
export const LEGISLATORS_YAML_FILE = 'legislators-current.yaml';
export const LEGISLATORS_YAML_URL =
  'https://unitedstates.github.io/congress-legislators/legislators-current.yaml';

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
  id: z.object({ bioguide: z.string().regex(BIOGUIDE) }),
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
    members.push({ bioguide: member.data.id.bioguide, terms });
  }
  return { ok: true, members, invalid };
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Whether `next` continues the run of `previous`: same chamber, state and House district, no long gap. */
function continues(previous: CongressTerm, next: CongressTerm): boolean {
  return (
    previous.type === next.type &&
    previous.state === next.state &&
    (next.type === 'sen' || previous.district === next.district) &&
    dayNumber(next.start) - dayNumber(previous.end) <= RUN_GAP_DAYS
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
  return { since: first.start, termEnd: current.end, currentStart: current.start };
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
