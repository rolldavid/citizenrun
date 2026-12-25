// State legislators' roles from the openstates/people repository's `data/<st>/legislature/*.yml`
// (PIPE-known-bodies step 5, O-D), read from the same tarball as the executive files
// (`loadExecutives`'s dataset and download). Only `id` and each role's `type`, `district`,
// `start_date` and `end_date` are read; names, contact details, offices and every other key are
// dropped at parse (D-084).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { openDatasetFile } from './dataset.ts';
import { recentlyConfirmedPeople } from './legislator-archive.ts';
import {
  LEGISLATURE_PATH,
  PeopleRevisionUnavailable,
  isCurrentRole,
  loadExecutives,
  readTarGz,
} from './openstates-executive.ts';

/** A gap longer than this between one role's end and the next role's start breaks a run (A9). */
export const ROLE_GAP_DAYS = 31;

const MS_PER_DAY = 86_400_000;

export type LegislatorRole = {
  readonly type: string;
  readonly district: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
};

export type LegislatorRoles = {
  readonly id: string;
  /** The postal code of the folder the file was read from (`data/<st>/legislature/`). */
  readonly state: string;
  readonly roles: readonly LegislatorRole[];
  readonly otherNames?: readonly string[];
  readonly links?: readonly string[];
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

// z.object, not strictObject: the keys this module does not read are dropped at parse.
const LegislatorFileSchema = z.object({
  id: z.string().regex(/^ocd-person\/[0-9a-f-]{36}$/),
  roles: z
    .array(
      z.object({
        type: z.string().min(1).max(100),
        district: z
          .union([z.string().max(100), z.int()])
          .transform((value) => String(value).trim())
          .optional(),
        start_date: DateValue.optional(),
        end_date: DateValue.optional(),
      }),
    )
    .max(100)
    .optional(),
  other_names: z
    .array(z.object({ name: z.string().min(1).max(200) }))
    .max(50)
    .optional(),
  links: z
    .array(z.object({ url: z.string().max(2000) }))
    .max(100)
    .optional(),
});

/** One legislator file, read for the listed keys only; null when it does not parse or match. */
export function parseLegislator(text: string, state: string): LegislatorRoles | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'legislature');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = LegislatorFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  return {
    id: parsed.data.id,
    state: state.toUpperCase(),
    roles: (parsed.data.roles ?? []).map((role) => ({
      type: role.type.trim().toLowerCase(),
      district: role.district === undefined || role.district === '' ? null : role.district,
      startDate: role.start_date ?? null,
      endDate: role.end_date ?? null,
    })),
    otherNames: (parsed.data.other_names ?? [])
      .map((entry) => entry.name.replace(/\s+/g, ' ').trim())
      .filter((entry) => entry !== ''),
    links: (parsed.data.links ?? []).map((link) => link.url),
  };
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

function byChronology(a: LegislatorRole, b: LegislatorRole): number {
  const leftEnd = a.endDate ?? '9999-12-31';
  const rightEnd = b.endDate ?? '9999-12-31';
  if (a.startDate !== null && b.startDate !== null && a.startDate !== b.startDate) {
    return a.startDate < b.startDate ? -1 : 1;
  }
  if (leftEnd !== rightEnd) {
    return leftEnd < rightEnd ? -1 : 1;
  }
  const leftStart = a.startDate ?? '';
  const rightStart = b.startDate ?? '';
  return leftStart < rightStart ? -1 : leftStart > rightStart ? 1 : 0;
}

/**
 * The legislator's current holding of the seat: the current role of that chamber (`upper`,
 * `lower` or `legislature`) and district on `today`, `since` the earliest `start_date` of the
 * unbroken run of roles in that chamber (including prior district numbers after redistricting)
 * that ends with it, and `termEnd` / `currentStart` from the current role. A role in another
 * chamber or a gap of more than 31 days breaks the run; an unbroken earlier same-chamber role
 * with no `start_date` leaves `since` null rather than misreporting the post-redistricting
 * district date as the start of chamber service. Null when no role of that chamber and district
 * is current.
 */
