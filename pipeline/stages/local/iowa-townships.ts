// Iowa township precedence between the 2024/2026 Clarity state result files
// (`ia-clarity-townships`) and official county pages (`ia-19*-township-officials` or county
// body/roster pages).
//
// Two empirical facts govern Iowa township seats after January 2, 2027:
// 1. Roughly 12% of 2024 township winners leave mid-term and are replaced by appointment, so an
//    official county page that prints an end year >= 2028 (e.g., 2028, 2029, 2030, 2031) wins
//    over the 2024 state result file (`2025-01-02`..`2029-01-01`) for the same seat.
// 2. Many county pages still show expired 2022-cycle holders whose term ended `2027-01-01` (or
//    `2026-12-31`). Those stale county-page holders must NEVER outrank fresh 2026 state-file
//    winners (`2027-01-02`..`2031-01-01` regular, or `2026-11-03` vacancy winners ending
//    `2029-01-01`).
import type { FieldMetaRow } from '@citizenrun/shared';
import { IA_CLARITY_TOWNSHIPS } from '../../sources/state-local-rosters/ia-clarity-townships.ts';
import { normalizeTermEndIso } from './roster-retention.ts';

export const IA_CLARITY_TOWNSHIPS_LIST_KEY = `directory:${IA_CLARITY_TOWNSHIPS.key}`;

/** Last day of the 2022-2026 Iowa township cycle under Iowa Code § 39.8. */
export const IA_TOWNSHIP_STALE_TERM_END = '2027-01-01';
/** First day of the 2027-2031 Iowa township cycle under Iowa Code § 39.8. */
export const IA_TOWNSHIP_NEW_TERM_START = '2027-01-02';

export type IowaTownshipListMember = {
  readonly sourceKey: string;
  readonly nameKey: string;
  readonly since?: string | null;
  readonly termEnd?: string | null;
  readonly termEndedOn?: string | null;
  readonly proof: FieldMetaRow | undefined;
};

export type IowaTownshipOfficeList = {
  readonly listKey: string;
  readonly authority: number;
  readonly maxDate: string;
  readonly members: ReadonlyMap<string, IowaTownshipListMember>;
};

export type IowaTownshipPrecedenceResult = {
  /** Normalized `nameKey` values of the holders who win seats on this office. */
  readonly keptNames: ReadonlySet<string>;
  /** Corroborated `nameKey` values present in both the state result file and a non-stale county page. */
  readonly corroboratedNames: ReadonlySet<string>;
};

function termEndIsoOf(member: IowaTownshipListMember): string | null {
  const explicit = member.termEndedOn ?? member.termEnd ?? null;
  if (explicit !== null) {
    const iso = normalizeTermEndIso(explicit);
    if (iso !== null) return iso;
  }
  const quote = member.proof?.quote ?? '';
  const match = /\bTerm\s+Ends:\s*(\d{4}(?:-\d{2}-\d{2})?)\b/iu.exec(quote);
  if (match?.[1] !== undefined) {
    return normalizeTermEndIso(match[1]);
  }
  return null;
}

function endYearOf(member: IowaTownshipListMember): number | null {
  const iso = termEndIsoOf(member);
  if (iso === null) return null;
  const year = Number(iso.slice(0, 4));
  return Number.isSafeInteger(year) ? year : null;
}

function isStaleCountyMember(member: IowaTownshipListMember): boolean {
  const iso = termEndIsoOf(member);
  return iso !== null && iso <= IA_TOWNSHIP_STALE_TERM_END;
}

function isFreshCounty2028Member(member: IowaTownshipListMember): boolean {
  if (isStaleCountyMember(member)) return false;
  const year = endYearOf(member);
  return year !== null && year >= 2028;
}

function isPostHandoverCounty2030Member(member: IowaTownshipListMember): boolean {
  if (isStaleCountyMember(member)) return false;
  const year = endYearOf(member);
  const checkedDate = (member.proof?.checked_at ?? '').slice(0, 10);
  return year !== null && year >= 2030 && checkedDate >= IA_TOWNSHIP_NEW_TERM_START;
}

function isFresh2026ClarityRegular(member: IowaTownshipListMember): boolean {
  return (
    member.since !== null &&
    member.since !== undefined &&
    member.since >= IA_TOWNSHIP_NEW_TERM_START
  );
}

function isFresh2026ClarityVacancy(member: IowaTownshipListMember): boolean {
  if (isFresh2026ClarityRegular(member)) return false;
  const iso = termEndIsoOf(member);
  const quote = member.proof?.quote ?? '';
  return iso !== null && iso > IA_TOWNSHIP_STALE_TERM_END && /\|\s*2026-11-/u.test(quote);
}

function is2024ClarityRegular(member: IowaTownshipListMember): boolean {
  if (isFresh2026ClarityRegular(member) || isFresh2026ClarityVacancy(member)) return false;
  if (
    member.since !== null &&
    member.since !== undefined &&
    member.since < IA_TOWNSHIP_NEW_TERM_START
  ) {
    return true;
  }
  const iso = termEndIsoOf(member);
  return iso !== null && iso > IA_TOWNSHIP_STALE_TERM_END && iso <= '2029-01-01';
}

