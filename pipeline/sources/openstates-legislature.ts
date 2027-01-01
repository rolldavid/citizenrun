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
  SETTINGS_PATH,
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
  /** Partial ISO start date (`YYYY` or `YYYY-MM`) when the file omits a day; absent on full dates. */
  readonly partialStartDate?: string;
  /** Partial ISO end date (`YYYY` or `YYYY-MM`) when the file omits a day; absent on full dates. */
  readonly partialEndDate?: string;
};

export type LegislatorRoles = {
  readonly id: string;
  /** The postal code of the folder the file was read from (`data/<st>/legislature/`). */
  readonly state: string;
  readonly roles: readonly LegislatorRole[];
  readonly otherNames?: readonly string[];
  readonly links?: readonly string[];
};

/** One vacant seat entry parsed from the archive root `settings.yml` (no person names). */
export type OpenStatesVacancy = {
  /** Top-level jurisdiction key in `settings.yml` (`'US'` or two-letter uppercase state code). */
  readonly jurisdiction: string;
  /** Target two-letter state code (`'CO'` for both `co` state seats and `us` `CO-4`). */
  readonly state: string;
  /** Whether this is a federal congressional seat (`jurisdiction === 'US'`) or state legislative. */
  readonly level: 'federal' | 'state';
  readonly chamber: 'upper' | 'lower' | 'legislature';
  /** District label as written in `settings.yml` (e.g. `'18'`, `'1st Franklin'`, `'21A'`, `'CO-4'`). */
  readonly district: string;
  /**
   * Two-digit congressional district code for `us` `lower` entries (`'04'`, `'34'`, `'00'` for
   * `'AL'`), or null for state seats and Senate entries.
   */
  readonly houseDistrictCode: string | null;
  /** ISO date (`YYYY-MM-DD`) until which the seat is declared vacant. */
  readonly vacantUntil: string;
};

export type ParsedSettingsVacancies = {
  readonly vacancies: readonly OpenStatesVacancy[];
  readonly invalid: number;
};

function validIsoCalendarDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

const FULL_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PARTIAL_ISO_DATE = /^\d{4}(?:-(0[1-9]|1[0-2]))?$/;

type ParsedRoleDate = {
  readonly exact: string | null;
  readonly partial: string | null;
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) =>
    typeof value === 'string' ? value.trim() : value.toISOString().slice(0, 10),
  )
  .pipe(z.string().regex(FULL_ISO_DATE).refine(validIsoCalendarDate, 'invalid calendar date'));

// OpenStates person YAML allows partial ISO dates (`YYYY` or `YYYY-MM`) on roles (e.g. historical
// resignations). Keep exact full dates in `startDate`/`endDate` without fabricating a calendar day,
// and record valid partial dates separately so `isCurrentRole` recognizes ended roles.
const RoleDateValue = z
  .union([z.string(), z.date(), z.number().int(), z.null()])
  .transform((value, ctx): ParsedRoleDate => {
    if (value === null) return { exact: null, partial: null };
    if (value instanceof Date) {
      const iso = value.toISOString().slice(0, 10);
      if (!validIsoCalendarDate(iso)) {
        ctx.addIssue({ code: 'custom', message: 'invalid calendar date' });
        return z.NEVER;
      }
      return { exact: iso, partial: null };
    }
    const text = String(value).trim();
    if (text === '') return { exact: null, partial: null };
    if (FULL_ISO_DATE.test(text)) {
      if (!validIsoCalendarDate(text)) {
        ctx.addIssue({ code: 'custom', message: 'invalid calendar date' });
        return z.NEVER;
      }
      return { exact: text, partial: null };
    }
    if (PARTIAL_ISO_DATE.test(text)) {
      return { exact: null, partial: text };
    }
    ctx.addIssue({ code: 'custom', message: 'invalid role date' });
    return z.NEVER;
  });

const SettingsVacancySchema = z.object({
  chamber: z
    .string()
    .transform((value) => value.trim().toLowerCase())
    .pipe(z.enum(['upper', 'lower', 'legislature'])),
  district: z
    .union([z.string().max(100), z.int()])
    .transform((value) => String(value).trim())
    .pipe(z.string().min(1)),
  vacant_until: DateValue,
});

const JURISDICTION_KEY = /^[A-Z]{2}$/;
const US_HOUSE_DISTRICT = /^([A-Z]{2})-(AL|AT-LARGE|\d{1,2})$/i;
const US_SENATE_DISTRICT = /^([A-Z]{2})(?:-\d+)?$/i;

function compareVacancies(a: OpenStatesVacancy, b: OpenStatesVacancy): number {
  const keyA = `${a.state}|${a.level}|${a.chamber}|${a.district}|${a.vacantUntil}`;
  const keyB = `${b.state}|${b.level}|${b.chamber}|${b.district}|${b.vacantUntil}`;
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
}

