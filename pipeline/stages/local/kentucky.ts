import {
  nameKey,
  namesShareKey,
  type BJurisdiction,
  type BOffice,
  type BResult,
} from '@citizenrun/shared';
import { namedAmong } from '../derive/moved-seats.ts';
import {
  evaluateRosterTurnover,
  isDirectoryListRefreshedAfter,
  isRosterReadKept,
  matchCertifiedWinnerForTermEnd,
  type CertifiedWinnersByOffice,
} from './roster-retention.ts';
import { listedNameParts } from './same-on-list.ts';
import {
  KY_COUNTY_TERM_END,
  kyFact,
  kyPeriod,
  kySources,
} from '../../sources/state-local-rosters/ky.ts';
import type { KyKacoWinnerRow } from '../../sources/state-local-rosters/ky-kaco-officials.ts';
import { sameOfficer } from '../../sources/state-local-rosters/same-officer.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { DirectoryRow } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

export const KY_NOV_2026_ELECTION_DATE = '2026-11-03';
export const KY_COUNTY_NEW_TERM_START = '2027-01-04';
export const KY_PVA_NEW_TERM_START = '2026-12-07';

export type KyCertifiedWinnerName = {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly full?: string | null;
  readonly nickname?: string | null;
};

export type KyCertifiedNov2026Winners = ReadonlyMap<string, readonly KyCertifiedWinnerName[]>;

const normNameToken = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .replace(/[^a-z0-9]/gu, '')
    .trim();

/**
 * Indexes certified November 3, 2026 Kentucky election winners by office slug so post-turnover
 * county association directory rows can be checked seat by seat.
 */
export function kyCertifiedNov2026WinnersByOffice(
  results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[],
): KyCertifiedNov2026Winners {
  const byOffice = new Map<string, KyCertifiedWinnerName[]>();
  for (const result of results) {
    if (
      !result.certified ||
      result.election_date !== KY_NOV_2026_ELECTION_DATE ||
      (result.kind !== 'general' && result.kind !== 'special') ||
      result.candidates === null
    ) {
      continue;
    }
    for (const candidate of result.candidates) {
      if (!candidate.winner) continue;
      const parsed = holderName(candidate.name);
      if (parsed === null || parsed.first === null || parsed.last === null) continue;
      let list = byOffice.get(result.office_key);
      if (list === undefined) {
        list = [];
        byOffice.set(result.office_key, list);
      }
      list.push({
        first: parsed.first,
        middle: parsed.middle,
        last: parsed.last,
        suffix: parsed.suffix,
        full: parsed.full,
        nickname: parsed.nickname,
      });
    }
  }
  return byOffice;
}

function printedNameOf(name: KyCertifiedWinnerName): string {
  if (name.full !== undefined && name.full !== null && name.full.trim() !== '') {
    return name.full.trim();
  }
  const parts = [
    name.first,
    name.middle,
    name.nickname ? `"${name.nickname}"` : null,
    name.last,
    name.suffix,
  ].filter((part): part is string => part !== null && part.trim() !== '');
  return parts.join(' ');
}

/**
 * Name agreement between a county association directory entry and a 2026 election winner.
 * Uses exact key matching plus the shared spelling/nickname/leading-initial rule (`sameOfficer`)
 * so re-elected officials with minor spelling or nickname differences are preserved while
 * same-surname relatives and conflicting suffixes are rejected.
 */
export function kyKacoWinnerAgrees(
  holder: KyCertifiedWinnerName,
  winner: KyCertifiedWinnerName,
): boolean {
  if (
    holder.first === null ||
    holder.last === null ||
    winner.first === null ||
    winner.last === null
  ) {
    return false;
  }
  if (holder.suffix !== null && winner.suffix !== null) {
    if (normNameToken(holder.suffix) !== normNameToken(winner.suffix)) return false;
  }
  if (namesShareKey(holder, winner)) {
    if (holder.middle !== null && winner.middle !== null) {
      const a = normNameToken(holder.middle);
      const b = normNameToken(winner.middle);
      if (a !== '' && b !== '' && a !== b) {
        const initialMatches = (a.length === 1 || b.length === 1) && a[0] === b[0];
        if (!initialMatches) return false;
      }
    }
    return true;
  }
  return sameOfficer(printedNameOf(holder), printedNameOf(winner)) !== null;
}

