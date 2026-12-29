type Claim = { value?: string | null } | null | undefined;

/** The disagreements of an election's sources, as stored and as sent. */
export type WindowConflicts =
  readonly { field: string; computed?: Claim; scraped?: Claim }[] | null | undefined;

/** The parts of a filing window that sources of an election give different values for. */
export type DisputedWindow = { opens: boolean; closes: boolean; hour: boolean; petition: boolean };

/**
 * Which parts of the window are disputed. Such a date or hour is never said as certain, and none of
 * the two is picked: it is left out (D-1175). A conflict about a field this build does not know is
 * taken as one about the closing day.
 */
export function disputedWindow(conflict: WindowConflicts): DisputedWindow {
  const found: DisputedWindow = { opens: false, closes: false, hour: false, petition: false };
  for (const { field, computed, scraped } of conflict ?? []) {
    const [ruled, read] = [computed?.value ?? null, scraped?.value ?? null];
    if (ruled === null || read === null || ruled === read) {
      continue;
    }
    if (field === 'opens_on') found.opens = true;
    else if (field === 'closes_time') found.hour = true;
    else if (field === 'petition_opens' || field === 'petition_due') found.petition = true;
    else found.closes = true;
  }
  return found;
}

type Window = { opensOn: string | null; closesOn: string | null; closesTime: string | null };

/**
 * The window with every disputed part left out, and no hour without its day: what a page, a card, a
 * list, a calendar and a reminder may say. The one place that decides it.
 */
export function sureWindow<W extends Window>(
  window: W,
  conflict: WindowConflicts,
): Omit<W, keyof Window> & Window {
  const disputed = disputedWindow(conflict);
  return {
    ...window,
    opensOn: disputed.opens ? null : window.opensOn,
    closesOn: disputed.closes ? null : window.closesOn,
    closesTime: disputed.closes || disputed.hour ? null : window.closesTime,
  };
}
