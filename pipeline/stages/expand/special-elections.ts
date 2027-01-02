// Verified special-election and dated-city-vote expansion and filing-track builders backed by
// `data/special-elections.yaml`. Supports `special`, `general`, and `primary` contests (default
// `'special'`) without duplicating rules-generated elections and attaches verified filing windows
// onto matching contests by office, date, kind, and party.
import { classifyTurnout } from '@citizenrun/rules';
import { BElectionSchema, BFilingTrackSchema, BOfficeSchema, kebab } from '@citizenrun/shared';
import type { BElection, BFilingTrack, BOffice } from '@citizenrun/shared';
import type { SpecialElectionEntry } from '../../lib/data-files.ts';
import { checkTrackDates } from '../../lib/plausibility.ts';
import type { WindowContest } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { seatKeyOf } from './local-cycles.ts';
import { turnoutKey } from './turnout.ts';

export type SpecialElectionUnit = {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
};

export type SpecialElectionContest = {
  readonly sourceKey: string;
  readonly officeKey: string;
  readonly date: string;
  readonly kind: SpecialElectionEntry['kind'];
  readonly party: SpecialElectionEntry['party'];
  readonly electsOutright: boolean;
  readonly seatsUp: number | null;
};

export type SpecialElectionsBuildResult = {
  readonly elections: readonly BElection[];
  readonly contestsBySlug: ReadonlyMap<string, readonly SpecialElectionContest[]>;
  readonly seatsByElectionKey: ReadonlyMap<string, number>;
  readonly matched: number;
  readonly unmatched: number;
  readonly unmatchedIds: readonly string[];
  readonly skippedDuplicate: number;
  readonly attachedToExisting: number;
};

export type SpecialFilingTracksResult = {
  readonly tracks: readonly BFilingTrack[];
  readonly implausible: readonly { readonly sourceKey: string; readonly check: string }[];
  readonly matchedElections: number;
};

const UNIT_SUFFIX_RE =
  /\s+(?:city|town|village|township|charter township|borough|county|parish|municipality)$/iu;

function normalizeUnitName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:city|town|village|charter township|township|county)\s+of\s+/iu, '')
    .replace(UNIT_SUFFIX_RE, '')
    .replace(/\s+/gu, ' ');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function matchesSeatLabel(
  ref: OfficeRefRow,
  office: Pick<BOffice, 'title'> | undefined,
  seatLabel: string,
): boolean {
  const wantedKebab = kebab(seatLabel);
  const seatKey = seatKeyOf(ref);
  if (seatKey !== null && (seatKey === wantedKebab || seatKey.endsWith(`-${wantedKebab}`))) {
    return true;
  }
  const districtSuffix = ref.district_key.slice(ref.district_key.lastIndexOf(':') + 1);
  if (districtSuffix === wantedKebab) {
    return true;
  }
  if (office !== undefined) {
    const pattern = new RegExp(`(?:^|\\b)${escapeRegex(seatLabel.trim())}(?:\\b|$)`, 'iu');
    if (pattern.test(office.title)) {
      return true;
    }
  }
  return false;
}

/** True when `ref` represents a whole board rather than an individual district/ward seat. */
function isWholeBoardRef(ref: OfficeRefRow): boolean {
  return seatKeyOf(ref) === null && !ref.district_key.startsWith('ward:');
}

/**
 * Resolves one verified special-election or dated-contest entry to all matching `OfficeRefRow`s.
 * When `target.all_seats === true` (city-wide municipal general votes covering every district and
 * at-large council seat), returns every matching ref in deterministic slug order; otherwise fails
 * closed unless exactly one ref matches.
 */
