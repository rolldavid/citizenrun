// List-page watch scheduler and CSV loader for filing forms:
// Watches each form's listing page weekly by default, automatically switching to daily
// when `today >= windowOpensOn - 30 days && today <= windowClosesOn`.
import { readFile } from 'node:fs/promises';
import { IsoDateSchema, STATE_CODES, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { FormEntry } from './collect.ts';

const KNOWN_STATE_CODES: ReadonlySet<string> = new Set(STATE_CODES);

/** Default list-page watch cadence outside filing windows: once per week. */
export const LIST_WATCH_DEFAULT_CADENCE_DAYS = 7;

/** Days before a filing window opens when list-page watching switches from weekly to daily. */
export const LIST_WATCH_DAILY_LEAD_DAYS = 30;

/** Active pre-window / open-window list-page watch cadence: once per day. */
export const LIST_WATCH_DAILY_CADENCE_DAYS = 1;

const DAY_MS = 86_400_000;

function addCalendarDays(isoDate: string, days: number): string {
  const parsed = IsoDateSchema.parse(isoDate);
  return new Date(Date.parse(`${parsed}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export const ListWatchCadenceSchema = z.enum(['weekly', 'daily']);
export type ListWatchCadence = z.infer<typeof ListWatchCadenceSchema>;

export type ListWatchScheduleInput = {
  /** Evaluation day (`YYYY-MM-DD`). */
  readonly today: string;
  /** Last checked day (`YYYY-MM-DD`), or null if never checked. */
  readonly lastCheckedOn: string | null;
  /** Filing window opening day (`YYYY-MM-DD`), or null if unknown. */
  readonly windowOpensOn: string | null;
  /** Filing window closing day (`YYYY-MM-DD`), or null if unknown. */
  readonly windowClosesOn: string | null;
};

export type ListWatchScheduleDecision = {
  readonly cadence: ListWatchCadence;
  readonly cadenceDays: number;
  readonly nextCheckOn: string;
  readonly due: boolean;
  readonly dailyWindowActive: boolean;
};

/**
 * Computes list-page watch cadence and next due date:
 * - Weekly (`7` days) by default;
 * - Daily (`1` day) when `today >= windowOpensOn - 30 days && today <= windowClosesOn`.
 */
export function evaluateListWatchSchedule(
  input: ListWatchScheduleInput,
): ListWatchScheduleDecision {
  const today = IsoDateSchema.parse(input.today);
  const lastCheckedOn =
    input.lastCheckedOn === null ? null : IsoDateSchema.parse(input.lastCheckedOn.slice(0, 10));
  const opensOn =
    input.windowOpensOn === null ? null : IsoDateSchema.parse(input.windowOpensOn.slice(0, 10));
  const closesOn =
    input.windowClosesOn === null ? null : IsoDateSchema.parse(input.windowClosesOn.slice(0, 10));

  let dailyWindowActive = false;
  if (opensOn !== null && closesOn !== null) {
    const dailyStart = addCalendarDays(opensOn, -LIST_WATCH_DAILY_LEAD_DAYS);
    dailyWindowActive = today >= dailyStart && today <= closesOn;
  } else if (opensOn !== null) {
    const dailyStart = addCalendarDays(opensOn, -LIST_WATCH_DAILY_LEAD_DAYS);
    dailyWindowActive = today >= dailyStart && today <= opensOn;
  } else if (closesOn !== null) {
    const dailyStart = addCalendarDays(closesOn, -LIST_WATCH_DAILY_LEAD_DAYS);
    dailyWindowActive = today >= dailyStart && today <= closesOn;
  }

  const cadence: ListWatchCadence = dailyWindowActive ? 'daily' : 'weekly';
  const cadenceDays = dailyWindowActive
    ? LIST_WATCH_DAILY_CADENCE_DAYS
    : LIST_WATCH_DEFAULT_CADENCE_DAYS;

  if (lastCheckedOn === null) {
    return {
      cadence,
      cadenceDays,
      nextCheckOn: today,
      due: true,
      dailyWindowActive,
    };
  }

  const nextCheckOn = addCalendarDays(lastCheckedOn, cadenceDays);
  return {
    cadence,
    cadenceDays,
    nextCheckOn,
    due: nextCheckOn <= today,
    dailyWindowActive,
  };
}

// ---------------------------------------------------------------------------------------------
// CSV loader/parser compatible with evidence/forms/forms.csv (`page_that_lists_it` column)

export const FormListWatchCsvRowSchema = z.strictObject({
  state: StateCodeSchema,
  formId: z.string().min(1).max(120).nullable(),
  title: z.string().max(300).nullable(),
  sourceUrl: SafeUrlSchema.nullable(),
  listPageUrl: SafeUrlSchema,
  windowOpensOn: IsoDateSchema.nullable(),
  windowClosesOn: IsoDateSchema.nullable(),
  nextElectionYear: z.int().min(1900).max(2100).nullable(),
});
export type FormListWatchCsvRow = z.infer<typeof FormListWatchCsvRowSchema>;

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function optionalIsoDate(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return null;
  const parsed = IsoDateSchema.safeParse(trimmed);
  return parsed.success ? parsed.data : null;
}

function optionalSafeUrl(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return null;
  const parsed = SafeUrlSchema.safeParse(trimmed);
  return parsed.success ? parsed.data : null;
}

function optionalYear(raw: string | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  if (!/^\d{4}$/u.test(trimmed)) return null;
  const year = Number.parseInt(trimmed, 10);
  return year >= 1900 && year <= 2100 ? year : null;
}

/**
 * Parses a forms watch CSV containing `page_that_lists_it` (or `list_page_url`) into validated
 * watch rows. Rows lacking a valid state code or valid HTTPS list-page URL are skipped cleanly.
 */
export function parseFormsListWatchCsv(csvText: string): FormListWatchCsvRow[] {
  const lines = csvText
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((col) => col.trim().toLowerCase());
  const colIndex = (...names: readonly string[]): number => {
    for (const name of names) {
      const idx = header.indexOf(name);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const stateIdx = colIndex('state', 'st');
  const listPageIdx = colIndex('page_that_lists_it', 'list_page_url', 'listing_page_url');
  const formIdIdx = colIndex('form_id', 'id');
  const titleIdx = colIndex('title', 'form_title', 'name');
  const sourceUrlIdx = colIndex('source_url', 'pdf_url', 'form_url', 'url');
  const opensIdx = colIndex('window_opens_on', 'opens_on', 'filing_opens_on');
  const closesIdx = colIndex('window_closes_on', 'closes_on', 'filing_closes_on');
  const nextYearIdx = colIndex('next_election_year', 'election_year', 'next_vote_year');

  if (stateIdx < 0 || listPageIdx < 0) return [];

  const rows: FormListWatchCsvRow[] = [];
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const state = (cols[stateIdx] ?? '').trim().toUpperCase();
    if (!KNOWN_STATE_CODES.has(state)) continue;
    const listPageUrl = optionalSafeUrl(cols[listPageIdx]);
    if (listPageUrl === null) continue;
    const rawFormId = formIdIdx >= 0 ? (cols[formIdIdx] ?? '').trim() : '';
    const rawTitle = titleIdx >= 0 ? (cols[titleIdx] ?? '').trim() : '';
    rows.push(
      FormListWatchCsvRowSchema.parse({
        state,
        formId: rawFormId === '' ? null : rawFormId.slice(0, 120),
        title: rawTitle === '' ? null : rawTitle.slice(0, 300),
        sourceUrl: sourceUrlIdx >= 0 ? optionalSafeUrl(cols[sourceUrlIdx]) : null,
        listPageUrl,
        windowOpensOn: opensIdx >= 0 ? optionalIsoDate(cols[opensIdx]) : null,
        windowClosesOn: closesIdx >= 0 ? optionalIsoDate(cols[closesIdx]) : null,
        nextElectionYear: nextYearIdx >= 0 ? optionalYear(cols[nextYearIdx]) : null,
      }),
    );
  }
  return rows;
}

/** Loads and parses a forms list-watch CSV from disk; returns null if the file does not exist. */
export async function loadFormsListWatchCsv(
  filePath: string,
): Promise<FormListWatchCsvRow[] | null> {
  try {
    const text = await readFile(filePath, 'utf8');
    return parseFormsListWatchCsv(text);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

export type ListPageWatchTarget = {
  readonly state: string;
  readonly listPageUrl: string;
  readonly formIds: readonly string[];
  readonly windowOpensOn: string | null;
  readonly windowClosesOn: string | null;
  readonly lastCheckedOn: string | null;
};

export type PlannedListPageWatch = ListPageWatchTarget & ListWatchScheduleDecision;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Builds list-page watch targets from registered `FormEntry` records that declare `list_page_url`
 * and/or CSV watch rows, deduplicating by `(state, listPageUrl)` and evaluating weekly vs daily
 * cadence for `today`.
 */
export function planListPageWatches(input: {
  readonly today: string;
  readonly entries?: readonly {
    readonly state: string;
    readonly entry: Pick<FormEntry, 'id' | 'list_page_url'>;
    readonly windowOpensOn?: string | null;
    readonly windowClosesOn?: string | null;
  }[];
  readonly csvRows?: readonly FormListWatchCsvRow[];
  readonly lastCheckedByUrl?: ReadonlyMap<string, string | null>;
}): PlannedListPageWatch[] {
  type Bucket = {
    state: string;
    listPageUrl: string;
    formIds: Set<string>;
    windowOpensOn: string | null;
    windowClosesOn: string | null;
  };
  const buckets = new Map<string, Bucket>();

  const upsert = (
    state: string,
    listPageUrl: string,
    formId: string | null,
    opensOn: string | null,
    closesOn: string | null,
  ) => {
    const key = `${state}|${listPageUrl}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        state,
        listPageUrl,
        formIds: new Set<string>(),
        windowOpensOn: opensOn,
        windowClosesOn: closesOn,
      };
      buckets.set(key, bucket);
    } else {
      if (opensOn !== null && (bucket.windowOpensOn === null || opensOn < bucket.windowOpensOn)) {
        bucket.windowOpensOn = opensOn;
      }
      if (
        closesOn !== null &&
        (bucket.windowClosesOn === null || closesOn > bucket.windowClosesOn)
      ) {
        bucket.windowClosesOn = closesOn;
      }
    }
    if (formId !== null) bucket.formIds.add(formId);
  };

  for (const item of input.entries ?? []) {
    if (item.entry.list_page_url === undefined) continue;
    upsert(
      item.state,
      item.entry.list_page_url,
      item.entry.id,
      item.windowOpensOn ?? null,
      item.windowClosesOn ?? null,
    );
  }
  for (const row of input.csvRows ?? []) {
    upsert(row.state, row.listPageUrl, row.formId, row.windowOpensOn, row.windowClosesOn);
  }

  const planned: PlannedListPageWatch[] = [];
  for (const bucket of buckets.values()) {
    const lastCheckedOn = input.lastCheckedByUrl?.get(bucket.listPageUrl) ?? null;
    const schedule = evaluateListWatchSchedule({
      today: input.today,
      lastCheckedOn,
      windowOpensOn: bucket.windowOpensOn,
      windowClosesOn: bucket.windowClosesOn,
    });
    planned.push({
      state: bucket.state,
      listPageUrl: bucket.listPageUrl,
      formIds: [...bucket.formIds].sort(byteOrder),
      windowOpensOn: bucket.windowOpensOn,
      windowClosesOn: bucket.windowClosesOn,
      lastCheckedOn,
      ...schedule,
    });
  }

  return planned.sort(
    (a, b) =>
      Number(b.due) - Number(a.due) ||
      Number(b.cadence === 'daily') - Number(a.cadence === 'daily') ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.listPageUrl, b.listPageUrl),
  );
}
