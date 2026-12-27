// Vote desk input tables (`data/vote-desk.yaml`): spring election calendars, expected paper
// schedules, and board-level seat-share estimates for local offices, plus pure join and
// missing-paper alarm helpers.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { parseDataFile, readIfPresentSync } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';

export const VOTE_DESK_FILE = 'vote-desk.yaml';

export const VOTE_DESK_PAPER_KINDS = [
  'who_filed',
  'no_vote_needed',
  'result',
  'oath_or_seating',
  'all_four',
] as const;
export type VoteDeskPaperKind = (typeof VOTE_DESK_PAPER_KINDS)[number];

export const VOTE_DESK_UNOPPOSED_CLASSES = ['A', 'A_or_B', 'B', 'C', 'none', 'unknown'] as const;
export type VoteDeskUnopposedClass = (typeof VOTE_DESK_UNOPPOSED_CLASSES)[number];

export const VOTE_DESK_VERIFICATIONS = [
  'verified_law',
  'verified_calendar',
  'referenced_table',
  'not_verified',
] as const;
export type VoteDeskVerification = (typeof VOTE_DESK_VERIFICATIONS)[number];

function isRealCalendarDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) {
    return false;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const RealIsoDateSchema = IsoDateSchema.refine(isRealCalendarDate, 'not a real calendar date');

export const VoteDeskCalendarIdSchema = z
  .string()
  .regex(/^[A-Z]{2}-\d+$/, 'not a state-numbered calendar id (e.g. MN-1)');

const VOTE_DAY_RANGE = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/;

export const VoteDeskVoteDaySchema = z.string().superRefine((value, ctx) => {
  if (value === 'none') {
    return;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (!isRealCalendarDate(value)) {
      ctx.addIssue({ code: 'custom', message: 'not a real calendar date' });
    }
    return;
  }
  const match = VOTE_DAY_RANGE.exec(value);
  if (match !== null) {
    const start = match[1] ?? '';
    const end = match[2] ?? '';
    if (!isRealCalendarDate(start) || !isRealCalendarDate(end)) {
      ctx.addIssue({ code: 'custom', message: 'vote_day range contains an invalid calendar date' });
      return;
    }
    if (start > end) {
      ctx.addIssue({ code: 'custom', message: 'vote_day range starts after it ends' });
    }
    return;
  }
  ctx.addIssue({
    code: 'custom',
    message: 'vote_day must be YYYY-MM-DD, YYYY-MM-DD to YYYY-MM-DD, or none',
  });
});

export const VoteDeskBodyCalendarSchema = z
  .strictObject({
    scope: z.literal('body_kind'),
    calendar_id: VoteDeskCalendarIdSchema,
    state: StateCodeSchema,
    kind_of_body: text(200),
    vote_day: VoteDeskVoteDaySchema,
    other_day: text(300).nullable().default(null),
    filing_first_day: text(120).nullable().default(null),
    filing_last_day: text(120).nullable().default(null),
    last_day_to_withdraw: text(120).nullable().default(null),
    write_in_rule: text(120).nullable().default(null),
    no_vote_notice_day: text(120).nullable().default(null),
    canvass_day: text(160).nullable().default(null),
    first_day_of_term: text(240).nullable().default(null),
    unopposed_class: z.enum(VOTE_DESK_UNOPPOSED_CLASSES),
    seats_up_estimated: z.int().min(0).nullable().default(null),
    open_seats_up_estimated: z.int().min(0).nullable().default(null),
    law: text(300).nullable().default(null),
    law_url: SafeUrlSchema.nullable().default(null),
    verification: z.enum(VOTE_DESK_VERIFICATIONS),
    notes: text(600).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (!entry.calendar_id.startsWith(`${entry.state}-`)) {
      ctx.addIssue({
        code: 'custom',
        path: ['calendar_id'],
        message: `calendar_id must start with ${entry.state}-`,
      });
    }
  });
export type VoteDeskBodyCalendar = z.infer<typeof VoteDeskBodyCalendarSchema>;

export const VoteDeskPlaceCalendarSchema = z.strictObject({
  scope: z.literal('place'),
  state: StateCodeSchema,
  vote_day: RealIsoDateSchema,
  place_and_offices: text(300),
  filing_first_day: text(120).nullable().default(null),
  filing_last_day: text(160).nullable().default(null),
  source_basis: text(200).nullable().default(null),
  verified: z.boolean().default(false),
  notes: text(600).nullable().default(null),
});
export type VoteDeskPlaceCalendar = z.infer<typeof VoteDeskPlaceCalendarSchema>;

export const VoteDeskCalendarEntrySchema = z.discriminatedUnion('scope', [
  VoteDeskBodyCalendarSchema,
  VoteDeskPlaceCalendarSchema,
]);
export type VoteDeskCalendarEntry = z.infer<typeof VoteDeskCalendarEntrySchema>;

export const VoteDeskPaperEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    calendar_id: VoteDeskCalendarIdSchema,
    kind_of_body: text(200),
    paper: z.enum(VOTE_DESK_PAPER_KINDS),
    seats_up_estimated: z.int().min(0).nullable().default(null),
    open_seats_now: z.int().min(0).nullable().default(null),
    open_and_up_estimated: z.int().min(0).nullable().default(null),
    law: text(300).nullable().default(null),
    first_day: RealIsoDateSchema.nullable().default(null),
    last_day: RealIsoDateSchema.nullable().default(null),
    missing_alarm_after_days: z.int().min(1).max(90).nullable().default(null),
    urls: z.array(SafeUrlSchema).max(20).default([]),
    source_pattern: text(500).nullable().default(null),
    publisher: text(200).nullable().default(null),
    shape: text(200).nullable().default(null),
    tested: text(300).nullable().default(null),
    rule: text(600),
  })
  .superRefine((entry, ctx) => {
    if ((entry.first_day === null) !== (entry.last_day === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['last_day'],
        message: 'first_day and last_day must both be set or both be null',
      });
    }
    if (entry.first_day !== null && entry.last_day !== null && entry.first_day > entry.last_day) {
      ctx.addIssue({
        code: 'custom',
        path: ['last_day'],
        message: 'first_day must be on or before last_day',
      });
    }
    if (entry.first_day === null && entry.missing_alarm_after_days !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['missing_alarm_after_days'],
        message: 'missing_alarm_after_days requires first_day and last_day',
      });
    }
  });
