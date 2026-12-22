// Dates measure source verification only. A visit, a populated field, or a second
// scan of the same evidence cannot satisfy a request to check the source again.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { CalendarField } from '../../templates/calendar-evidence.ts';
import type { Receipt } from './feedback.ts';

const clock = z.strictObject({ due: IsoDateSchema, verified: IsoDateSchema.optional() });
export const exceptionsSchema = z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/u), clock);
type Clock = z.infer<typeof clock>;
export type PayCheck = {
  office: string;
  unit: string;
  type: string;
  district: string | null;
  seats: number;
  checked: string;
  unpaid: boolean;
  from: 'register' | 'template' | 'statute';
};
export type Evidence = {
  pay?: PayCheck;
  contact?: string;
  bodyPage?: string;
  /** One current source digest per distinct person on a complete, uncontested roster. */
  sourcedRoster?: string[];
  calendar?: {
    office: string;
    unit: string;
    type: string;
    district: string | null;
    seats: number;
    fields: Partial<Record<CalendarField, string>>;
  };
};

export const VERIFIED_CHECK_FIELDS = [
  'bodyPage',
  'contact',
  'sourcedRoster',
  'paySignal',
  'citedPay',
  'unpaid',
  'upcoming',
  'track',
  'filingDestination',
  'cutoffTime',
] as const;

export function verifiedChecks(
  office: string,
  row: { type: string; unit: string; district: string | null; seats: number | null },
  day: string,
  evidence: Evidence | undefined,
  receipts: ReadonlyMap<string, Receipt>,
) {
  if (!evidence) return;
  const result = new Map<string, string>();
  const pay = evidence.pay;
  if (
    pay &&
    pay.office === office &&
    pay.unit === row.unit &&
    pay.district === row.district &&
    pay.type === row.type &&
    pay.seats === row.seats &&
    pay.checked <= day
  ) {
    result.set('paySignal', pay.checked);
    result.set('citedPay', pay.checked);
    if (pay.unpaid) result.set('unpaid', pay.checked);
  }
  const calendar = evidence.calendar;
  if (
    calendar &&
    calendar.office === office &&
    calendar.unit === row.unit &&
    calendar.type === row.type &&
    calendar.district === row.district &&
    calendar.seats === row.seats &&
    calendar.fields.upcoming &&
    calendar.fields.upcoming <= day
  ) {
    for (const field of ['upcoming', 'track', 'filingDestination', 'cutoffTime'] as const) {
      const checked = calendar.fields[field];
      if (checked && checked <= calendar.fields.upcoming) result.set(field, checked);
    }
  }
  for (const field of ['contact', 'bodyPage', 'sourcedRoster'] as const) {
    const value = evidence[field];
    if (!value) continue;
    const roster = field === 'sourcedRoster';
    const digests = typeof value === 'string' ? [value] : value;
    if (
      !row.seats ||
      digests.length !== (roster ? row.seats : 1) ||
      new Set(digests).size !== digests.length
    )
      continue;
    let oldest: string | undefined;
    for (const digest of digests) {
      const receipt = receipts.get(digest);
      if (
        !receipt ||
        receipt.rejected ||
        receipt.date > day ||
        receipt.office !== office ||
        receipt.unit !== row.unit ||
        receipt.type !== row.type ||
        receipt.district !== row.district ||
        receipt.seats !== row.seats ||
        receipt.field !== (roster ? undefined : field)
      ) {
        oldest = undefined;
        break;
      }
      if (!oldest || receipt.date < oldest) oldest = receipt.date;
    }
    if (oldest) result.set(field, oldest);
  }
  return result;
}

// Most offices only need a start date. The full schedule is reproducible from
// this date and the rule. Persist only changed deadlines and bound observations.
const dayMs = 86400000;
export function stagger(start: string, office: string, field: string, days: number) {
  if (days === 1) return start;
  let seed = 2166136261;
  for (const c of office + '|' + field) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const base = Date.parse(start + 'T00:00:00Z') / dayMs;
  return new Date((base + ((((seed >>> 0) % days) - (base % days) + days) % days)) * dayMs)
    .toISOString()
    .slice(0, 10);
}
function after(day: string, days: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10);
}

export type Prior = { start: string; days: number; clock: Clock | undefined; lost: boolean };
export function deadlineChange(
  start: string,
  day: string,
  office: string,
  field: string,
  days: number,
  lost: boolean,
  verified: string | undefined,
  prior: Prior | undefined,
): Clock | undefined {
  // The common path has no per-field allocation or date arithmetic. A repeated
  // assessment keeps the first scheduled day, including dates already past.
  if (
    !verified &&
    !prior?.clock &&
    !lost &&
    (!prior || (!prior.lost && prior.start === start && prior.days === days))
  )
    return;
  const base = stagger(start, office, field, days);
  const old = prior?.clock;
  let due = prior ? (old?.due ?? stagger(prior.start, office, field, prior.days)) : base;
  if (lost) {
    if (due > day) due = day;
  } else if (verified) {
    const next = after(verified, days);
    // An older observation cannot postpone an already missed request.
    if (!old?.verified || verified > old.verified || next < due) due = next;
  } else {
    if (old?.verified && due > day) due = day;
    if (prior && days < prior.days && due > day) due = day;
  }
  // Retain the high-water mark if evidence disappears. Replaying the old
  // proof after a withdrawal must not renew its original grace period.
  const previous = old?.verified;
  const last = verified && (!previous || verified > previous) ? verified : previous;
  if (!last && due === base) return;
  return last ? { due, verified: last } : { due };
}

export function refreshCounts() {
  return { scheduled: 0, due: 0, overdue: 0, verified: 0, oldest: null as string | null };
}
export type RefreshCounts = ReturnType<typeof refreshCounts>;
export function countRefresh(stats: RefreshCounts, day: string, due: string, verified: boolean) {
  stats.scheduled++;
  if (verified) stats.verified++;
  if (due <= day) stats.due++;
  if (due < day) stats.overdue++;
  if (due <= day && (!stats.oldest || due < stats.oldest)) stats.oldest = due;
}
export function combineRefresh(target: RefreshCounts, next: RefreshCounts) {
  for (const key of ['scheduled', 'due', 'overdue', 'verified'] as const) target[key] += next[key];
  if (next.oldest && (!target.oldest || next.oldest < target.oldest)) target.oldest = next.oldest;
}
export function refreshLine(stats: RefreshCounts) {
  return (
    'Source checks across office fields: ' +
    String(stats.scheduled) +
    ' scheduled, ' +
    String(stats.due) +
    ' due including ' +
    String(stats.overdue) +
    ' overdue' +
    (stats.oldest ? ' (oldest due ' + stats.oldest + ')' : '') +
    '. ' +
    String(stats.verified) +
    ' tied to current publication and exact source observations. These include applicability reviews and are not a coverage percentage.'
  );
}
