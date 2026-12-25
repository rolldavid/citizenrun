// The iCalendar builder (L-ics, D-070, D-252). Server only: the root entry never re-exports it.
import ical from 'ical-generator';
import { BRAND } from '../brand.ts';
import { formatLocalTime } from '../i18n/format/local-time.ts';
import type { TFunction } from '../i18n/format/t-function.ts';

export type CalendarEventKind = 'opens' | 'deadline' | 'petition' | 'election';

/** A dated event's day, YYYY-MM-DD, and its https source. */
export type CalendarDate = { date: string; sourceUrl: string | null };

/** One declaration's office and dates; it carries no ballot line, party, plan or progress (INV-06). */
export type CalendarDeclaration = {
  declarationId: string;
  officeTitle: string;
  officeSlug: string;
  /** The jurisdiction's name. */
  placeName: string;
  /** The jurisdiction's zone, for the closing-time line only. */
  zone: string | null;
  opens: CalendarDate | null;
  /** `closesTime` is the track's closing time, HH:MM, or null. */
  deadline: (CalendarDate & { closesTime: string | null }) | null;
  petition: CalendarDate | null;
  election: CalendarDate | null;
  /**
   * The ISO instant these dates last changed or gave way to later ones. It never goes back, unlike
   * the check time of the date shown: the next election's may be older than the one that passed.
   */
  changedAt: string;
};

export type BuildCalendarInput = {
  /** Bound to the user's locale. */
  t: TFunction;
  /** The brand variant's display name. */
  appName: string;
  /** The host of every UID: the brand's domain, or the public URL's hostname while the domain is unset. */
  uidHost: string;
  /** The public URL, for the office-page link when a date has no source. */
  officePageBase: string;
  declarations: readonly CalendarDeclaration[];
};

/** The 12-hour refresh hint of the calendar (D-252). */
const CALENDAR_TTL_SECONDS = 43_200;
/** 2026-01-01T00:00:00Z: the epoch of SEQUENCE (L-ics). */
const SEQUENCE_EPOCH_SECONDS = 1_767_225_600;
/** SEQUENCE counts minutes since its epoch (L-ics). */
const SEQUENCE_STEP_SECONDS = 60;
const MS_PER_SECOND = 1000;
const EVENT_KINDS: readonly CalendarEventKind[] = ['opens', 'deadline', 'petition', 'election'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight UTC of a YYYY-MM-DD date; RangeError when it is not a real date. */
function utcMidnight(date: string): Date {
  const instant = new Date(`${date}T00:00:00Z`);
  if (
    !DATE_PATTERN.test(date) ||
    Number.isNaN(instant.getTime()) ||
    instant.toISOString().slice(0, 10) !== date
  ) {
    throw new RangeError('Not a calendar date.');
  }
  return instant;
}

/** An ISO instant in milliseconds; RangeError when it is not one. */
function instantMs(instant: string): number {
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) {
    throw new RangeError('Not an instant.');
  }
  return ms;
}

function dateOf(declaration: CalendarDeclaration, kind: CalendarEventKind): CalendarDate | null {
  switch (kind) {
    case 'opens':
      return declaration.opens;
    case 'deadline':
      return declaration.deadline;
    case 'petition':
      return declaration.petition;
    case 'election':
      return declaration.election;
  }
}

/** The iCalendar body for these declarations: all-day events in UTC dates, no time zone anywhere. */
export function buildCalendar(input: BuildCalendarInput): string {
  const { t } = input;
  const cal = ical({
    prodId: { company: BRAND.displayName, product: 'calendar', language: 'EN' },
    name: t('calendar:feedName', { appName: input.appName }),
    ttl: CALENDAR_TTL_SECONDS,
  });

  for (const declaration of input.declarations) {
    const vars = { office: declaration.officeTitle, place: declaration.placeName };
    const changed = instantMs(declaration.changedAt);
    const sequence = Math.max(
      0,
      Math.floor((changed / MS_PER_SECOND - SEQUENCE_EPOCH_SECONDS) / SEQUENCE_STEP_SECONDS),
    );
    for (const kind of EVENT_KINDS) {
      const value = dateOf(declaration, kind);
      if (value === null) {
        continue;
      }
      const start = utcMidnight(value.date);
      const url = value.sourceUrl ?? `${input.officePageBase}/office/${declaration.officeSlug}`;

      // One literal call per kind, so the catalog check reads every key.
      let summary: string;
      const lines: string[] = [];
      switch (kind) {
        case 'opens':
          summary = t('calendar:events.opens', vars);
          break;
        case 'deadline': {
          summary = t('calendar:events.deadline', vars);
          const closesTime = declaration.deadline?.closesTime ?? null;
          lines.push(
            closesTime === null
              ? t('calendar:closingTimeNotKnown')
              : t('calendar:closesAt', {
                  time: formatLocalTime(closesTime, declaration.zone, t),
                }),
          );
          break;
        }
        case 'petition':
          summary = t('calendar:events.petition', vars);
          break;
        case 'election':
          summary = t('calendar:events.election', vars);
          break;
      }
      lines.push(url, t('common:confirmBeforeFiling'));

      cal.createEvent({
        id: `${declaration.declarationId}-${kind}@${input.uidHost}`,
        start,
        allDay: true,
        summary,
        description: lines.join('\n'),
        url,
        stamp: new Date(changed),
        sequence,
        lastModified: new Date(changed),
      });
    }
  }

  return cal.toString();
}
