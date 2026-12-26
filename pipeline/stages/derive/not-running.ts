// PIPE-derived step 2: "not running" from a candidate list read in full after the filing window of
// the office's next election closed. Absence proves nothing unless every list that covers the
// office's level ended `full` (PIPE-filings) and the window has closed; where a list with an
// incumbency flag marks nobody for the seat (D-325), that list alone is enough. Either way no row of
// those lists may have been left unread: it could be the holder's. The value is worked out here, never the holder's word, so it carries a derived proof. Pure.
import {
  SafeUrlSchema,
  nameKey,
  nameKeyReadings,
  parseName,
  sourceKeyName,
} from '@citizenrun/shared';
import type {
  BElection,
  BFiling,
  BFilingTrack,
  BOffice,
  BOfficeholder,
  BPerson,
  FieldMetaRow,
} from '@citizenrun/shared';
import {
  DERIVE_STAGE,
  bump,
  byteOrder,
  isCurrentHolder,
  isSingleSeat,
  proofEvidence,
} from './output.ts';
import type { Counts, DerivedFact } from './output.ts';

/** An office's level for list coverage: local takes a list that covers local offices (PIPE-filings). */
export type CoverageLevel = 'federal' | 'state' | 'local';

/** One registered filings source of the state, with its newest `full` snapshot when it has one. */
export type FilingSourceView = {
  readonly id: string;
  /** The levels the source's list covers. */
  readonly covers: ReadonlySet<CoverageLevel>;
  /** The newest attempt ended `full`: a snapshot exists and no failure is newer. */
  readonly full: boolean;
  /** Rows of the snapshot that could not be read; a `full` one may have a few. */
  readonly rowErrors: number;
  readonly url: string | null;
  readonly fetchedAt: string | null;
  readonly rows: readonly BFiling[];
};

export type NotRunningInput = {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly levelOf: (office: BOffice) => CoverageLevel;
  readonly elections: readonly BElection[];
  readonly tracks: readonly BFilingTrack[];
  /** Every holder of the state, sourced and derived. */
  readonly holders: readonly BOfficeholder[];
  readonly people: ReadonlyMap<string, BPerson>;
  readonly sources: readonly FilingSourceView[];
  /** The list on which nobody is flagged incumbent for the holder's seat, by holder key (stage 8). */
  readonly unflagged: ReadonlyMap<string, { url: string | null; checkedAt: string }>;
};

const MAX_INPUTS = 10;

function words(key: string | null): string[] {
  return key === null ? [] : key.split(' ');
}

/**
 * The folded keys of a filing row's name: from its name parts (a two-part surname read with or
 * without its hyphen), and from its whole name. Its words hold each hyphenated name both split and
 * joined, so `Ortiz-Lane` elsewhere stands for `ortiz`, `lane` and `ortizlane`.
 */
function rowKeys(row: BFiling): { full: Set<string>; words: Set<string> } {
  const parts = parseName(row.raw.name, 'auto');
  const full = [nameKey(row.raw.first_name, row.raw.last_name), ...nameKeyReadings(parts)];
  const all = [
    ...full,
    nameKey(row.raw.name, null),
    sourceKeyName(row.raw.first_name, row.raw.last_name),
    sourceKeyName(row.raw.name, null),
  ];
  return {
    full: new Set(full.filter((key): key is string => key !== null)),
    words: new Set(all.flatMap(words)),
  };
}

/** The holder's name key, and the last words its family name is written with (split and joined). */
function holderKey(
  person: BPerson | undefined,
): { readonly key: string; readonly last: readonly string[] } | null {
  if (person === undefined) return null;
  const parts =
    person.first_name !== null || person.last_name !== null
      ? { first: person.first_name, last: person.last_name }
      : parseName(person.name, 'auto');
  const key = nameKey(parts.first, parts.last);
  if (key === null) return null;
  const last = [key, sourceKeyName(parts.first, parts.last)].flatMap((value) => {
    const word = words(value).at(-1);
    return word === undefined ? [] : [word];
  });
  return { key, last };
}