export type KyKacoAmbiguousPair = {
  readonly county: string;
  readonly officeTitle: string;
  readonly directoryName: string;
  readonly winnerName: string;
};

export type KyKacoReconciliation = {
  /** Directory rows still valid pre-turnover, off-cycle, or matched as re-elected via `sameOfficer`. */
  readonly keptDirectoryRows: readonly DirectoryRow[];
  /** Dated 2026 winner rows active on `today` (`effective_from: 2027-01-04`, or `2026-12-07` for PVA). */
  readonly activeDatedWinnerRows: readonly DirectoryRow[];
  /** Re-elected directory rows preserved by exact, initial, or nickname match. */
  readonly reelectedCount: number;
  /** Outgoing directory rows replaced after turnover. */
  readonly replacedCount: number;
  /** Unproven same-surname pairs (e.g. Bourbon County) held rather than falsely merged. */
  readonly ambiguousHolds: readonly KyKacoAmbiguousPair[];
};

/**
 * Reconciles undated KACo county directory rows against dated 2026 KACo winners (`effective_from:
 * '2027-01-04'` for magistrates/commissioners/row officers, `'2026-12-07'` for PVAs):
 * - Preserves re-elected magistrates/officers with minor spelling or nickname differences via `sameOfficer`.
 * - Emits dated 2026 winner rows (new magistrates and districted commissioners) from `effective_from` onward.
 * - Holds unproven same-surname pairs (different given names in the same county & office) cleanly
 *   without merging them as one person.
 */
export function reconcileKyKacoWinners(input: {
  readonly today: string;
  readonly directoryRows: readonly DirectoryRow[];
  readonly winners: readonly KyKacoWinnerRow[];
}): KyKacoReconciliation {
  const winnersByGroup = new Map<string, KyKacoWinnerRow[]>();
  for (const winner of input.winners) {
    const key = `${winner.county.toLowerCase()}|${winner.officeTitle.toLowerCase()}`;
    const list = winnersByGroup.get(key) ?? [];
    list.push(winner);
    winnersByGroup.set(key, list);
  }

  const keptDirectoryRows: DirectoryRow[] = [];
  const ambiguousHolds: KyKacoAmbiguousPair[] = [];
  const heldWinnerKeys = new Set<string>();
  let reelectedCount = 0;
  let replacedCount = 0;

  for (const row of input.directoryRows) {
    if (row.holder === null || row.officeTitle === null) continue;
    const effectiveFrom =
      row.officeTitle === 'Property Valuation Administrator'
        ? KY_PVA_NEW_TERM_START
        : KY_COUNTY_NEW_TERM_START;
    if (input.today < effectiveFrom) {
      keptDirectoryRows.push(row);
      continue;
    }

    const groupKey = `${row.unit.name.toLowerCase()}|${row.officeTitle.toLowerCase()}`;
    const groupWinners = winnersByGroup.get(groupKey);
    if (groupWinners === undefined || groupWinners.length === 0) {
      keptDirectoryRows.push(row);
      continue;
    }

    const matched = groupWinners.find(
      (w) => sameOfficer(row.holder?.full ?? '', w.holder.full) !== null,
    );
    if (matched !== undefined) {
      keptDirectoryRows.push(row);
      reelectedCount += 1;
      continue;
    }

    const holderLast = nameKey(null, row.holder.last);
    const sameSurname =
      holderLast === null
        ? undefined
        : groupWinners.find((w) => nameKey(null, w.holder.last) === holderLast);
    if (sameSurname !== undefined) {
      ambiguousHolds.push({
        county: row.unit.name,
        officeTitle: row.officeTitle,
        directoryName: row.holder.full,
        winnerName: sameSurname.holder.full,
      });
      heldWinnerKeys.add(
        `${groupKey}|${(sameSurname.seat ?? '').toLowerCase()}|${sameSurname.holder.full.toLowerCase()}`,
      );
      continue;
    }

    replacedCount += 1;
  }

  const activeDatedWinnerRows: DirectoryRow[] = [];
  for (const winner of input.winners) {
    if (input.today < winner.effective_from) continue;
    const wKey = `${winner.county.toLowerCase()}|${winner.officeTitle.toLowerCase()}|${(winner.seat ?? '').toLowerCase()}|${winner.holder.full.toLowerCase()}`;
    if (heldWinnerKeys.has(wKey)) continue;
    activeDatedWinnerRows.push(winner.directoryRow);
  }

  return {
    keptDirectoryRows,
    activeDatedWinnerRows,
    reelectedCount,
    replacedCount,
    ambiguousHolds,
  };
}

