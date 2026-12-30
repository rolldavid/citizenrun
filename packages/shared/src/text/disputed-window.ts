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

/** The tracks of a few, each heard only where none before it is: who is not on the ballot, who holds the seat. */
const SIDE_TRACKS: readonly string[] = ['write_in', 'incumbent'];

/**
 * The tracks that speak for a day everybody goes by: the ordinary ones. The write-in track speaks only
 * where there is no ordinary one, and the incumbent track only where there is neither: a dispute about
 * them never takes the day of everybody else away, and their agreement never makes that day sure.
 */
export function speakingTracks<T extends { track: string }>(tracks: readonly T[]): readonly T[] {
  const ordinary = tracks.filter(({ track }) => !SIDE_TRACKS.includes(track));
  if (ordinary.length > 0) return ordinary;
  const side = SIDE_TRACKS.find((kind) => tracks.some(({ track }) => track === kind));
  return tracks.filter(({ track }) => track === side);
}

/** The closing day a track is sure of, or the first and the last one its sources give. */
export type TrackDays = {
  track: string;
  closesOn: string | null;
  unsettled: WindowDispute['closes'];
};

/**
 * The first and the last day the sources give in place of `day`, by the tracks that speak for it; null
 * while they do not differ on it. One track whose sources give that very day and another is enough. A
 * day that only lies between two of them stands where another speaking track is sure of it.
 */
export function dayDispute(day: string, tracks: readonly TrackDays[]): WindowDispute['closes'] {
  const speaking = speakingTracks(tracks);
  const holding = speaking.flatMap(({ unsettled }) =>
    unsettled !== null && unsettled.first <= day && day <= unsettled.last ? [unsettled] : [],
  );
  const given = holding.some(({ first, last }) => first === day || last === day);
  if (!given && speaking.some(({ closesOn }) => closesOn === day)) return null;
  const days = holding.flatMap(({ first, last }) => [first, last]).sort();
  const [first] = days;
  const last = days.at(-1);
  return first === undefined || last === undefined ? null : { first, last };
}

/**
 * What the sources differ on for an election's main dates, by the tracks that give them and speak for
 * everybody (`speakingTracks`): one disputed track among them is enough. Without its tracks every
 * entry counts.
 */
export function headlineDispute(
  main: Window & { petitionDue?: string | null },
  tracks: readonly WindowTrack[],
  conflict: WindowConflicts,
): WindowDispute {
  const giving = (gives: (track: WindowTrack) => boolean): Found[] =>
    speakingTracks(tracks.filter(gives)).map(({ track }) => found(conflict, track));
  const closing = giving((track) => track.closesOn === main.closesOn);
  if (closing.length === 0) {
    const parts = found(conflict, null);
    return disputeOf(main, { ...parts, closes: main.closesOn !== null && parts.closes });
  }
  const due = main.petitionDue ?? null;
  return disputeOf(main, {
    // With no closing day on file there is none that the sources could differ from.
    closes: main.closesOn !== null && closing.some((parts) => parts.closes),
    // An hour goes with its day: one given for a disputed day is not sure either.
    hour: giving(
      (track) => track.closesOn === main.closesOn && track.closesTime === main.closesTime,
    ).some((parts) => parts.hour || parts.closes),
    opens: giving(
      (track) => track.closesOn === main.closesOn && track.opensOn === main.opensOn,
    ).some((parts) => parts.opens),
    petition: giving((track) => (track.petitionDue ?? null) === due).some(
      (parts) => parts.petition,
    ),
    days: closing.flatMap(({ days }) => days),
    hours: closing.flatMap(({ hours }) => hours),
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