/**
 * Resolves seat-level precedence when `ia-clarity-townships` competes with one or more official
 * county pages on an Iowa township board or clerk office.
 *
 * Returns `null` when this rule does not apply (no Clarity list or no other official list) or
 * when competing non-stale lists remain genuinely ambiguous beyond `seats`.
 */
export function resolveIowaTownshipPrecedence(
  seats: number,
  lists: readonly IowaTownshipOfficeList[],
): IowaTownshipPrecedenceResult | null {
  if (seats < 1 || lists.length < 2) return null;

  const clarityList = lists.find((l) => l.listKey === IA_CLARITY_TOWNSHIPS_LIST_KEY);
  const countyLists = lists.filter(
    (l) => l.listKey !== IA_CLARITY_TOWNSHIPS_LIST_KEY && l.authority > 0,
  );
  if (clarityList === undefined || countyLists.length === 0) return null;

  // Aggregate best county-page record per person (preferring non-stale / higher end year).
  const countyMembers = new Map<string, IowaTownshipListMember>();
  for (const list of countyLists) {
    for (const [nk, member] of list.members) {
      const existing = countyMembers.get(nk);
      if (existing === undefined) {
        countyMembers.set(nk, member);
        continue;
      }
      const existingIso = termEndIsoOf(existing) ?? '';
      const nextIso = termEndIsoOf(member) ?? '';
      if (nextIso > existingIso) {
        countyMembers.set(nk, member);
      }
    }
  }

  // Tier 1: Corroborated holders present in both Clarity and a non-stale county page.
  const corroborated = new Set<string>();
  for (const [nk] of clarityList.members) {
    const countyMember = countyMembers.get(nk);
    if (countyMember !== undefined && !isStaleCountyMember(countyMember)) {
      corroborated.add(nk);
    }
  }
  if (corroborated.size > seats) return null;

  const countyFresh2028 = new Set<string>();
  const countyPost2026 = new Set<string>();
  for (const [nk, member] of countyMembers) {
    if (corroborated.has(nk)) continue;
    if (isFreshCounty2028Member(member)) {
      countyFresh2028.add(nk);
      if (isPostHandoverCounty2030Member(member)) {
        countyPost2026.add(nk);
      }
    }
  }

  const clarity2026Reg = new Set<string>();
  const clarity2026Vac = new Set<string>();
  const clarity2024Reg = new Set<string>();
  for (const [nk, member] of clarityList.members) {
    if (corroborated.has(nk)) continue;
    if (isFresh2026ClarityRegular(member)) {
      clarity2026Reg.add(nk);
    } else if (isFresh2026ClarityVacancy(member)) {
      clarity2026Vac.add(nk);
    } else if (is2024ClarityRegular(member)) {
      clarity2024Reg.add(nk);
    }
  }

  const kept = new Set<string>(corroborated);

  // Case A: Combine fresh 2026 state-file winners (superseding stale <= 2027-01-01 county rows)
  // with fresh county-page holders printing end year >= 2028 (superseding 2024 state-file rows).
  if (kept.size + clarity2026Reg.size + clarity2026Vac.size + countyFresh2028.size <= seats) {
    for (const nk of clarity2026Reg) kept.add(nk);
    for (const nk of clarity2026Vac) kept.add(nk);
    for (const nk of countyFresh2028) kept.add(nk);
    const remaining = seats - kept.size;
    if (remaining > 0 && clarity2024Reg.size > 0 && clarity2024Reg.size <= remaining) {
      for (const nk of clarity2024Reg) kept.add(nk);
    }
    return kept.size > 0 ? { keptNames: kept, corroboratedNames: corroborated } : null;
  }

  // Case B: County page was verified on/after Jan 2, 2027 with end year >= 2030 (proving a
  // post-2026 replacement), and fits within `seats`.
  if (countyPost2026.size > 0 && kept.size + countyFresh2028.size <= seats) {
    for (const nk of countyFresh2028) kept.add(nk);
    const remaining = seats - kept.size;
    if (remaining > 0 && clarity2026Reg.size > 0 && clarity2026Reg.size <= remaining) {
      for (const nk of clarity2026Reg) kept.add(nk);
    }
    return kept.size > 0 ? { keptNames: kept, corroboratedNames: corroborated } : null;
  }

  // Case C: Single-seat office (e.g., Township Clerk) where a fresh 2026 state-file winner
  // (2027-01-02..2031-01-01) competes against a county page with no post-handover 2030+ entry.
  if (seats === 1 && clarity2026Reg.size === 1 && countyPost2026.size === 0) {
    for (const nk of clarity2026Reg) kept.add(nk);
    return { keptNames: kept, corroboratedNames: corroborated };
  }

  return null;
}