/**
 * Seat-by-seat turnover check for Kentucky Association of Counties directory rows:
 * - Before term start (`2027-01-04` for county offices, `2026-12-07` for Property Valuation
 *   Administrators), directory rows remain valid.
 * - On or after term start, whenever a certified November 2026 winner exists for the placed seat
 *   (or for county-commission district seats of that county when placed on an unsized county
 *   commission placeholder), accepts the directory row only when its name agrees with a certified
 *   winner so defeated incumbents are kept out.
 * - Seats with no certified November 2026 winner on file (such as off-cycle offices or uncertified
 *   counties) pass through unchanged.
 */
export function kyKacoRowAcceptedAfterTurnover(input: {
  readonly today: string;
  readonly officeSlug: string;
  readonly officeTitle: string | null;
  readonly holder: KyCertifiedWinnerName;
  readonly certifiedNov2026Winners?: KyCertifiedNov2026Winners | undefined;
  readonly fallbackOfficeSlugs?: readonly string[] | undefined;
}): boolean {
  const turnoverDate =
    input.officeTitle === 'Property Valuation Administrator'
      ? KY_PVA_NEW_TERM_START
      : KY_COUNTY_NEW_TERM_START;
  if (input.today < turnoverDate) return true;
  const winnersByOffice = input.certifiedNov2026Winners;
  if (winnersByOffice === undefined || winnersByOffice.size === 0) return true;

  let winners = winnersByOffice.get(input.officeSlug);
  if (
    (winners === undefined || winners.length === 0) &&
    input.fallbackOfficeSlugs !== undefined &&
    input.fallbackOfficeSlugs.length > 0
  ) {
    const pooled: KyCertifiedWinnerName[] = [];
    for (const slug of input.fallbackOfficeSlugs) {
      const districtWinners = winnersByOffice.get(slug);
      if (districtWinners !== undefined) pooled.push(...districtWinners);
    }
    if (pooled.length > 0) winners = pooled;
  }

  if (winners === undefined || winners.length === 0) return true;
  return winners.some((winner) => kyKacoWinnerAgrees(input.holder, winner));
}

/**
 * Officers of Jefferson County (Louisville) who did not win on 3 November 2026. Their term ends when
 * the winners take office on the first Monday in January (Ky. Const. sec. 99). The directory prints
 * no date, so from that day a row that still names them is an old one, also while the county's
 * certified result is not on file. Winners read on 2026-12-26:
 * https://kaco.org/county-information/county-election-center/county-election-results/
 */
const KY_REPLACED_OFFICERS: Readonly<Record<string, string>> = Object.freeze({
  'Jefferson County|Sheriff': 'David James',
  'Jefferson County|Attorney': "Mike O'Connell",
});