export function matchSpecialElectionRefs(
  entry: SpecialElectionEntry,
  refs: readonly OfficeRefRow[],
  officesBySlug: ReadonlyMap<string, Pick<BOffice, 'slug' | 'title'>>,
  unitsByKey: ReadonlyMap<string, SpecialElectionUnit>,
): readonly OfficeRefRow[] {
  const { target } = entry;
  if (target.office_slug !== undefined) {
    const exact = refs.filter((ref) => ref.slug === target.office_slug);
    return exact.length === 1 ? exact : [];
  }

  const wantedUnit =
    target.jurisdiction_name !== undefined ? normalizeUnitName(target.jurisdiction_name) : null;

  const unitMatches = refs.filter((ref) => {
    if (ref.office_type_id !== target.office_type_id) return false;
    if (target.template_key !== undefined && ref.template_key !== target.template_key) return false;
    if (target.district_key !== undefined && ref.district_key !== target.district_key) return false;
    if (
      target.jurisdiction_kind !== undefined &&
      ref.jurisdiction_kind !== target.jurisdiction_kind
    ) {
      return false;
    }
    if (wantedUnit !== null) {
      const unit = unitsByKey.get(ref.jurisdiction_key);
      if (unit === undefined || normalizeUnitName(unit.name) !== wantedUnit) {
        return false;
      }
    }
    return true;
  });

  if (target.seat_label === undefined) {
    if (target.all_seats === true && unitMatches.length > 0) {
      return [...unitMatches].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    }
    return unitMatches.length === 1 ? unitMatches : [];
  }

  const seatMatches = unitMatches.filter((ref) => {
    const office = officesBySlug.get(ref.slug);
    return matchesSeatLabel(ref, office, target.seat_label ?? '');
  });
  if (seatMatches.length === 1) {
    return seatMatches;
  }
  if (seatMatches.length > 1) {
    return [];
  }

  // An office stored as one board (not split into per-seat/ward refs) may carry a special or
  // primary vote for a named seat with `seat_label` acting as the seat note.
  if (unitMatches.length === 1) {
    const only = unitMatches[0];
    if (only !== undefined && isWholeBoardRef(only)) {
      return [only];
    }
  }
  return [];
}

/**
 * Resolves one verified special-election or dated-contest entry to its single matching
 * `OfficeRefRow`. Allows a whole-board office to carry a seat-specific `seat_label` note when
 * only that one board-level office exists for the unit, and fails closed (returns `null`) when
 * zero or multiple refs match.
 */
export function matchSpecialElectionRef(
  entry: SpecialElectionEntry,
  refs: readonly OfficeRefRow[],
  officesBySlug: ReadonlyMap<string, Pick<BOffice, 'slug' | 'title'>>,
  unitsByKey: ReadonlyMap<string, SpecialElectionUnit>,
): OfficeRefRow | null {
  const matched = matchSpecialElectionRefs(entry, refs, officesBySlug, unitsByKey);
  return matched.length === 1 ? (matched[0] ?? null) : null;
}

/**
 * Builds verified `BElection` rows (`special`, `general`, or `primary`) for one state from
 * `data/special-elections.yaml`. When a contest with the same `(office, date, kind, party)`
 * `source_key` already exists in `existingElections` (for example from state rules), no duplicate
 * `BElection` is emitted and the contest is counted in `attachedToExisting` so stage 5 can attach
 * its verified filing window cleanly.
 */
