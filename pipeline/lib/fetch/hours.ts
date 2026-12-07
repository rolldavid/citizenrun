// Election night (D-331; D-882 removed the business-hours rule), and the window in which a results
// host whose terms allow it is read on election night (D-945).

/** The zone of a request with no state, or a state with no zone entry. */
export const FALLBACK_ZONE = 'America/New_York';

const ELECTION_NIGHT_START_HOUR = 17; // D-331
const ELECTION_NIGHT_END_HOUR = 6; // D-331

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, found);
  }
  return found;
}

type LocalTime = { date: string; hour: number; minutes: number };

function localTime(nowMs: number, zone: string): LocalTime {
  const parts = new Map<string, string>();
  for (const part of formatter(zone).formatToParts(new Date(nowMs))) {
    parts.set(part.type, part.value);
  }
  return {
    date: `${parts.get('year') ?? ''}-${parts.get('month') ?? ''}-${parts.get('day') ?? ''}`,
    hour: Number(parts.get('hour') ?? '0') % 24,
    minutes: (Number(parts.get('hour') ?? '0') % 24) * 60 + Number(parts.get('minute') ?? '0'),
  };
}

function dayBefore(date: string): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
}

/** From 17:00 local on a listed election date until 06:00 local the next day. */
export function isElectionNight(
  nowMs: number,
  zone: string,
  electionDates: readonly string[],
): boolean {
  if (electionDates.length === 0) {
    return false;
  }
  const local = localTime(nowMs, zone);
  if (local.hour >= ELECTION_NIGHT_START_HOUR && electionDates.includes(local.date)) {
    return true;
  }
  return local.hour < ELECTION_NIGHT_END_HOUR && electionDates.includes(dayBefore(local.date));
}

/** `HH:MM` as minutes since midnight; null when it is not a time of day. */
function minutesOf(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(time);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

/**
 * True from `pollsCloseLocal` (`HH:MM`, local) on a listed election date until 06:00 local the next
 * day: the window in which a results host with `election_night_reads` is read (D-945). False
 * without a readable poll-closing time.
 */
export function electionNightAllowed(input: {
  readonly electionDates: readonly string[];
  readonly now: number;
  readonly zone: string;
  readonly pollsCloseLocal: string | null;
}): boolean {
  const close = input.pollsCloseLocal === null ? null : minutesOf(input.pollsCloseLocal);
  if (close === null || input.electionDates.length === 0) {
    return false;
  }
  const local = localTime(input.now, input.zone);
  if (local.minutes >= close && input.electionDates.includes(local.date)) {
    return true;
  }
  return (
    local.hour < ELECTION_NIGHT_END_HOUR && input.electionDates.includes(dayBefore(local.date))
  );
}