/** True when a county association row still names an officer whose elected successor has begun. */
export function kyKacoNamesReplacedOfficer(
  county: string,
  role: string | null,
  name: string,
  today: string,
): boolean {
  if (role === null || today < KY_COUNTY_NEW_TERM_START) return false;
  const replaced = KY_REPLACED_OFFICERS[`${county}|${role}`];
  if (replaced === undefined) return false;
  const listed = listedNameParts(name);
  return namedAmong(listed, [listed], [listedNameParts(replaced)]);
}

const sources = new Map<string, (typeof kySources)[number]>(kySources.map((s) => [s.key, s]));
export function kentuckySeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly kyCertifiedNov2026Winners?: KyCertifiedNov2026Winners;
  readonly certifiedWinners?: CertifiedWinnersByOffice;
  readonly editionChangedOn?: Readonly<Record<string, string>>;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records || !kyPeriod(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'KY' && unit.kind === 'county' && unit.census_active === true) {
      const key = unit.name.toLowerCase();
      units.set(key, units.has(key) ? null : unit.source_key);
    }
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (!ref.template_key || ref.jurisdiction_kind !== 'county') continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  const rowsByDir = new Map<string, DirectoryHolder[]>();
  for (const r of input.rows) {
    if (!sources.has(r.directory)) continue;
    const list = rowsByDir.get(r.directory) ?? [];
    list.push(r);
    rowsByDir.set(r.directory, list);
    const id = r.directory + '|' + r.unit_name;
    unique.set(id, unique.has(id) ? null : r);
  }
  const refreshedByDir = new Map<string, boolean>();
  for (const [dir, dirRows] of rowsByDir) {
    refreshedByDir.set(
      dir,
      isDirectoryListRefreshedAfter({
        termEnd: KY_COUNTY_TERM_END,
        today: input.today,
        rows: dirRows,
        editionChangedOn: input.editionChangedOn?.[dir],
      }),
    );
  }
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    if (!source) continue;
    const fact = kyFact(source, row.quote.split(' … '), row.source_url, row.read_on);
    if (
      !fact ||
      row.unit_kind !== 'county' ||
      row.unit_name !== fact.county ||
      row.office_title !== source.title ||
      row.as_of !== (fact.asOf ?? undefined) ||
      row.role !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.seat !== null ||
      !kyPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = fact.person;
    if (
      h.full !== row.name ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const unit = units.get(fact.county.toLowerCase());
    if (!unit) continue;
    const ref = refs.get(unit + '|' + source.template);
    const boundary = 'tiger:county:' + fact.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== source.type ||
      ref.county_geoid !== fact.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      !office ||
      office.placeholder ||
      office.title.toLowerCase() !== fact.county.replace(/County$/u, source.title).toLowerCase() ||
      office.district_key !== boundary ||
      !kyKacoRowAcceptedAfterTurnover({
        today: input.today,
        officeSlug: ref.slug,
        officeTitle: row.office_title,
        holder: {
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
        },
        certifiedNov2026Winners: input.kyCertifiedNov2026Winners,
      })
    )
      continue;
    const certMatch = matchCertifiedWinnerForTermEnd({
      officeKey: ref.slug,
      termEnd: KY_COUNTY_TERM_END,
      holder: { first: row.first, middle: row.middle, last: row.last, suffix: row.suffix },
      certifiedWinners: input.certifiedWinners,
    });
    if (
      evaluateRosterTurnover({
        termEnd: KY_COUNTY_TERM_END,
        today: input.today,
        asOf: row.as_of ?? null,
        firstSeenOn: row.first_seen_on ?? null,
        readOn: row.read_on,
        confirmedByResult: certMatch === 'confirmed',
        contradictedByResult: certMatch === 'contradicted',
        listRefreshedAfterTermEnd: refreshedByDir.get(row.directory) ?? false,
      }).status === 'expired'
    )
      continue;
    result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