export type VoteDeskPaperEntry = z.infer<typeof VoteDeskPaperEntrySchema>;

export const VoteDeskSeatShareEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    kind_of_body: text(200),
    in_spring_queue: z.boolean(),
    calendar_id: VoteDeskCalendarIdSchema.nullable().default(null),
    paper_group: text(200).nullable().default(null),
    seats_modelled: z.int().min(0),
    open_seats_now: z.int().min(0),
    share_up: z.number().min(0).max(1),
    share_basis: text(300),
    open_and_up_estimated: z.int().min(0),
    share_papers_can_name: z.number().min(0).max(1),
    papers_share_basis: text(300).nullable().default(null),
    open_seats_filled_estimated: z.int().min(0),
    notes: text(400).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (entry.in_spring_queue) {
      if (entry.calendar_id === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['calendar_id'],
          message: 'an in-queue row requires calendar_id',
        });
      }
      if (entry.share_up <= 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['share_up'],
          message: 'an in-queue row must have share_up > 0',
        });
      }
    } else {
      if (entry.calendar_id !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['calendar_id'],
          message: 'a not-up row must set calendar_id to null',
        });
      }
      if (entry.paper_group !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['paper_group'],
          message: 'a not-up row must set paper_group to null',
        });
      }
      if (entry.share_up !== 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['share_up'],
          message: 'a not-up row must have share_up of 0',
        });
      }
    }
  });
export type VoteDeskSeatShareEntry = z.infer<typeof VoteDeskSeatShareEntrySchema>;