export function buildSpecialElections(input: {
  readonly state: string;
  readonly entries: readonly SpecialElectionEntry[];
  readonly refs: readonly OfficeRefRow[];
  readonly offices: readonly Pick<BOffice, 'slug' | 'title'>[];
  readonly units: readonly SpecialElectionUnit[];
  readonly existingElections: readonly BElection[];
}): SpecialElectionsBuildResult {
  const stateEntries = input.entries.filter((entry) => entry.state === input.state);
  if (stateEntries.length === 0) {
    return {
      elections: [],
      contestsBySlug: new Map(),
      seatsByElectionKey: new Map(),
      matched: 0,
      unmatched: 0,
      unmatchedIds: [],
      skippedDuplicate: 0,
      attachedToExisting: 0,
    };
  }

  const officesBySlug = new Map(input.offices.map((office) => [office.slug, office]));
  const unitsByKey = new Map(input.units.map((unit) => [unit.key, unit]));
  const existingKeys = new Set(input.existingElections.map((election) => election.source_key));
  const seenKeys = new Set(existingKeys);
  const seenOfficeDates = new Set(
    input.existingElections.map((election) => `${election.office_key}|${election.election_date}`),
  );

  const elections: BElection[] = [];
  const contestsBySlug = new Map<string, SpecialElectionContest[]>();
  const seatsByElectionKey = new Map<string, number>();
  const unmatchedIds: string[] = [];
  const pendingPrimaries: {
    readonly entry: SpecialElectionEntry;
    readonly matchedRefs: readonly OfficeRefRow[];
  }[] = [];
  let matched = 0;
  let unmatched = 0;
  let skippedDuplicate = 0;
  let attachedToExisting = 0;

  for (const entry of stateEntries) {
    if (entry.election_date === null) {
      continue;
    }
    const matchedRefs = matchSpecialElectionRefs(entry, input.refs, officesBySlug, unitsByKey);
    if (matchedRefs.length === 0) {
      unmatched += 1;
      unmatchedIds.push(entry.id);
      continue;
    }
    matched += 1;

    if (
      entry.primary_date !== null &&
      entry.kind !== 'primary' &&
      entry.primary_date !== entry.election_date
    ) {
      pendingPrimaries.push({ entry, matchedRefs });
    }

    const contest = { date: entry.election_date, kind: entry.kind, party: entry.party };
    const turnoutClass = classifyTurnout({
      date: entry.election_date,
      state: input.state,
      kind: entry.kind,
      party: entry.party,
      concurrentTopOffice: null,
    });
    const meta = {
      source_url: entry.source_url,
      quote: entry.quote,
      confidence: 'medium' as const,
      checked_at: `${entry.verified_on}T00:00:00.000Z`,
      ...(entry.rule_citation !== null ? { rule_citation: entry.rule_citation } : {}),
    };

    for (const ref of matchedRefs) {
      const sourceKey = `${ref.slug}|${turnoutKey(contest)}`;
      seenOfficeDates.add(`${ref.slug}|${entry.election_date}`);
      if (entry.seats !== null) {
        seatsByElectionKey.set(sourceKey, entry.seats);
      }
      const list = contestsBySlug.get(ref.slug) ?? [];
      if (!list.some((c) => c.sourceKey === sourceKey)) {
        list.push({
          sourceKey,
          officeKey: ref.slug,
          date: entry.election_date,
          kind: entry.kind,
          party: entry.party,
          electsOutright: entry.elects_outright,
          seatsUp: entry.seats,
        });
        contestsBySlug.set(ref.slug, list);
      }
      if (seenKeys.has(sourceKey)) {
        skippedDuplicate += 1;
        if (existingKeys.has(sourceKey)) {
          attachedToExisting += 1;
        }
        continue;
      }
      seenKeys.add(sourceKey);

      elections.push(
        BElectionSchema.parse({
          source_key: sourceKey,
          office_key: ref.slug,
          election_date: entry.election_date,
          kind: entry.kind,
          party: entry.party,
          turnout_class: turnoutClass,
          deadline_conflict: null,
          elects_outright: entry.elects_outright,
          field_meta: { election_date: meta },
        }),
      );
    }
  }

  // Pass 2: emit `primary` rows from `primary_date` when no separate entry already covers that
  // seat on that primary date.
  for (const { entry, matchedRefs } of pendingPrimaries) {
    const primaryDate = entry.primary_date;
    if (primaryDate === null) continue;
    const primaryContest = { date: primaryDate, kind: 'primary' as const, party: entry.party };
    const primaryTurnoutClass = classifyTurnout({
      date: primaryDate,
      state: input.state,
      kind: 'primary',
      party: entry.party,
      concurrentTopOffice: null,
    });
    // Louisiana's open primary elects outright on a majority; standard primaries narrow to the general/special.
    const primaryElectsOutright = entry.state === 'LA';
    const primaryQuote =
      entry.primary_conditional && !/\bif needed\b/iu.test(entry.quote)
        ? `${entry.quote} (Primary held only if needed.)`
        : entry.quote;
    const primaryMeta = {
      source_url: entry.source_url,
      quote: primaryQuote,
      confidence: entry.primary_conditional ? ('low' as const) : ('medium' as const),
      checked_at: `${entry.verified_on}T00:00:00.000Z`,
      ...(entry.rule_citation !== null ? { rule_citation: entry.rule_citation } : {}),
    };

    for (const ref of matchedRefs) {
      const sourceKey = `${ref.slug}|${turnoutKey(primaryContest)}`;
      const officeDateKey = `${ref.slug}|${primaryDate}`;
      if (seenKeys.has(sourceKey) || seenOfficeDates.has(officeDateKey)) {
        if (existingKeys.has(sourceKey)) {
          skippedDuplicate += 1;
          attachedToExisting += 1;
        }
        continue;
      }
      seenKeys.add(sourceKey);
      seenOfficeDates.add(officeDateKey);

      if (entry.seats !== null) {
        seatsByElectionKey.set(sourceKey, entry.seats);
      }
      const list = contestsBySlug.get(ref.slug) ?? [];
      if (!list.some((c) => c.sourceKey === sourceKey)) {
        list.push({
          sourceKey,
          officeKey: ref.slug,
          date: primaryDate,
          kind: 'primary',
          party: entry.party,
          electsOutright: primaryElectsOutright,
          seatsUp: entry.seats,
        });
        contestsBySlug.set(ref.slug, list);
      }

      elections.push(
        BElectionSchema.parse({
          source_key: sourceKey,
          office_key: ref.slug,
          election_date: primaryDate,
          kind: 'primary',
          party: entry.party,
          turnout_class: primaryTurnoutClass,
          deadline_conflict: null,
          elects_outright: primaryElectsOutright,
          field_meta: { election_date: primaryMeta },
        }),
      );
    }
  }

  return {
    elections,
    contestsBySlug,
    seatsByElectionKey,
    matched,
    unmatched,
    unmatchedIds,
    skippedDuplicate,
    attachedToExisting,
  };
}

