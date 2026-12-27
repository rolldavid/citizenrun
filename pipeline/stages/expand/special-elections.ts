// Verified special-election expansion and filing-track builders backed by `data/special-elections.yaml`.
// Emits backward-compatible `BElection` (kind `'special'`) and `BFilingTrack` rows without
// modifying bundle schemas or duplicating regular elections or rules-generated tracks.
import { classifyTurnout } from '@citizenrun/rules';
import { BElectionSchema, BFilingTrackSchema, kebab } from '@citizenrun/shared';
import type { BElection, BFilingTrack, BOffice } from '@citizenrun/shared';
import type { SpecialElectionEntry } from '../../lib/data-files.ts';
import { checkTrackDates } from '../../lib/plausibility.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { seatKeyOf } from './local-cycles.ts';
import { turnoutKey } from './turnout.ts';

export type SpecialElectionUnit = {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
};

export type SpecialElectionsBuildResult = {
  readonly elections: readonly BElection[];
  readonly matched: number;
  readonly unmatched: number;
  readonly skippedDuplicate: number;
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

/**
 * Resolves one verified special-election entry to its single matching `OfficeRefRow`.
 * Fails closed (returns `null`) when zero or multiple refs match.
 */
export function matchSpecialElectionRef(
  entry: SpecialElectionEntry,
  refs: readonly OfficeRefRow[],
  officesBySlug: ReadonlyMap<string, Pick<BOffice, 'slug' | 'title'>>,
  unitsByKey: ReadonlyMap<string, SpecialElectionUnit>,
): OfficeRefRow | null {
  const { target } = entry;
  if (target.office_slug !== undefined) {
    const exact = refs.filter((ref) => ref.slug === target.office_slug);
    return exact.length === 1 ? (exact[0] ?? null) : null;
  }

  const wantedUnit =
    target.jurisdiction_name !== undefined ? normalizeUnitName(target.jurisdiction_name) : null;

  const matches = refs.filter((ref) => {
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
    if (target.seat_label !== undefined) {
      const office = officesBySlug.get(ref.slug);
      if (!matchesSeatLabel(ref, office, target.seat_label)) {
        return false;
      }
    }
    return true;
  });

  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * Builds verified `BElection` rows (kind `'special'`) for one state from `data/special-elections.yaml`,
 * skipping any special election whose `source_key` already exists in `existingElections` and never
 * duplicating or colliding with regular elections.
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
    return { elections: [], matched: 0, unmatched: 0, skippedDuplicate: 0 };
  }

  const officesBySlug = new Map(input.offices.map((office) => [office.slug, office]));
  const unitsByKey = new Map(input.units.map((unit) => [unit.key, unit]));
  const seenKeys = new Set(input.existingElections.map((election) => election.source_key));

  const elections: BElection[] = [];
  let matched = 0;
  let unmatched = 0;
  let skippedDuplicate = 0;

  for (const entry of stateEntries) {
    if (entry.election_date === null) {
      continue;
    }
    const ref = matchSpecialElectionRef(entry, input.refs, officesBySlug, unitsByKey);
    if (ref === null) {
      unmatched += 1;
      continue;
    }
    matched += 1;

    const contest = { date: entry.election_date, kind: 'special' as const, party: entry.party };
    const sourceKey = `${ref.slug}|${turnoutKey(contest)}`;
    if (seenKeys.has(sourceKey)) {
      skippedDuplicate += 1;
      continue;
    }
    seenKeys.add(sourceKey);

    const turnoutClass = classifyTurnout({
      date: entry.election_date,
      state: input.state,
      kind: 'special',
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

    elections.push(
      BElectionSchema.parse({
        source_key: sourceKey,
        office_key: ref.slug,
        election_date: entry.election_date,
        kind: 'special',
        party: entry.party,
        turnout_class: turnoutClass,
        deadline_conflict: null,
        elects_outright: entry.elects_outright,
        field_meta: { election_date: meta },
      }),
    );
  }

  return { elections, matched, unmatched, skippedDuplicate };
}

/**
 * Matches one emitted special `BElection` back to its `SpecialElectionEntry` via the verified
 * election date, party, source URL, and quote carried in `field_meta.election_date`.
 */
export function findSpecialEntryForElection(
  election: BElection,
  entries: readonly SpecialElectionEntry[],
): SpecialElectionEntry | null {
  if (election.kind !== 'special') return null;
  const meta = election.field_meta['election_date'];
  if (meta?.source_url === null || meta?.source_url === undefined || meta.quote === null) {
    return null;
  }
  const matches = entries.filter(
    (entry) =>
      entry.election_date === election.election_date &&
      entry.party === election.party &&
      entry.source_url === meta.source_url &&
      entry.quote === meta.quote,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/**
 * Builds verified `BFilingTrack` rows for special elections emitted from `data/special-elections.yaml`,
 * checking plausibility dates via `checkTrackDates` and skipping any track key already emitted.
 */
export function buildSpecialFilingTracks(input: {
  readonly state: string;
  readonly entries: readonly SpecialElectionEntry[];
  readonly elections: readonly BElection[];
  readonly existingTrackKeys: ReadonlySet<string>;
}): SpecialFilingTracksResult {
  const stateEntries = input.entries.filter((entry) => entry.state === input.state);
  if (stateEntries.length === 0) {
    return { tracks: [], implausible: [], matchedElections: 0 };
  }

  const seen = new Set(input.existingTrackKeys);
  const tracks: BFilingTrack[] = [];
  const implausible: { sourceKey: string; check: string }[] = [];
  let matchedElections = 0;

  for (const election of input.elections) {
    const entry = findSpecialEntryForElection(election, stateEntries);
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
