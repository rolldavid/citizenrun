import { electionWindow, sentOrNull, sureWindow, trackDispute } from '@citizenrun/shared';
import type { FieldMeta, RunPlan } from '@citizenrun/shared';

import type { CalendarEventKind } from '@/platform/calendar';

export type RunCalendarEvent = {
  kind: 'opens' | 'deadline' | 'petition' | 'election' | 'report';
  date: string;
  closesTime: string | null;
  timezone: string | null;
  sourceUrl: string | null;
  /** The election day was worked out and no source states it yet. */
  expected?: boolean;
  /** Of a `report` alone: its key and name, and whether the agency's calendar gives another day. */
  report?: { key: string; name: string };
};

/** The name of an event within its plan, the same while its date moves: its kind, or the report's key. */
export function calendarEventKey(event: RunCalendarEvent): CalendarEventKind {
  return event.kind === 'report' ? `report-${event.report?.key ?? ''}` : event.kind;
}

/** A day that was worked out or estimated (D-073, D-942). */
function isExpected(proof: FieldMeta | null): boolean {
  return proof !== null && (proof.confidence === 'low' || sentOrNull(proof.derived) !== null);
}

/**
 * The plan's four all-day dates in the order opens, deadline, petition, election, then its reports by
 * due date. A null date is left out, and so is a day or an hour two sources give two values for
 * (D-1175). No election gives [].
 */
export function calendarEventsOf(plan: RunPlan): RunCalendarEvent[] {
  // L-ics: the same dates the calendar file carries. No clock is read and no Date is built.
  const election = plan.election;
  if (election === null) {
    return [];
  }
  const events: RunCalendarEvent[] = [];
  const push = (
    kind: RunCalendarEvent['kind'],
    date: string | null | undefined,
    rest: Omit<RunCalendarEvent, 'kind' | 'date'>,
  ): void => {
    if (date !== null && date !== undefined) {
      events.push({ kind, date, ...rest });
    }
  };
  const track = plan.track;
  if (track !== null) {
    const timezone = track.timezone;
    const dispute = trackDispute(track, plan.deadlineConflict);
    const sure = sureWindow(track, dispute);
    push('opens', sure.opensOn, {
      closesTime: null,
      timezone,
      sourceUrl: track.fieldMeta.opensOn?.sourceUrl ?? null,
    });
    push('deadline', sure.closesOn, {
      closesTime: sure.closesTime,
      timezone,
      sourceUrl: track.fieldMeta.closesOn?.sourceUrl ?? track.sourceUrl,
    });
    push('petition', dispute.petition ? null : track.petitionDue, {
      closesTime: null,
      timezone,
      sourceUrl: track.fieldMeta.petitionDue?.sourceUrl ?? null,
    });
  } else {
    const deadline = election.filingDeadline;
    const timezone = deadline?.timezone ?? null;
    const { dispute, ...main } = electionWindow({
      ...election,
      deadlineConflict: plan.deadlineConflict,
    });
    const sure = sureWindow(main, dispute);
    push('opens', sure.opensOn, { closesTime: null, timezone, sourceUrl: null });
    push('deadline', sure.closesOn, { closesTime: sure.closesTime, timezone, sourceUrl: null });
    push('petition', dispute.petition ? null : election.petitionDue, {
      closesTime: null,
      timezone,
      sourceUrl: null,
    });
  }
  push('election', election.electionDate, {
    closesTime: null,
    timezone: null,
    sourceUrl: election.electionDateMeta?.sourceUrl ?? null,
    ...(isExpected(election.electionDateMeta) ? { expected: true } : {}),
  });
  for (const report of plan.financeReports) {
    // A plan kept from before reports had keys has none, and one with no key could be added twice.
    const key = sentOrNull<string>(report.key);
    // A due day the agency's own calendar gives differently is no entry.
    if (key !== null && report.calendarAgrees !== false) {
      push('report', report.dueOn, {
        closesTime: null,
        timezone: null,
        sourceUrl: report.sourceUrl,
        report: { key, name: report.name },
      });
    }
  }
  return events;
}