type ElectingCandidate = {
  readonly date: string;
  readonly kind: string;
  readonly electsOutright: boolean;
  readonly seatsUp: number | null;
};

/**
 * Updates `seats_up_next` on stage 4's non-placeholder, sized offices from the earliest electing
 * contest on or after `today` across `buildElections` (including `local-cycles` and NC municipal
 * `seats_up`) and `buildSpecialElections` (carrying `entry.seats`). When both sources date the
 * same contest, an explicit `seats` count from `data/special-elections.yaml` takes precedence.
 */
export function applySeatsUpNext(input: {
  readonly offices: readonly BOffice[];
  readonly contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>;
  readonly specialContestsBySlug: ReadonlyMap<string, readonly SpecialElectionContest[]>;
  readonly today: string;
}): readonly BOffice[] {
  if (input.contestsBySlug.size === 0 && input.specialContestsBySlug.size === 0) {
    return input.offices;
  }
  let changed = false;
  const nextOffices: BOffice[] = [];
  for (const office of input.offices) {
    if (office.placeholder || office.seat_count_known === false || office.seats_known === false) {
      nextOffices.push(office);
      continue;
    }
    const base = input.contestsBySlug.get(office.slug) ?? [];
    const special = input.specialContestsBySlug.get(office.slug) ?? [];
    if (base.length === 0 && special.length === 0) {
      nextOffices.push(office);
      continue;
    }
    const byKey = new Map<string, ElectingCandidate>();
    for (const c of base) {
      byKey.set(`${c.date}|${c.kind}|${c.party ?? ''}`, {
        date: c.date,
        kind: c.kind,
        electsOutright: c.electsOutright,
        seatsUp: c.seatsUp,
      });
    }
    for (const c of special) {
      const k = `${c.date}|${c.kind}|${c.party ?? ''}`;
      const existing = byKey.get(k);
      if (existing === undefined || c.seatsUp !== null) {
        byKey.set(k, {
          date: c.date,
          kind: c.kind,
          electsOutright: c.electsOutright,
          seatsUp: c.seatsUp ?? existing?.seatsUp ?? null,
        });
      }
    }
    let next: ElectingCandidate | null = null;
    for (const c of byKey.values()) {
      if (c.date < input.today || !(c.kind === 'general' || c.electsOutright)) {
        continue;
      }
      if (next === null || c.date < next.date) {
        next = c;
      }
    }
    if (next === null || next.seatsUp === null) {
      nextOffices.push(office);
      continue;
    }
    if (office.body_size !== null && next.seatsUp > office.body_size) {
      nextOffices.push(office);
      continue;
    }
    const seatsUpNext = next.seatsUp;
    if (
      seatsUpNext === office.seats_up_next ||
      (office.vacant_seats_up_next !== null && seatsUpNext < office.vacant_seats_up_next)
    ) {
      nextOffices.push(office);
      continue;
    }
    changed = true;
    nextOffices.push(BOfficeSchema.parse({ ...office, seats_up_next: seatsUpNext }));
  }
  return changed ? nextOffices : input.offices;
}