export const VoteDeskFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    season: z.string().regex(/^\d{4}-(spring|fall)$/, 'not a season key (e.g. 2027-spring)'),
    calendars: z.array(VoteDeskCalendarEntrySchema).min(1).max(2000),
    papers: z.array(VoteDeskPaperEntrySchema).min(1).max(2000),
    seats_up: z.array(VoteDeskSeatShareEntrySchema).min(1).max(2000),
  })
  .superRefine((file, ctx) => {
    const bodyCalendars = new Map<string, VoteDeskBodyCalendar>();
    const seenPlaces = new Set<string>();
    file.calendars.forEach((entry, index) => {
      if (entry.scope === 'body_kind') {
        if (bodyCalendars.has(entry.calendar_id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['calendars', index, 'calendar_id'],
            message: 'duplicate calendar_id',
          });
        }
        bodyCalendars.set(entry.calendar_id, entry);
      } else {
        const placeKey = `${entry.state}|${entry.vote_day}|${entry.place_and_offices.toLowerCase()}`;
        if (seenPlaces.has(placeKey)) {
          ctx.addIssue({
            code: 'custom',
            path: ['calendars', index, 'place_and_offices'],
            message: 'duplicate place calendar entry',
          });
        }
        seenPlaces.add(placeKey);
      }
    });

    const seenPapers = new Set<string>();
    const paperGroups = new Set<string>();
    file.papers.forEach((entry, index) => {
      const cal = bodyCalendars.get(entry.calendar_id);
      if (cal === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['papers', index, 'calendar_id'],
          message: 'unknown calendar_id in papers table',
        });
      } else if (cal.state !== entry.state) {
        ctx.addIssue({
          code: 'custom',
          path: ['papers', index, 'calendar_id'],
          message: 'paper calendar_id belongs to a different state',
        });
      }
      const key = `${entry.state}|${entry.kind_of_body.toLowerCase()}|${entry.paper}`;
      if (seenPapers.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['papers', index, 'paper'],
          message: 'duplicate paper entry for state and kind_of_body',
        });
      }
      seenPapers.add(key);
      paperGroups.add(`${entry.state}|${entry.kind_of_body.toLowerCase()}`);
    });

    const seenSeats = new Set<string>();
    file.seats_up.forEach((entry, index) => {
      const key = `${entry.state}|${entry.kind_of_body.toLowerCase()}`;
      if (seenSeats.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['seats_up', index, 'kind_of_body'],
          message: 'duplicate seats_up entry for state and kind_of_body',
        });
      }
      seenSeats.add(key);
      if (entry.calendar_id !== null) {
        const cal = bodyCalendars.get(entry.calendar_id);
        if (cal === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['seats_up', index, 'calendar_id'],
            message: 'unknown calendar_id in seats_up table',
          });
        } else if (cal.state !== entry.state) {
          ctx.addIssue({
            code: 'custom',
            path: ['seats_up', index, 'calendar_id'],
            message: 'seats_up calendar_id belongs to a different state',
          });
        }
      }
      if (entry.paper_group !== null) {
        const groupKey = `${entry.state}|${entry.paper_group.toLowerCase()}`;
        if (!paperGroups.has(groupKey)) {
          ctx.addIssue({
            code: 'custom',
            path: ['seats_up', index, 'paper_group'],
            message: 'paper_group does not match any state and kind_of_body in papers',
          });
        }
      }
    });
  });
export type VoteDeskFile = z.infer<typeof VoteDeskFileSchema>;

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return Object.freeze(value);
}

