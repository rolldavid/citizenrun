// Office coverage and seat coverage answer different questions. A single
// multi-member board can provide one office link and dozens of missing names.
// Keep the counters anonymous. The distinct identities exist only in the scan.
export type HolderEvidence = 'expired' | 'linked' | 'sourced';

export function retainEvidence(
  roster: Map<string, HolderEvidence>,
  person: string,
  expired: boolean,
  sourced: boolean,
) {
  const next = expired ? 'expired' : sourced ? 'sourced' : 'linked';
  const old = roster.get(person);
  if (old === undefined || old === 'expired' || next === 'sourced') roster.set(person, next);
}

function emptyCounts() {
  return {
    offices: 0,
    linked: 0,
    complete: 0,
    seats: 0,
    identified: 0,
    supported: 0,
    disputed: 0,
    disputedSeats: 0,
    unresolvedDistricts: 0,
  };
}

export type SeatCounts = ReturnType<typeof emptyCounts>;
type Office = {
  type: string;
  placeholder: boolean;
  seatCountKnown?: boolean;
  seats: number;
};

export function seatCoverage() {
  const overall = emptyCounts();
  const named = emptyCounts();
  const publicOffices = emptyCounts();
  const partyOffices = emptyCounts();
  const groups = new Map<string, SeatCounts>();
  function add(
    state: string,
    office: Office,
    people: ReadonlyMap<string, HolderEvidence> | undefined,
  ) {
    const { type, placeholder, seatCountKnown, seats } = office;
    const sized = !placeholder && seatCountKnown !== false;
    const key = state + ' / ' + type;
    const group = groups.get(key) ?? emptyCounts();
    groups.set(key, group);
    const party = type === 'party-precinct-committee' || type === 'party-committee';
    let linked = 0,
      sourced = 0;
    if (people) {
      for (const evidence of people.values()) {
        if (evidence !== 'expired') linked++;
        if (evidence === 'sourced') sourced++;
      }
    }
    // A surplus is a conflict on a sized office, never evidence that the first N names are correct.
    // An unsized stub (`placeholder: true` or `seatCountKnown: false`, `seats: 1`) can legally hold
    // a full roster from one official source without turning the board disputed; cap its identified
    // seat credit at `seats` so seat totals are never inflated.
    const conflict = sized && linked > seats;
    const complete = sized && people?.size === seats && sourced === seats;
    const unsizedBoard = !placeholder && seatCountKnown === false;
    for (const counts of [
      overall,
      party ? partyOffices : publicOffices,
      group,
      ...(placeholder ? [] : [named]),
    ]) {
      counts.offices++;
      counts.linked += Number(linked > 0);
      counts.complete += Number(complete);
      if (unsizedBoard) {
        counts.unresolvedDistricts += seats;
        continue;
      }
      counts.seats += seats;
      if (!sized) counts.unresolvedDistricts += seats;
      if (conflict) {
        counts.disputed++;
        counts.disputedSeats += seats;
      } else {
        counts.identified += !sized ? Math.min(linked, seats) : linked;
        if (!placeholder) counts.supported += sourced;
      }
    }
    // Prioritize direct collection only when this office has a usable capacity.
    // Placeholder districts and collisions have their own resolution paths.
    return { complete, missingEvidence: !sized || conflict ? 0 : seats - sourced };
  }
  return { overall, named, publicOffices, partyOffices, groups, add };
}
type Coverage = ReturnType<typeof seatCoverage>;

function percentage(n: number, d: number) {
  return d ? ((100 * n) / d).toFixed(2) + '%' : '—';
}
const gap = (n: number, hits: number) => Math.max(0, n - Math.floor(n / 20) - hits);

export function seatSummary(coverage: Coverage): string[] {
  const { overall, named, publicOffices, partyOffices, groups } = coverage;
  const amount = (n: number) => n.toLocaleString('en-US');
  const row = (label: string, c: SeatCounts) =>
    '| ' +
    [
      label,
      amount(c.linked) + ' / ' + amount(c.offices),
      percentage(c.linked, c.offices),
      amount(c.complete),
      amount(c.identified) + ' / ' + amount(c.seats),
      percentage(c.identified, c.seats),
      amount(c.supported),
      amount(c.disputed),
      amount(gap(c.seats, c.supported)),
    ].join(' | ') +
    ' |';
  const ranked = [...groups]
    .filter(([, c]) => gap(c.seats, c.supported) > 0)
    .sort(
      ([a, x], [b, y]) =>
        gap(y.seats, y.supported) - gap(x.seats, x.supported) || a.localeCompare(b),
    );
  return [
    '### Current holder coverage',
    '',
    'A link counts an office once. Seats count distinct people, excluding ended terms and all names on overfilled rosters. Sourced seats require a direct source on an established office. Complete rosters also require the modeled headcount. Unknown vacancies remain in scope.',
    '',
    '| Scope | Offices linked | Share | Complete rosters | Seats linked | Share | Sourced seats | Overfilled offices | Sourced seats needed for 95% |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    row('All offices', overall),
    row('Public offices', publicOffices),
    row('Party offices', partyOffices),
    row('Excluding placeholders', named),
    ...ranked.slice(0, 12).map(([label, c]) => row(label, c)),
    '',
    'The last rows show the largest gaps by state and type. ' +
      amount(overall.unresolvedDistricts) +
      ' modeled seats belong to placeholder offices. ' +
      amount(overall.disputedSeats) +
      ' seats require review because the linked people outnumber the seats. These groups can overlap.',
  ];
}
