// Post-handover meeting refresh queue backed by `data/handover-meetings.yaml`.
// Printed organizational, inaugural, and swearing-in meetings schedule a unit for:
//   - a pre-meeting baseline capture (up to 3 days before the meeting),
//   - a day-after re-read (day +1 through day +6, lifting the 7-day body-rotation rest), and
//   - a day-7 follow-up re-read (day +7 through day +14, lifting the 7-day rest again).
// Always trusts the structured `meeting_date` rather than year typos inside `meeting_title`.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';

export const HANDOVER_MEETINGS_FILE = 'handover-meetings.yaml';

const UNIT_KEY_RE = /^census:\d{1,12}$/u;
const HANDOVER_TITLE_RE =
  /\b(?:re-?organi[sz]ation(?:al)?|organi[sz]ational|re-?org|inaugural|inauguration|swearing[\s-]*in|oath\s+of\s+office)\b/iu;

export const HandoverMeetingSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: z.string().regex(UNIT_KEY_RE, 'unit_key must be census:<digits>'),
  unit_name: z.string().min(1).max(200),
  meeting_date: IsoDateSchema,
  meeting_title: z.string().min(1).max(300),
  source_url: SafeUrlSchema,
  seen_in: z.enum(['pack', 'asked_direct']),
  notes: z.string().min(1).max(500).optional(),
});
export type HandoverMeeting = z.infer<typeof HandoverMeetingSchema>;

export const HandoverMeetingsFileSchema = z
  .array(HandoverMeetingSchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const key = `${row.unit_key}|${row.meeting_date}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'unit_key'],
          message: 'duplicate handover meeting for unit and date',
        });
      }
      seen.add(key);
    });
  });

export type HandoverPhase = 'pre_baseline' | 'day_after' | 'day_seven';

export type HandoverSchedule = {
  /** Epoch ms threshold per unit_key: pages checked before this timestamp lift the 7-day rest. */
  readonly refreshSince: ReadonlyMap<string, number>;
  /** Active handover phase for each unit_key due on `todayUtc`. */
  readonly phaseByUnit: ReadonlyMap<string, HandoverPhase>;
};

const DAY_MS = 86_400_000;
const PRE_BASELINE_DAYS = 3;
const DAY_AFTER_OFFSET = 1;
const DAY_SEVEN_OFFSET = 7;
const WINDOW_END_OFFSET = 14;

/** True when a printed meeting title indicates a board handover, oath, or reorganization. */
export function isHandoverMeetingTitle(title: string): boolean {
  return HANDOVER_TITLE_RE.test(title);
}

function isoDayToMs(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`);
}

function addIsoDays(isoDate: string, days: number): string {
  return new Date(isoDayToMs(isoDate) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Computes post-meeting refresh thresholds for `todayUtc` (`YYYY-MM-DD`).
 * For each matching meeting:
 * - `[meeting_date - 3d, meeting_date]` -> `pre_baseline` (captures pre-handover roster)
 * - `[meeting_date + 1d, meeting_date + 6d]` -> `day_after` (re-reads the day after handover)
 * - `[meeting_date + 7d, meeting_date + 14d]` -> `day_seven` (follow-up re-read on day 7)
 * When multiple meetings are active for the same unit, the newest threshold wins.
 */
export function handoverRefreshThresholds(
  meetings: readonly HandoverMeeting[],
  todayUtc: string,
  state?: string,
): HandoverSchedule {
  const refreshSince = new Map<string, number>();
  const phaseByUnit = new Map<string, HandoverPhase>();
  if (!IsoDateSchema.safeParse(todayUtc).success) {
    return { refreshSince, phaseByUnit };
  }

  for (const meeting of meetings) {
    if (state !== undefined && meeting.state !== state) continue;
    const baselineStart = addIsoDays(meeting.meeting_date, -PRE_BASELINE_DAYS);
    const dayAfter = addIsoDays(meeting.meeting_date, DAY_AFTER_OFFSET);
    const daySeven = addIsoDays(meeting.meeting_date, DAY_SEVEN_OFFSET);
    const windowEnd = addIsoDays(meeting.meeting_date, WINDOW_END_OFFSET);

    let phase: HandoverPhase | null = null;
    let thresholdDay: string | null = null;

    if (todayUtc >= daySeven && todayUtc <= windowEnd) {
      phase = 'day_seven';
      thresholdDay = daySeven;
    } else if (todayUtc >= dayAfter && todayUtc < daySeven) {
      phase = 'day_after';
      thresholdDay = dayAfter;
    } else if (todayUtc >= baselineStart && todayUtc <= meeting.meeting_date) {
      phase = 'pre_baseline';
      thresholdDay = baselineStart;
    }

    if (phase === null || thresholdDay === null) continue;
    const thresholdMs = isoDayToMs(thresholdDay);
    const prev = refreshSince.get(meeting.unit_key);
    if (prev === undefined || thresholdMs > prev) {
      refreshSince.set(meeting.unit_key, thresholdMs);
      phaseByUnit.set(meeting.unit_key, phase);
    }
  }

  return { refreshSince, phaseByUnit };
}

/** Loads and validates `<dir>/handover-meetings.yaml` (or returns empty array when absent). */
export async function loadHandoverMeetings(
  dir: string = dataDir(),
): Promise<readonly HandoverMeeting[]> {
  const path = join(dir, HANDOVER_MEETINGS_FILE);
  if (!existsSync(path)) return [];
  const raw = await readFile(path, 'utf8');
  const parsed: unknown = parse(raw, { uniqueKeys: true });
  return HandoverMeetingsFileSchema.parse(parsed);
}