/** The office's elections on its next election day (today or later), by key. */
function nextElections(elections: readonly BElection[], today: string): BElection[] {
  const upcoming = elections.filter((election) => election.election_date >= today);
  const day = upcoming.map((election) => election.election_date).sort()[0];
  return upcoming
    .filter((election) => election.election_date === day)
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * `not_running` facts on the current holders whose seat is up at their office's next election
 * (PIPE-derived step 2), each with its derived proof.
 */
export function notRunning(input: NotRunningInput): { facts: DerivedFact[]; counts: Counts } {
  const counts: Counts = {};
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const electionsByOffice = new Map<string, BElection[]>();
  for (const election of input.elections) {
    const list = electionsByOffice.get(election.office_key) ?? [];
    list.push(election);
    electionsByOffice.set(election.office_key, list);
  }
  const tracksByElection = new Map<string, BFilingTrack[]>();
  for (const track of input.tracks) {
    const list = tracksByElection.get(track.election_key) ?? [];
    list.push(track);
    tracksByElection.set(track.election_key, list);
  }
  const sources = [...input.sources].sort((a, b) => byteOrder(a.id, b.id));
  const facts: DerivedFact[] = [];
  const holders = [...input.holders]
    .filter((holder) => isCurrentHolder(holder, input.today))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));

  for (const holder of holders) {
    const unflagged = input.unflagged.get(holder.source_key);
    const office = offices.get(holder.office_key);
    if (office === undefined) continue;
    if (holder.seat_up_next !== true && !isSingleSeat(office)) continue;
    const next = nextElections(electionsByOffice.get(office.slug) ?? [], input.today);
    const first = next[0];
    if (first === undefined) continue;
    const day = first.election_date;
    const tracks = next.flatMap((election) => tracksByElection.get(election.source_key) ?? []);
    if (
      tracks.length === 0 ||
      !tracks.every((track) => track.closes_on !== null && track.closes_on < input.today)
    ) {
      continue;
    }
    const level = input.levelOf(office);
    const covering = sources.filter((source) => source.covers.has(level));
    if (unflagged === undefined && !covering.every((source) => source.full)) continue;
    const onDay = sources.flatMap((source) =>
      source.full || unflagged !== undefined
        ? source.rows.filter((row) => row.raw.election_date === day)
        : [],
    );
    const listings = covering.filter((source) =>
      source.rows.some((row) => row.raw.election_date === day && row.office_hint === office.slug),
    );
    const listing = listings[0];
    if (listing === undefined) continue;
    const allRead = (unflagged === undefined ? covering : listings).every(
      (source) => source.rowErrors === 0,
    );
    const named = holderKey(input.people.get(holder.person_key));
    if (named === null) continue;
    const officeRows = onDay.filter((row) => row.office_hint === office.slug);
    let value: boolean | null = null;
    if (officeRows.some((row) => rowKeys(row).full.has(named.key))) {
      value = false;
    } else if (
      allRead &&
      !onDay.some((row) => {
        const rowWords = rowKeys(row).words;
        return named.last.some((word) => rowWords.has(word));
      })
    ) {
      value = true;
    }
    if (value === null) {
      bump(counts, 'not_running_unknown');
      continue;
    }
    const { url, checkedAt } = unflagged ?? { url: listing.url, checkedAt: listing.fetchedAt };
    const meta: FieldMetaRow = {
      source_url: SafeUrlSchema.safeParse(url).success ? url : null,
      quote: null,
      confidence: 'low',
      checked_at: checkedAt ?? `${input.today}T00:00:00.000Z`,
      derived: {
        rule: 'no_filing_after_close',
        inputs: next.slice(0, MAX_INPUTS).map((election) => election.source_key),
      },
    };
    facts.push({
      table: 'officeholders',
      key: holder.source_key,
      field: 'not_running',
      value,
      evidence: proofEvidence(value, meta),
      origin: DERIVE_STAGE,
      meta,
    });
    bump(counts, value ? 'not_running_true' : 'not_running_false');
  }
  return { facts, counts };
}
