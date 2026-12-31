import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import {
  SOLE_CANDIDATE_BALLOT_BASIS,
  evaluateBallotNoticeCandidate,
  ksCountyFips,
} from '../../sources/dated-papers.ts';
import {
  KS_2026_GENERAL_ELECTION_DATE,
  KS_BALLOT_NOTICES,
  isKsBallotDeclinedSeat,
  normalizeKsTownshipName,
} from '../../sources/state-local-rosters/ks-ballot-notices.ts';
import {
  KS_CLEARWATER_CEMETERY,
  KS_CLEARWATER_CEMETERY_UNIT_KEY,
  KS_CLEARWATER_TERM_END,
  KS_CLEARWATER_TERM_START,
  KS_SEDGWICK_2026_RESULTS_URL,
} from '../../sources/state-local-rosters/ks-clearwater-cemetery.ts';
import {
  KS_CLERK_NEXT_TERM_END,
  KS_CLERK_NEXT_TERM_START,
  ksHoldPeriod,
  ksOfficer,
  ksTermEnd,
  ksTownships,
} from '../../sources/state-local-rosters/ks-townships.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string; termEnd?: string };

const NUMBER_WORD_TO_DIGIT: Readonly<Record<string, string>> = Object.freeze({
  one: '1',
  first: '1',
  two: '2',
  second: '2',
  three: '3',
  third: '3',
  four: '4',
  fourth: '4',
  five: '5',
  fifth: '5',
  six: '6',
  sixth: '6',
  seven: '7',
  seventh: '7',
  eight: '8',
  eighth: '8',
  nine: '9',
  ninth: '9',
  ten: '10',
  tenth: '10',
  eleven: '11',
  eleventh: '11',
  twelve: '12',
  twelfth: '12',
});

/**
 * Normalizes a Kansas county + township title key so numbered townships (`Number 8`, `No. 8`,
 * `#8`, `Eight`, `8`), Saint/Mount abbreviations, and punctuation variants match cleanly within
 * the same published county FIPS.
 */