export function legislatorTerms(
  person: LegislatorRoles,
  chamber: string,
  district: string,
  today: string,
): { since: string | null; termEnd: string | null; currentStart: string | null } | null {
  const targetDistrict = district.trim();
  const sameChamber = (role: LegislatorRole): boolean => role.type === chamber;
  const sameSeat = (role: LegislatorRole): boolean =>
    sameChamber(role) && role.district === targetDistrict;
  const chamberRoles = person.roles.filter(sameChamber).sort(byChronology);
  let at = -1;
  for (let i = 0; i < chamberRoles.length; i += 1) {
    const role = chamberRoles[i];
    if (role !== undefined && sameSeat(role) && isCurrentRole(role, today)) {
      at = i;
    }
  }
  const current = chamberRoles[at];
  if (current === undefined) {
    return null;
  }
  let first = current;
  for (let i = at - 1; i >= 0; i -= 1) {
    const previous = chamberRoles[i];
    if (
      previous === undefined ||
      previous.endDate === null ||
      first.startDate === null ||
      dayNumber(first.startDate) - dayNumber(previous.endDate) > ROLE_GAP_DAYS
    ) {
      break;
    }
    first = previous;
  }
  return { since: first.startDate, termEnd: current.endDate, currentStart: current.startDate };
}

export type Legislature = {
  /** When the revision could not be retrieved, the original confirmation day. */
  readonly retainedAt?: string;
  /** The tarball's dataset key and the commit it holds, as `loadExecutives` read them. */
  readonly key: string;
  readonly edition: string;
  readonly commit: string;
  readonly people: ReadonlyMap<string, LegislatorRoles>;
  /** Legislator files that did not parse or match. */
  readonly invalid: number;
};

// Per bucket, so two test contexts with one run id never share a result.
const memo = new WeakMap<object, Map<string, Promise<Legislature>>>();

async function load(ctx: RunContext): Promise<Legislature> {
  const selected = await loadExecutives(ctx).then(
    async (current) => ({
      key: current.key,
      edition: current.edition,
      commit: current.commit,
      stream: await openDatasetFile(ctx, current.key),
      retainedAt: null,
      priorError: null,
    }),
    async (error: unknown) => {
      if (!(error instanceof PeopleRevisionUnavailable)) throw error;
      const previous = await recentlyConfirmedPeople(ctx).catch(() => null);
      if (!previous) throw error;
      return { ...previous, retainedAt: previous.checkedAt, priorError: error };
    },
  );
  const people = new Map<string, LegislatorRoles>();
  let invalid = 0;
  const embedded: { commit: string | null } = { commit: null };
  const entries = readTarGz(selected.stream, (path) => LEGISLATURE_PATH.test(path), {
    onGlobalHeader(records) {
      embedded.commit = records.get('comment') ?? null;
    },
  });
  try {
    for await (const entry of entries) {
      const state = LEGISLATURE_PATH.exec(entry.path)?.[1] ?? '';
      const person = parseLegislator(Buffer.from(entry.bytes).toString('utf8'), state);
      if (person === null || people.has(person.id)) {
        invalid += 1;
      } else {
        people.set(person.id, person);
      }
    }
  } catch (error) {
    throw selected.priorError ?? error;
  }
  if (selected.priorError) {
    if (embedded.commit !== selected.edition || !people.size) throw selected.priorError;
    ctx.log.warn('openstates_people.date_archive', {
      confirmed: selected.retainedAt,
      legislators: people.size,
    });
  }
  return {
    key: selected.key,
    edition: selected.edition,
    commit: selected.commit,
    ...(selected.retainedAt === null ? {} : { retainedAt: selected.retainedAt }),
    people,
    invalid,
  };
}

/**
 * Every legislator file of the repository at the commit `loadExecutives` read, once per run id.
 * Throws DatasetUnavailableError when the tarball cannot be had.
 */
export function loadLegislature(ctx: RunContext): Promise<Legislature> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = load(ctx);
    runs.set(ctx.runId, started);
    // A refused revision check is common to the whole run. Don't keep
    // repeating it once per state after receiving a denial.
    started.catch((error: unknown) => {
      if (!(error instanceof PeopleRevisionUnavailable)) runs.delete(ctx.runId);
    });
    pending = started;
  }
  return pending;
}
