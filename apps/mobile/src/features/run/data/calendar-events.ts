import type { RunPlan } from '@citizenrun/shared';

export type RunCalendarEvent = {
  kind: 'opens' | 'deadline' | 'petition' | 'election';
  date: string;
  closesTime: string | null;
  timezone: string | null;
  sourceUrl: string | null;
};

/** The plan's four all-day dates in the order opens, deadline, petition, election; a null date is left out; no election gives []. */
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
    push('opens', track.opensOn, {
      closesTime: null,
      timezone,
      sourceUrl: track.fieldMeta.opensOn?.sourceUrl ?? null,
    });
    push('deadline', track.closesOn, {
      closesTime: track.closesTime,
      timezone,
      sourceUrl: track.fieldMeta.closesOn?.sourceUrl ?? track.sourceUrl,
    });
    push('petition', track.petitionDue, {
      closesTime: null,
      timezone,
      sourceUrl: track.fieldMeta.petitionDue?.sourceUrl ?? null,
    });
  } else {
    const deadline = election.filingDeadline;
    const timezone = deadline?.timezone ?? null;
    push('opens', election.filingOpens, { closesTime: null, timezone, sourceUrl: null });
    push('deadline', deadline?.date, {
      closesTime: deadline?.time ?? null,
      timezone,
      sourceUrl: null,
    });
    push('petition', election.petitionDue, { closesTime: null, timezone, sourceUrl: null });
  }
  push('election', election.electionDate, {
    closesTime: null,
    timezone: null,
    sourceUrl: election.electionDateMeta?.sourceUrl ?? null,
  });
  return events;
}