function refCompatibleWithTarget(ref: OfficeRefRow, entry: SpecialElectionEntry): boolean {
  const { target } = entry;
  if (target.office_slug !== undefined) {
    return ref.slug === target.office_slug;
  }
  if (ref.office_type_id !== target.office_type_id) return false;
  if (target.template_key !== undefined && ref.template_key !== target.template_key) return false;
  if (target.district_key !== undefined && ref.district_key !== target.district_key) return false;
  if (
    target.jurisdiction_kind !== undefined &&
    ref.jurisdiction_kind !== target.jurisdiction_kind
  ) {
    return false;
  }
  return true;
}

function matchEntryCandidates(
  election: BElection,
  candidates: readonly SpecialElectionEntry[],
  ref: OfficeRefRow | undefined,
  allowQuotePrefix: boolean,
): SpecialElectionEntry | null {
  if (candidates.length === 0) return null;

  // 1. Exact office slug match (works for both rules-generated and YAML-emitted contests).
  const bySlug = candidates.filter((entry) => entry.target.office_slug === election.office_key);
  if (bySlug.length === 1) {
    return bySlug[0] ?? null;
  }
  if (bySlug.length > 1) {
    return null;
  }

  // 2. Exact source_url + quote match from field_meta.election_date (contests emitted by stage 4).
  const meta = election.field_meta['election_date'];
  if (meta?.source_url !== null && meta?.source_url !== undefined && meta.quote !== null) {
    const metaQuote = meta.quote;
    const byMeta = candidates.filter(
      (entry) =>
        entry.source_url === meta.source_url &&
        (entry.quote === metaQuote || (allowQuotePrefix && metaQuote.startsWith(entry.quote))) &&
        (ref === undefined || refCompatibleWithTarget(ref, entry)),
    );
    if (byMeta.length === 1) {
      return byMeta[0] ?? null;
    }
  }

  // 3. Structural ref match (for rules-generated contests matched by district_key/template_key).
  if (ref !== undefined) {
    const byRef = candidates.filter(
      (entry) =>
        entry.target.office_slug === undefined &&
        (entry.target.district_key !== undefined || entry.target.template_key !== undefined) &&
        refCompatibleWithTarget(ref, entry),
    );
    if (byRef.length === 1) {
      return byRef[0] ?? null;
    }
  }

  return null;
}