export const countyKey = (fips: string, title: string) => {
  let norm = title
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Canonicalize numbered township prefixes: "(no|number|#)? (1..12|one..twelve) township <role>"
  norm = norm.replace(
    /^(?:(?:number|no|#)\s*)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+township\s+(clerk|trustee|treasurer)$/u,
    (_, num: string, role: string) => {
      const digit = /^\d+$/u.test(num) ? String(Number(num)) : (NUMBER_WORD_TO_DIGIT[num] ?? num);
      return `number ${digit} township ${role}`;
    },
  );
  return `${fips}|${norm}`;
};

/**
 * Returns all unambiguous match keys for a Census township office title in `fips` (including the
 * base township name when Census appends `-District N`, e.g. Norton County `Almena-District 4`
 * matching printed ballot heading `Almena Township Clerk`).
 */
function townshipTargetKeys(fips: string, officeTitle: string): string[] {
  const keys = [countyKey(fips, officeTitle)];
  const strippedDistrict = officeTitle.replace(
    /\s*-\s*district\s+\d+\s+(township\s+(?:clerk|trustee|treasurer))$/iu,
    ' $1',
  );
  if (strippedDistrict !== officeTitle) {
    keys.push(countyKey(fips, strippedDistrict));
  }
  return keys;
}

// A name can recur in several counties. Bind only the published county's
// own subdivision and the one exact active township template for that title,
// plus Clearwater Cemetery District's single elected at-large trustee seat.
export function ksSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const out = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records || !ksHoldPeriod(input.today)) return out;
  const units = new Map(
    input.units
      .filter((u) => u.kind === 'township' && u.state === 'KS' && u.census_active !== false)
      .map((u) => [u.source_key, u]),
  );
  const clearwaterUnit = input.units.find(
    (u) =>
      u.source_key === KS_CLEARWATER_CEMETERY_UNIT_KEY &&
      u.kind === 'special_district' &&
      u.state === 'KS' &&
      u.census_active === true,
  );

  const targets = new Map<string, Target | null>();
  let clearwaterTarget: Target | null = null;
  for (const ref of input.refs) {
    if (
      clearwaterUnit &&
      ref.jurisdiction_key === clearwaterUnit.source_key &&
      ref.origin === 's04-expand' &&
      ref.jurisdiction_kind === 'special_district' &&
      ref.template_key === 'clearwater-cemetery-district-trustee' &&
      ref.office_type_id === 'special-district-other' &&
      ref.seats === 1 &&
      ref.body_size === 3
    ) {
      const office = input.records.get(ref.slug);
      if (office && !office.placeholder && office.district_key === ref.district_key) {
        clearwaterTarget = {
          unit: clearwaterUnit.source_key,
          slug: ref.slug,
          termEnd: KS_CLEARWATER_TERM_END,
        };
      }
      continue;
    }

    const unit = units.get(ref.jurisdiction_key),
      office = input.records.get(ref.slug),
      county = ref.county_geoid;
    if (
      !unit ||
      !office ||
      office.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'township' ||
      !county ||
      !/^20\d{3}$/.test(county) ||
      office.district_key !== ref.district_key ||
      !/^tiger:cousub:20\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + county)
    )
      continue;
    const board = ref.template_key === 'township-trustee';
    const title = board
      ? 'Trustee'
      : ref.template_key === 'township-clerk'
        ? 'Clerk'
        : ref.template_key === 'township-treasurer'
          ? 'Treasurer'
          : null;
    if (
      !title ||
      ref.office_type_id !== (board ? 'township-board' : 'township-officer') ||
      ref.seats !== 1 ||
      office.title !== unit.name + ' ' + title
    )
      continue;
    const target: Target = { unit: unit.source_key, slug: ref.slug };
    for (const key of townshipTargetKeys(county, office.title)) {
      targets.set(key, targets.has(key) ? null : target);
    }
  }

  const groups = new Map<Target, DirectoryHolder[]>();
  for (const row of input.rows) {
    // 1. Clearwater Cemetery District (Sedgwick County, L. 2026, ch. 23, SB 396)
    if (row.directory === KS_CLEARWATER_CEMETERY.key) {
      if (
        !clearwaterTarget ||
        row.unit_kind !== 'special_district' ||
        row.source_url !== KS_SEDGWICK_2026_RESULTS_URL ||
        !row.name ||
        row.office_title !== 'At-Large Trustee' ||
        row.term_start !== KS_CLEARWATER_TERM_START ||
        row.term_end !== KS_CLEARWATER_TERM_END ||
        !row.as_of ||
        row.as_of > row.read_on ||
        row.read_on > input.today ||
        input.today < KS_CLEARWATER_TERM_START ||
        input.today > KS_CLEARWATER_TERM_END ||
        !isRosterReadKept(row.read_on, input.today)
      ) {
        continue;
      }
      const parsed = holderName(row.name);
      if (
        !parsed?.first ||
        !parsed.last ||
        parsed.full !== row.name ||
        parsed.first !== row.first ||
        parsed.last !== row.last
      ) {
        continue;
      }
      const list = groups.get(clearwaterTarget) ?? [];
      list.push(row);
      groups.set(clearwaterTarget, list);
      continue;
    }

    // 2. Printed county general-election notices (sole-candidate township clerks from Jan 11, 2027)
    if (row.directory === KS_BALLOT_NOTICES.key) {
      const fips = ksCountyFips(row.unit_county ?? null);
      if (
        !fips ||
        row.unit_kind !== 'township' ||
        !row.name ||
        row.office_title !== 'Clerk' ||
        row.seat !== null ||
        row.role !== null ||
        row.body_name !== null ||
        row.roster_party !== undefined ||
        row.council_term !== undefined ||
        row.term_start !== KS_CLERK_NEXT_TERM_START ||
        row.term_end !== KS_CLERK_NEXT_TERM_END ||
        !row.as_of ||
        !row.quote.includes(SOLE_CANDIDATE_BALLOT_BASIS) ||
        !row.source_url.startsWith('https://kansaspublicnotices.com/') ||
        row.read_on > input.today ||
        !isRosterReadKept(row.read_on, input.today)
      ) {
        continue;
      }
      const normalizedTown = normalizeKsTownshipName(row.unit_name);
      if (!normalizedTown || isKsBallotDeclinedSeat(row.unit_county ?? '', normalizedTown)) {
        continue;
      }
      const decision = evaluateBallotNoticeCandidate({
        paperDate: row.as_of,
        readOn: row.read_on,
        today: input.today,
        electionDate: KS_2026_GENERAL_ELECTION_DATE,
        handoverDate: KS_CLERK_NEXT_TERM_START,
        nextTermEnd: KS_CLERK_NEXT_TERM_END,
        candidateCount: 1,
        declined: false,
      });
      if (decision.status !== 'qualified') continue;
      const parsed = holderName(row.name);
      if (
        !parsed?.first ||
        !parsed.last ||
        parsed.full !== row.name ||
        parsed.first !== row.first ||
        parsed.last !== row.last ||
        parsed.middle !== row.middle ||
        parsed.suffix !== row.suffix
      ) {
        continue;
      }
      const target = targets.get(countyKey(fips, `${normalizedTown} township Clerk`));
      if (!target) continue;
      const list = groups.get(target) ?? [];
      list.push(row);
      groups.set(target, list);
      continue;
    }

    // 3. County township officer directories (Butler, Douglas, Miami)
    const source = ksTownships.find((s) => s.key === row.directory);
    const periodOpts = { termEnd: row.term_end, asOf: row.as_of ?? null };
    if (
      !source ||
      source.url !== row.source_url ||
      row.unit_kind !== 'township' ||
      !row.name ||
      !row.office_title ||
      row.seat !== null ||
      row.role !== null ||
      row.body_name !== null ||
      row.roster_party !== undefined ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      !ksHoldPeriod(row.read_on, row.office_title, periodOpts) ||
      !ksHoldPeriod(input.today, row.office_title, periodOpts) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const title = row.office_title;
    const evidence = ksOfficer(
      source,
      {
        town: row.unit_name,
        title,
        name: row.name,
        end: row.term_end,
        asOf: row.as_of ?? null,
      },
      row.read_on,
    );
    if (
      !evidence?.holder ||
      evidence.quote !== row.quote ||
      evidence.asOf !== (row.as_of ?? null) ||
      evidence.termStart !== row.term_start ||
      evidence.termEnd !== row.term_end ||
      evidence.holder.first !== row.first ||
      evidence.holder.last !== row.last ||
      evidence.holder.middle !== row.middle ||
      evidence.holder.suffix !== row.suffix
    )
      continue;
    const target = targets.get(countyKey(source.fips, row.unit_name + ' township ' + title));
    if (!target) continue;
    const list = groups.get(target) ?? [];
    list.push(row);
    groups.set(target, list);
  }

  const seen = new Set<string>(),
    duplicate = new Set<string>();
  const key = (group: Target, r: DirectoryHolder) =>
    group.unit + '|' + String(nameKey(r.first, r.last));
  for (const [group, rows] of groups)
    for (const row of rows) {
      const k = key(group, row);
      if (seen.has(k)) duplicate.add(k);
      seen.add(k);
    }
  for (const [group, rows] of groups) {
    const [row] = rows;
    if (row && rows.length === 1 && !duplicate.has(key(group, row))) {
      const termEnd =
        group.termEnd ??
        (row.office_title
          ? ksTermEnd(row.office_title, { termEnd: row.term_end, asOf: row.as_of ?? null })
          : undefined);
      out.set(row, { ...group, ...(termEnd ? { termEnd } : {}) });
    }
  }
  return out;
}
