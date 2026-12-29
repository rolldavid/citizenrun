import { isRosterReadKept, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import {
  SUSSEX_COMMITTEE,
  SUSSEX_REPUBLICAN_COMMITTEE,
  sussexMember,
  sussexPeriod,
  sussexRepublicanMember,
  sussexRepublicanUnit,
  sussexUnit,
} from '../../sources/state-local-rosters/nj-sussex.ts';
import { SUSSEX_2026, reviewedSussexPairs } from '../expand/nj-sussex.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';

type SussexPartyConfig = {
  readonly party: 'democratic' | 'republican';
  readonly unit: string;
  readonly unitName: string;
  readonly directory: string;
  readonly asOf: string;
  readonly bodyPage: string;
  readonly sourceUrl: string;
  readonly makeProof: (label: string, full: string, day: string) => ReturnType<typeof sussexMember>;
};

const SUSSEX_PARTIES: readonly SussexPartyConfig[] = [
  {
    party: 'democratic',
    unit: 'party:NJ:34037:democratic',
    unitName: sussexUnit,
    directory: SUSSEX_COMMITTEE.key,
    asOf: '2026-11-09',
    bodyPage: SUSSEX_2026.democratic,
    sourceUrl: SUSSEX_COMMITTEE.url,
    makeProof: (label, full, day) => sussexMember(label, full, day),
  },
  {
    party: 'republican',
    unit: 'party:NJ:34037:republican',
    unitName: sussexRepublicanUnit,
    directory: SUSSEX_REPUBLICAN_COMMITTEE.key,
    asOf: '2026-05-18',
    bodyPage: SUSSEX_2026.republican,
    sourceUrl: SUSSEX_REPUBLICAN_COMMITTEE.url,
    makeProof: (label, full, day) => sussexRepublicanMember(label, full, day),
  },
];

function confirmed(cfg: SussexPartyConfig, row: DirectoryHolder, day: string) {
  if (
    row.read_on !== day ||
    row.as_of !== cfg.asOf ||
    !row.name ||
    !row.seat ||
    row.unit_name !== cfg.unitName ||
    row.unit_kind !== null ||
    row.roster_party !== cfg.party ||
    row.source_url !== cfg.sourceUrl ||
    row.body_page !== cfg.bodyPage ||
    row.unit_site !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    row.term_years !== null ||
    row.body_name !== null ||
    row.body_size !== null ||
    row.meeting_schedule !== null ||
    row.role !== null ||
    row.saved_at ||
    row.council_term
  )
    return null;
  const label = row.quote.split(' … ')[3];
  if (!label) return null;
  const proof = cfg.makeProof(label, row.name, day);
  if (
    !proof?.holder ||
    row.quote !== proof.quote ||
    row.seat !== proof.seat ||
    row.office_title !== proof.officeTitle ||
    row.first !== proof.holder.first ||
    row.middle !== proof.holder.middle ||
    row.last !== proof.holder.last ||
    row.suffix !== proof.holder.suffix
  )
    return null;
  return nameKey(row.first, row.last);
}

function placeParty(
  cfg: SussexPartyConfig,
  input: Parameters<typeof philadelphiaSeats>[0],
  placed: Map<DirectoryHolder, { unit: string; slug: string }>,
) {
  const resolved = resolveDirectoryCheckOnDay(
    {
      read_at: input.checkedAt,
      payload: {
        outcomes: input.outcomes ?? {},
        ...(input.attemptedAt === undefined ? {} : { attempted_at: input.attemptedAt }),
        ...(input.retainedChecks === undefined ? {} : { retained_checks: input.retainedChecks }),
      },
    },
    cfg.directory,
    input.today,
  );
  const units = input.units.filter((u) => u.source_key === cfg.unit),
    party = units[0];
  if (
    !input.refs ||
    !input.records ||
    !party ||
    units.length !== 1 ||
    party.name !== cfg.unitName ||
    party.kind !== 'party' ||
    party.state !== 'NJ' ||
    resolved === null ||
    !sussexPeriod(input.today) ||
    !sussexPeriod(resolved.day) ||
    Date.parse(resolved.at) < Date.parse(SUSSEX_2026.checkedAt) ||
    !isRosterReadKept(resolved.day, input.today)
  )
    return;
  const { day } = resolved;

  // Recheck the complete reviewed key-to-label relation on staged offices.
  // A partial refresh cannot move an observation to a renamed precinct.
  const targets = new Map<string, string>(),
    pairs: [string, string][] = [];
  const prefix = cfg.unitName + ' County Committee Member, Precinct ';
  for (const ref of input.refs) {
    if (
      ref.jurisdiction_key !== cfg.unit ||
      ref.office_type_id !== 'party-precinct-committee' ||
      ref.ramp !== 'precinct'
    )
      continue;
    const record = input.records.get(ref.slug);
    if (!record || record.placeholder) return;
    if (
      !record.title.startsWith(prefix) ||
      !record.partisan ||
      record.district_key !== ref.district_key ||
      ref.jurisdiction_kind !== 'party' ||
      ref.county_geoid !== '34037' ||
      ref.origin !== 's04-expand' ||
      ref.party !== cfg.party ||
      ref.party_selection !== 'primary_ballot' ||
      ref.partisan !== true ||
      ref.template_key !== 'county-committee-member' ||
      ref.schedule !== 'nj_party_county_committee' ||
      ref.track_set !== 'nj_party_county_committee' ||
      ref.seats !== 2 ||
      ref.template_seats !== 2 ||
      ref.identity !== cfg.unit + '|county-committee-member|' + ref.district_key
    )
      return;
    const label = record.title.slice(prefix.length);
    if (targets.has(label)) return;
    pairs.push([ref.district_key, label]);
    targets.set(label, ref.slug);
  }
  if (!reviewedSussexPairs(pairs) || new Set(targets.values()).size !== targets.size) return;

  const rows = input.rows.filter((row) => row.directory === cfg.directory);
  if (new Set(rows.map((row) => row.as_of)).size !== 1) return;
  const groups = new Map<string, DirectoryHolder[]>(),
    names = new Map<string, number>();
  for (const row of rows) {
    const key = nameKey(row.first, row.last);
    if (key) names.set(key, (names.get(key) ?? 0) + 1);
    if (!row.seat) continue;
    const group = groups.get(row.seat) ?? [];
    group.push(row);
    groups.set(row.seat, group);
  }
  for (const [label, group] of groups) {
    const slug = targets.get(label);
    if (
      !slug ||
      group.length > 2 ||
      group.some((r) => {
        const key = confirmed(cfg, r, day);
        return !key || names.get(key) !== 1;
      })
    )
      continue;
    for (const row of group) placed.set(row, { unit: cfg.unit, slug });
  }
}

export function sussexSeats(input: Parameters<typeof philadelphiaSeats>[0]) {
  const placed = new Map<DirectoryHolder, { unit: string; slug: string }>();
  for (const cfg of SUSSEX_PARTIES) {
    if (input.rows.some((row) => row.directory === cfg.directory)) {
      placeParty(cfg, input, placed);
    }
  }
  return placed;
}