/**
 * Matches one `BElection` (`special`, `general`, or `primary`) back to its verified
 * `SpecialElectionEntry` by office, date, kind, and party. Supports contests emitted directly by
 * `buildSpecialElections` (including `primary` rows derived from `primary_date`) as well as
 * contests already emitted by state rules.
 */
export function findSpecialEntryForElection(
  election: BElection,
  entries: readonly SpecialElectionEntry[],
  ref?: OfficeRefRow,
): SpecialElectionEntry | null {
  if (election.kind !== 'special' && election.kind !== 'general' && election.kind !== 'primary') {
    return null;
  }
  const sameContest = entries.filter(
    (entry) =>
      entry.kind === election.kind &&
      entry.election_date === election.election_date &&
      entry.party === election.party,
  );
  const direct = matchEntryCandidates(election, sameContest, ref, false);
  if (direct !== null) return direct;

  if (election.kind === 'primary') {
    const fromPrimaryDate = entries.filter(
      (entry) =>
        entry.kind !== 'primary' &&
        entry.primary_date === election.election_date &&
        entry.party === election.party,
    );
    return matchEntryCandidates(election, fromPrimaryDate, ref, true);
  }

  return null;
}

/**
 * Builds verified `BFilingTrack` rows for elections matched to `data/special-elections.yaml`
 * (`special`, `general`, or `primary`), checking plausibility dates via `checkTrackDates` and
 * skipping any track key already emitted.
 */
export function buildSpecialFilingTracks(input: {
  readonly state: string;
  readonly entries: readonly SpecialElectionEntry[];
  readonly elections: readonly BElection[];
  readonly existingTrackKeys: ReadonlySet<string>;
  readonly refs?: readonly OfficeRefRow[];
}): SpecialFilingTracksResult {
  const stateEntries = input.entries.filter((entry) => entry.state === input.state);
  if (stateEntries.length === 0) {
    return { tracks: [], implausible: [], matchedElections: 0 };
  }

  const refsBySlug = new Map((input.refs ?? []).map((ref) => [ref.slug, ref]));
  const seen = new Set(input.existingTrackKeys);
  const tracks: BFilingTrack[] = [];
  const implausible: { sourceKey: string; check: string }[] = [];
  let matchedElections = 0;

  for (const election of input.elections) {
    const entry = findSpecialEntryForElection(
      election,
      stateEntries,
      refsBySlug.get(election.office_key),
    );
    if (entry === null) continue;
    matchedElections += 1;

    const checkedAt = `${entry.verified_on}T00:00:00.000Z`;
    for (const filing of entry.filing) {
      const sourceKey = `${election.source_key}|${filing.track}`;
      if (seen.has(sourceKey)) continue;

      const failure = checkTrackDates(
        {
          opens_on: filing.opens_on,
          closes_on: filing.closes_on,
          petition_opens: filing.petition_opens,
          petition_due: filing.petition_due,
        },
        election.election_date,
      );
      if (failure !== null) {
        implausible.push({ sourceKey, check: failure.check });
        continue;
      }

      seen.add(sourceKey);
      tracks.push(
        BFilingTrackSchema.parse({
          source_key: sourceKey,
          election_key: election.source_key,
          track: filing.track,
          opens_on: filing.opens_on,
          closes_on: filing.closes_on,
          closes_time: filing.closes_time,
          petition_opens: filing.petition_opens,
          petition_due: filing.petition_due,
          fee_cents: filing.fee_cents,
          signatures: filing.signatures,
          where_to_file: filing.where_to_file,
          basis: filing.basis,
          source_url: entry.source_url,
          quote: entry.quote,
          rule_citation: filing.rule_citation ?? entry.rule_citation,
          confidence: 'medium',
          checked_at: checkedAt,
          field_meta: {},
        }),
      );
    }
  }

  return { tracks, implausible, matchedElections };
}