/**
 * Parses the per-state and federal `vacancies` lists from the `openstates/people` archive root
 * `settings.yml`. Drops any unrecognised top-level or nested keys and never carries person names.
 */
export function parseOpenStatesSettingsVacancies(text: string): ParsedSettingsVacancies {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'settings.yml');
  } catch (error) {
    if (error instanceof DataFileError) {
      return { vacancies: [], invalid: 1 };
    }
    throw error;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { vacancies: [], invalid: 1 };
  }
  const vacancies: OpenStatesVacancy[] = [];
  const seen = new Set<string>();
  let invalid = 0;

  for (const [rawKey, block] of Object.entries(raw as Record<string, unknown>)) {
    const jurisdiction = rawKey.trim().toUpperCase();
    if (!JURISDICTION_KEY.test(jurisdiction)) continue;
    if (block === null || typeof block !== 'object' || Array.isArray(block)) continue;
    const rawList = (block as Record<string, unknown>)['vacancies'];
    if (rawList === undefined || rawList === null) continue;
    if (!Array.isArray(rawList)) {
      invalid += 1;
      continue;
    }
    for (const item of rawList) {
      const parsed = SettingsVacancySchema.safeParse(item);
      if (!parsed.success) {
        invalid += 1;
        continue;
      }
      const { chamber, district, vacant_until: vacantUntil } = parsed.data;
      let state = jurisdiction;
      let level: 'federal' | 'state' = 'state';
      let houseDistrictCode: string | null = null;
      if (jurisdiction === 'US') {
        level = 'federal';
        if (chamber === 'lower') {
          const match = US_HOUSE_DISTRICT.exec(district);
          if (match === null) {
            invalid += 1;
            continue;
          }
          state = (match[1] ?? '').toUpperCase();
          const code = (match[2] ?? '').toUpperCase();
          houseDistrictCode = code === 'AL' || code === 'AT-LARGE' ? '00' : code.padStart(2, '0');
        } else if (chamber === 'upper') {
          const match = US_SENATE_DISTRICT.exec(district);
          if (match === null) {
            invalid += 1;
            continue;
          }
          state = (match[1] ?? '').toUpperCase();
        } else {
          invalid += 1;
          continue;
        }
      }
      const dedupeKey = `${jurisdiction}|${chamber}|${district}|${vacantUntil}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      vacancies.push({
        jurisdiction,
        state,
        level,
        chamber,
        district,
        houseDistrictCode,
        vacantUntil,
      });
    }
  }

  vacancies.sort(compareVacancies);
  return { vacancies, invalid };
}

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
        start_date: RoleDateValue.optional(),
        end_date: RoleDateValue.optional(),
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
      startDate: role.start_date?.exact ?? null,
      endDate: role.end_date?.exact ?? null,
      ...(role.start_date?.partial !== undefined && role.start_date.partial !== null
        ? { partialStartDate: role.start_date.partial }
        : {}),
      ...(role.end_date?.partial !== undefined && role.end_date.partial !== null
        ? { partialEndDate: role.end_date.partial }
        : {}),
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
  const leftEnd = a.endDate ?? a.partialEndDate ?? '9999-12-31';
  const rightEnd = b.endDate ?? b.partialEndDate ?? '9999-12-31';
  const leftStart = a.startDate ?? a.partialStartDate ?? '';
  const rightStart = b.startDate ?? b.partialStartDate ?? '';
  if (leftStart !== '' && rightStart !== '' && leftStart !== rightStart) {
    return leftStart < rightStart ? -1 : 1;
  }
  if (leftEnd !== rightEnd) {
    return leftEnd < rightEnd ? -1 : 1;
  }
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
  /** Vacant seats declared in the archive root `settings.yml` (state legislative and federal). */
  readonly vacancies: readonly OpenStatesVacancy[];
  /** Entries in `settings.yml` that failed validation. */
  readonly vacanciesInvalid: number;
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
  let vacancies: readonly OpenStatesVacancy[] = [];
  let vacanciesInvalid = 0;
  const embedded: { commit: string | null } = { commit: null };
  const entries = readTarGz(
    selected.stream,
    (path) => LEGISLATURE_PATH.test(path) || SETTINGS_PATH.test(path),
    {
      onGlobalHeader(records) {
        embedded.commit = records.get('comment') ?? null;
      },
    },
  );
  try {
    for await (const entry of entries) {
      if (SETTINGS_PATH.test(entry.path)) {
        const parsedSettings = parseOpenStatesSettingsVacancies(
          Buffer.from(entry.bytes).toString('utf8'),
        );
        vacancies = parsedSettings.vacancies;
        vacanciesInvalid += parsedSettings.invalid;
        continue;
      }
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
      vacancies: vacancies.length,
    });
  }
  return {
    key: selected.key,
    edition: selected.edition,
    commit: selected.commit,
    ...(selected.retainedAt === null ? {} : { retainedAt: selected.retainedAt }),
    people,
    invalid,
    vacancies,
    vacanciesInvalid,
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