/** Loads `<dir>/vote-desk.yaml` when present, or null when absent; throws DataFileError on invalid entries. */
export function loadVoteDeskSync(dir: string = dataDir()): VoteDeskFile | null {
  const path = join(dir, VOTE_DESK_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const raw = readIfPresentSync(path);
  return raw === null ? null : deepFreeze(parseDataFile(raw, path, VoteDeskFileSchema));
}

/** Async loader for `<dir>/vote-desk.yaml`, registered in `DATA_FILE_LOADERS`. */
export function loadVoteDesk(dir: string = dataDir()): Promise<VoteDeskFile | null> {
  return Promise.resolve().then(() => loadVoteDeskSync(dir));
}

// --- Vote desk joins and missing-paper alarms ---

function normKey(state: string, label: string): string {
  return `${state.toUpperCase()}|${label.trim().toLowerCase()}`;
}

function addUtcDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

function diffUtcDays(laterIso: string, earlierIso: string): number {
  const [ly, lm, ld] = laterIso.split('-').map(Number);
  const [ey, em, ed] = earlierIso.split('-').map(Number);
  const later = Date.UTC(ly ?? 0, (lm ?? 1) - 1, ld ?? 1);
  const earlier = Date.UTC(ey ?? 0, (em ?? 1) - 1, ed ?? 1);
  return Math.round((later - earlier) / 86_400_000);
}

export type VoteDeskIndex = {
  readonly file: VoteDeskFile;
  readonly bodyCalendars: ReadonlyMap<string, VoteDeskBodyCalendar>;
  readonly papersByGroup: ReadonlyMap<string, readonly VoteDeskPaperEntry[]>;
  readonly papersByCalendar: ReadonlyMap<string, readonly VoteDeskPaperEntry[]>;
  readonly seatsByStateAndKind: ReadonlyMap<string, VoteDeskSeatShareEntry>;
};

/** Indexes a validated vote-desk file for O(1) joins across calendars, papers, and seat shares. */
export function indexVoteDesk(file: VoteDeskFile): VoteDeskIndex {
  const bodyCalendars = new Map<string, VoteDeskBodyCalendar>();
  for (const cal of file.calendars) {
    if (cal.scope === 'body_kind') {
      bodyCalendars.set(cal.calendar_id, cal);
    }
  }
  const papersByGroup = new Map<string, VoteDeskPaperEntry[]>();
  const papersByCalendar = new Map<string, VoteDeskPaperEntry[]>();
  for (const paper of file.papers) {
    const groupKey = normKey(paper.state, paper.kind_of_body);
    const groupList = papersByGroup.get(groupKey) ?? [];
    groupList.push(paper);
    papersByGroup.set(groupKey, groupList);

    const calList = papersByCalendar.get(paper.calendar_id) ?? [];
    calList.push(paper);
    papersByCalendar.set(paper.calendar_id, calList);
  }
  const seatsByStateAndKind = new Map<string, VoteDeskSeatShareEntry>();
  for (const seat of file.seats_up) {
    seatsByStateAndKind.set(normKey(seat.state, seat.kind_of_body), seat);
  }
  return {
    file,
    bodyCalendars,
    papersByGroup,
    papersByCalendar,
    seatsByStateAndKind,
  };
}

export type VoteDeskSeatPlan =
  | {
      readonly status: 'not_up';
      readonly seatRow: VoteDeskSeatShareEntry;
      readonly calendar: null;
      readonly papers: readonly [];
      readonly activePapers: readonly [];
      /** Board-level share_up is always an aggregate estimate, never a per-seat determination. */
      readonly shareIsBoardAverage: true;
    }
  | {
      readonly status: 'queued';
      readonly seatRow: VoteDeskSeatShareEntry;
      readonly calendar: VoteDeskBodyCalendar;
      readonly papers: readonly VoteDeskPaperEntry[];
      readonly activePapers: readonly VoteDeskPaperEntry[];
      /** Board-level share_up is always an aggregate estimate, never a per-seat determination. */
      readonly shareIsBoardAverage: true;
    };

/**
 * Joins `(state, kindOfBody)` across the three vote-desk tables.
 * Kinds in the not-up rows return `status: 'not_up'` so their seats leave the spring queue.
 * Queued kinds receive their calendar, board-level share estimate, full paper set, and papers
 * active on `asOf`.
 */
export function planSeatDeskEntry(
  index: VoteDeskIndex,
  query: { readonly state: string; readonly kindOfBody: string; readonly asOf: string },
): VoteDeskSeatPlan | null {
  const seatRow = index.seatsByStateAndKind.get(normKey(query.state, query.kindOfBody));
  if (seatRow === undefined) {
    return null;
  }
  if (!seatRow.in_spring_queue || seatRow.calendar_id === null) {
    return {
      status: 'not_up',
      seatRow,
      calendar: null,
      papers: [],
      activePapers: [],
      shareIsBoardAverage: true,
    };
  }
  const calendar = index.bodyCalendars.get(seatRow.calendar_id);
  if (calendar === undefined) {
    return null;
  }
  const papers =
    seatRow.paper_group !== null
      ? (index.papersByGroup.get(normKey(seatRow.state, seatRow.paper_group)) ?? [])
      : (index.papersByCalendar.get(seatRow.calendar_id) ?? []);
  const activePapers = papers.filter(
    (entry) =>
      entry.first_day !== null &&
      entry.last_day !== null &&
      entry.first_day <= query.asOf &&
      query.asOf <= entry.last_day,
  );
  return {
    status: 'queued',
    seatRow,
    calendar,
    papers,
    activePapers,
    shareIsBoardAverage: true,
  };
}

export type VoteDeskDuePaper = {
  readonly paper: VoteDeskPaperEntry;
  readonly calendar: VoteDeskBodyCalendar;
};

/** Every vote-desk paper whose `[first_day, last_day]` window covers `asOf` (`YYYY-MM-DD`). */
export function duePapersOn(file: VoteDeskFile, asOf: string): readonly VoteDeskDuePaper[] {
  const index = indexVoteDesk(file);
  const due: VoteDeskDuePaper[] = [];
  for (const paper of file.papers) {
    if (
      paper.first_day !== null &&
      paper.last_day !== null &&
      paper.first_day <= asOf &&
      asOf <= paper.last_day
    ) {
      const calendar = index.bodyCalendars.get(paper.calendar_id);
      if (calendar !== undefined) {
        due.push({ paper, calendar });
      }
    }
  }
  return due;
}

export type VoteDeskPaperObservation = {
  readonly countyKey: string;
  readonly state: string;
  readonly kindOfBody: string;
  readonly paper: VoteDeskPaperKind;
  readonly received: boolean;
};

export type VoteDeskMissingPaperAlarm = {
  readonly countyKey: string;
  readonly state: string;
  readonly calendarId: string;
  readonly kindOfBody: string;
  readonly paper: VoteDeskPaperKind;
  readonly firstDay: string;
  readonly lastDay: string;
  readonly alarmOn: string;
  readonly overdueDays: number;
  /** An empty or missing page never vacates a seat or implies nobody filed; the old holder stays. */
  readonly holdExistingHolder: true;
  /** Result papers missing 21 days after opening escalate to weekly second-door checks. */
  readonly escalateToSecondDoor: boolean;
  readonly rule: string;
};

/**
 * Evaluates county-level observations against the vote-desk paper schedule and raises alarms
 * for papers that are past due without a received document.
 *
 * - For `result` papers: fires `missing_alarm_after_days` (default 21) days after `first_day`
 *   (or after `last_day` if earlier) and marks `escalateToSecondDoor: true`.
 * - For `who_filed`, `no_vote_needed`, `oath_or_seating`, and `all_four` papers: fires
 *   `missing_alarm_after_days` (default 3) days after `last_day`.
 * - Always keeps `holdExistingHolder: true` so missing pages never clear an incumbent.
 */
export function evaluateMissingPaperAlarms(
  file: VoteDeskFile,
  observations: readonly VoteDeskPaperObservation[],
  asOf: string,
): readonly VoteDeskMissingPaperAlarm[] {
  const paperMap = new Map<string, VoteDeskPaperEntry>();
  for (const entry of file.papers) {
    paperMap.set(`${normKey(entry.state, entry.kind_of_body)}|${entry.paper}`, entry);
  }
  const alarms: VoteDeskMissingPaperAlarm[] = [];
  for (const obs of observations) {
    if (obs.received) {
      continue;
    }
    const entry = paperMap.get(`${normKey(obs.state, obs.kindOfBody)}|${obs.paper}`);
    if (entry === undefined || entry.first_day === null || entry.last_day === null) {
      continue;
    }
    const alarmOn =
      entry.paper === 'result'
        ? addUtcDays(entry.first_day, entry.missing_alarm_after_days ?? 21)
        : addUtcDays(entry.last_day, entry.missing_alarm_after_days ?? 3);
    const effectiveAlarmOn =
      entry.paper === 'result' && entry.last_day < alarmOn ? entry.last_day : alarmOn;
    if (asOf < effectiveAlarmOn) {
      continue;
    }
    alarms.push({
      countyKey: obs.countyKey,
      state: entry.state,
      calendarId: entry.calendar_id,
      kindOfBody: entry.kind_of_body,
      paper: entry.paper,
      firstDay: entry.first_day,
      lastDay: entry.last_day,
      alarmOn: effectiveAlarmOn,
      overdueDays: diffUtcDays(asOf, effectiveAlarmOn),
      holdExistingHolder: true,
      escalateToSecondDoor: entry.paper === 'result',
      rule: entry.rule,
    });
  }
  return alarms;
}
