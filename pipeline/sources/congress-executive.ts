// The Presidents and Vice Presidents of `executive.yaml` of the congress-legislators project
// (PIPE-known-bodies step 4b). Only `id.bioguide`, `id.govtrack`, `id.wikipedia`, `name.first`,
// `name.last`, `name.official_full` and each term's `type`, `start`, `end`, `party` and `how` are
// read; the other ids, the other name parts and the biography are dropped as the file is parsed
// (D-084).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { RUN_GAP_DAYS } from './congress-terms.ts';
import { DatasetFileMissingError, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['congress-executive'] as const;

export const EXECUTIVE_DATASET = 'congress-executive';
export const EXECUTIVE_FILE = 'executive.yaml';
export const EXECUTIVE_URL = 'https://unitedstates.github.io/congress-legislators/executive.yaml';

const MS_PER_DAY = 86_400_000;
const BIOGUIDE = /^[A-Z]\d{6}$/;

export type ExecutiveTermType = 'prez' | 'viceprez';

export type ExecutiveTerm = {
  readonly type: ExecutiveTermType;
  readonly start: string;
  readonly end: string;
  /** As the file writes it (`Republican`, `Democrat`, `no party`); normalised by the people stage. */
  readonly party: string | null;
  /** How the term began (`election`, `succession`, ...), as the file writes it. */
  readonly how: string | null;
};

export type ExecutivePerson = {
  readonly bioguide: string | null;
  readonly govtrack: number;
  /** The title of the person's English Wikipedia page. */
  readonly wikipedia: string | null;
  readonly firstName: string;
  readonly lastName: string;
  readonly officialFull: string | null;
  /** In the file's order, which is the order of service. */
  readonly terms: readonly ExecutiveTerm[];
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

const OptionalText = z
  .string()
  .trim()
  .max(300)
  .nullish()
  .transform((value) => (value === undefined || value === null || value === '' ? null : value));

// z.object, not strictObject: the keys this module does not read are dropped at parse.
const TermSchema = z.object({
  type: z.enum(['prez', 'viceprez']),
  start: DateValue,
  end: DateValue,
  party: OptionalText,
  how: OptionalText,
});

const PersonSchema = z.object({
  id: z.object({
    bioguide: z.string().regex(BIOGUIDE).optional(),
    govtrack: z.int().min(1),
    wikipedia: OptionalText,
  }),
  name: z.object({
    first: z.string().trim().min(1).max(100),
    last: z.string().trim().min(1).max(100),
    official_full: OptionalText,
  }),
  terms: z.array(TermSchema).min(1).max(20),
});

export type ParsedExecutive =
  | { readonly ok: true; readonly people: readonly ExecutivePerson[]; readonly invalid: number }
  | { readonly ok: false };

/**
 * The people of the file, read for the listed keys only. A person whose ids, name or any term do
 * not match is dropped and counted in `invalid`; a file that is not a YAML list is `ok: false`.
 */
export function parseExecutive(text: string): ParsedExecutive {
  let raw: unknown;
  try {
    raw = parseYaml(text, EXECUTIVE_FILE);
  } catch (error) {
    if (error instanceof DataFileError) {
      return { ok: false };
    }
    throw error;
  }
  if (!Array.isArray(raw)) {
    return { ok: false };
  }
  const people: ExecutivePerson[] = [];
  let invalid = 0;
  for (const item of raw) {
    const person = PersonSchema.safeParse(item);
    if (!person.success) {
      invalid += 1;
      continue;
    }
    const { id, name, terms } = person.data;
    people.push({
      bioguide: id.bioguide ?? null,
      govtrack: id.govtrack,
      wikipedia: id.wikipedia,
      firstName: name.first,
      lastName: name.last,
      officialFull: name.official_full,
      terms: terms.map((term) => ({
        type: term.type,
        start: term.start,
        end: term.end,
        party: term.party,
        how: term.how,
      })),
    });
  }
  return { ok: true, people, invalid };
}

/** The person's key (A1): `bioguide:<id>` when the file gives one, else `uspres:<govtrack id>`. */
export function executivePersonKey(person: ExecutivePerson): string {
  return person.bioguide === null
    ? `uspres:${String(person.govtrack)}`
    : `bioguide:${person.bioguide}`;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Whether `next` continues the run of `previous`: the same office and no gap longer than 31 days. */
function continues(previous: ExecutiveTerm, next: ExecutiveTerm): boolean {
  return (
    previous.type === next.type && dayNumber(next.start) - dayNumber(previous.end) <= RUN_GAP_DAYS
  );
}

export type ExecutiveHolder = {
  readonly person: ExecutivePerson;
  readonly personKey: string;
  /** The start of the earliest term of the unbroken run of terms in this office that holds today. */
  readonly since: string;
  /** The current term's start and end, as the file writes them. */
  readonly termStart: string;
  readonly termEnd: string;
  readonly party: string | null;
  readonly how: string | null;
};

export type CurrentHolders = {
  readonly president: ExecutiveHolder | null;
  readonly vicePresident: ExecutiveHolder | null;
};

/** The holder of one office on `today`: the latest-starting term with start <= today < end. */
function holderOf(
  people: readonly ExecutivePerson[],
  type: ExecutiveTermType,
  today: string,
): ExecutiveHolder | null {
  let found: { person: ExecutivePerson; index: number; term: ExecutiveTerm } | null = null;
  for (const person of people) {
    for (const [index, term] of person.terms.entries()) {
      if (term.type !== type || term.start > today || term.end <= today) {
        continue;
      }
      if (found === null || term.start > found.term.start) {
        found = { person, index, term };
      }
    }
  }
  if (found === null) {
    return null;
  }
  const { person, index, term: current } = found;
  let first = current;
  for (let i = index - 1; i >= 0; i -= 1) {
    const previous = person.terms[i];
    if (previous === undefined || !continues(previous, first)) {
      break;
    }
    first = previous;
  }
  return {
    person,
    personKey: executivePersonKey(person),
    since: first.start,
    termStart: current.start,
    termEnd: current.end,
    party: current.party,
    how: current.how,
  };
}

/**
 * The President and the Vice President on `today` (PIPE-known-bodies step 4b): `since` the start of
 * the earliest term of the holder's unbroken run in that office (a return after a gap starts a new
 * run), `termEnd` the current term's end. An office no term covers on `today` has null.
 */
export function currentHolders(
  file: { readonly people: readonly ExecutivePerson[] },
  today: string,
): CurrentHolders {
  return {
    president: holderOf(file.people, 'prez', today),
    vicePresident: holderOf(file.people, 'viceprez', today),
  };
}

export type Executive = {
  readonly key: string;
  readonly people: readonly ExecutivePerson[];
  readonly invalid: number;
};

/** The file is not a YAML list of people. */
export class ExecutiveUnreadableError extends Error {
  override readonly name = 'ExecutiveUnreadableError';
}

const loads = new WeakMap<RunContext, Promise<Executive>>();

/**
 * Today's edition of the file, downloaded through the fetcher once per run (memoised by the run's
 * context) and parsed. Throws DatasetUnavailableError when it cannot be had and
 * ExecutiveUnreadableError when it does not parse.
 */
export function loadExecutive(ctx: RunContext): Promise<Executive> {
  let load = loads.get(ctx);
  if (load === undefined) {
    load = (async () => {
      const key = await requireDatasetFile(ctx, {
        dataset: EXECUTIVE_DATASET,
        edition: ctx.today,
        file: EXECUTIVE_FILE,
        url: EXECUTIVE_URL,
      });
      const bytes = await ctx.bucket.getBytes(key);
      if (bytes === null) {
        throw new DatasetFileMissingError(key);
      }
      const parsed = parseExecutive(new TextDecoder('utf-8').decode(bytes));
      if (!parsed.ok) {
        throw new ExecutiveUnreadableError('executive.yaml is not a list of people');
      }
      return { key, people: parsed.people, invalid: parsed.invalid };
    })();
    // A failed download is not kept, so a later step of the run may try again.
    load.catch(() => loads.delete(ctx));
    loads.set(ctx, load);
  }
  return load;
}
