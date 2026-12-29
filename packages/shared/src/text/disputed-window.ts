type Claim = { value?: string | null } | null | undefined;

/** The disagreements of an election's sources, as stored and as sent: each is about one filing track. */
export type WindowConflicts =
  | readonly { track?: string; field: string; computed?: Claim; scraped?: Claim }[]
  | null
  | undefined;

type Window = { opensOn: string | null; closesOn: string | null; closesTime: string | null };

/** The dates of one filing track, as an election's main dates are taken from them. */
export type WindowTrack = Window & { track: string; petitionDue?: string | null };

/** The parts of a filing window that sources give different values for. */
export type WindowDispute = {
  opens: boolean;
  hour: boolean;
  petition: boolean;
  /** The earliest and the latest closing day a source gives; null while they agree on it. */
  closes: { first: string; last: string } | null;
  /** The latest closing hour a source gives, where only the hour is disputed. */
  lastHour: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const HOUR = /^\d{2}:\d{2}$/u;

type Found = {
  opens: boolean;
  closes: boolean;
  hour: boolean;
  petition: boolean;
  days: string[];
  hours: string[];
};

/**
 * What the sources differ on for one track, or for all of them. An entry that names no track counts
 * for every one, and a field this build does not know is taken as the closing day.
 */
function found(conflict: WindowConflicts, track: string | null): Found {
  const parts: Found = {
    opens: false,
    closes: false,
    hour: false,
    petition: false,
    days: [],
    hours: [],
  };
  for (const entry of conflict ?? []) {
    const { field } = entry;
    const [ruled, read] = [entry.computed?.value ?? null, entry.scraped?.value ?? null];
    if (
      (track !== null && entry.track !== undefined && entry.track !== track) ||
      ruled === null ||
      read === null ||
      ruled === read
    ) {
      continue;
    }
    if (field === 'opens_on') parts.opens = true;
    else if (field === 'petition_opens' || field === 'petition_due') parts.petition = true;
    else if (field === 'closes_time') {
      parts.hour = true;
      parts.hours.push(ruled, read);
    } else {
      parts.closes = true;
      parts.days.push(ruled, read);
    }
  }
  return parts;
}

function disputeOf(window: Window, parts: Found): WindowDispute {
  const known = (values: readonly (string | null)[], form: RegExp): string[] =>
    values.filter((value): value is string => value !== null && form.test(value)).sort();
  const days = known([...parts.days, window.closesOn], DAY);
  const [first] = days;
  const last = days.at(-1);
  return {
    opens: parts.opens,
    hour: parts.hour,
    petition: parts.petition,
    closes: parts.closes && first !== undefined && last !== undefined ? { first, last } : null,
    lastHour: parts.hour ? (known([...parts.hours, window.closesTime], HOUR).at(-1) ?? null) : null,
  };
}

/** What the sources differ on for the dates of one filing track. A dispute about another track says nothing of it. */
export function trackDispute(track: WindowTrack, conflict: WindowConflicts): WindowDispute {
  return disputeOf(track, found(conflict, track.track));
}

/**
 * What the sources differ on for an election's main dates, by the tracks that close on its main day:
 * a part is disputed where it is for every track that gives it. So a dispute about the write-in
 * deadline alone never takes the day of everybody else away. Without its tracks every entry counts.
 */
export function headlineDispute(
  main: Window & { petitionDue?: string | null },
  tracks: readonly WindowTrack[],
  conflict: WindowConflicts,
): WindowDispute {
  const closing = tracks.filter((track) => track.closesOn === main.closesOn);
  if (closing.length === 0) {
    return disputeOf(main, found(conflict, null));
  }
  const every = (of: readonly WindowTrack[], isDisputed: (parts: Found) => boolean): boolean =>
    of.length > 0 && of.every((track) => isDisputed(found(conflict, track.track)));
  const own = closing.map((track) => found(conflict, track.track));
  const due = main.petitionDue ?? null;
  return disputeOf(main, {
    closes: every(closing, (parts) => parts.closes),
    // An hour goes with its day: one given for a disputed day alone is not sure either.
    hour: every(
      closing.filter((track) => track.closesTime === main.closesTime),
      (parts) => parts.hour || parts.closes,
    ),
    opens: every(
      closing.filter((track) => track.opensOn === main.opensOn),
      (parts) => parts.opens,
    ),
    petition: every(
      tracks.filter((track) => (track.petitionDue ?? null) === due),
      (parts) => parts.petition,
    ),
    days: own.flatMap(({ days }) => days),
    hours: own.flatMap(({ hours }) => hours),
  });
}

/** The main dates of an election as an answer sends them. */
type SentElection = {
  filingOpens: string | null;
  filingDeadline: { date: string; time: string | null } | null;
  petitionDue: string | null;
  tracks: readonly WindowTrack[];
  deadlineConflict: WindowConflicts;
};

/** An election's main window, and what its sources differ on. */
export function electionWindow(election: SentElection): Window & { dispute: WindowDispute } {
  const main: Window = {
    opensOn: election.filingOpens,
    closesOn: election.filingDeadline?.date ?? null,
    closesTime: election.filingDeadline?.time ?? null,
  };
  const dispute = headlineDispute(
    { ...main, petitionDue: election.petitionDue },
    election.tracks,
    election.deadlineConflict,
  );
  return { ...main, dispute };
}

/**
 * The window with every disputed part left out, and no hour without its day: what a page, a card, a
 * list, a calendar and a reminder may say. None of two values is ever picked (D-1175).
 */
export function sureWindow<W extends Window>(
  window: W,
  dispute: WindowDispute,
): Omit<W, keyof Window> & Window {
  const noDay = dispute.closes !== null;
  return {
    ...window,
    opensOn: dispute.opens ? null : window.opensOn,
    closesOn: noDay ? null : window.closesOn,
    closesTime: noDay || dispute.hour ? null : window.closesTime,
  };
}

/**
 * The window filing is called open or closed by: while a closing day or hour is disputed its latest
 * one, so that nobody is told that filing has closed while a source says that it is open.
 */
export function standingWindow<W extends Window>(
  window: W,
  dispute: WindowDispute,
): Omit<W, keyof Window> & Window {
  if (dispute.closes !== null) {
    return { ...window, closesOn: dispute.closes.last, closesTime: null };
  }
  return dispute.hour ? { ...window, closesTime: dispute.lastHour } : { ...window };
}
