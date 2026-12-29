// Oregon two-election city council size and elected-mayor derivation from consecutive November
// county abstracts (e.g., November 2024 and November 2026).
//
// Guards encoded from Oregon municipal law (ORS 221.120, 221.130):
// - Never applies a blanket "every city elects a mayor" rule: an elected mayor is recorded ONLY
//   when a mayor contest appears on at least one of the two consecutive November ballots (cities
//   such as Detroit, Idanha, Johnson City, and Rivergrove select their mayor from the council).
// - Merges contests across county lines for split-county cities before counting seats.
// - Excludes unexpired / remainder-term contests (`unexpired`, `short term`, `2-year unexpired`)
//   so a mid-term vacancy does not inflate a 6-seat council to 7.
// - Counts the union of distinct numbered Position / Ward / District labels when printed; when
//   a city elects at-large seats by `Vote for N` without seat labels, refuses to assume `3 + 3 = 6`
//   because Oregon general-law cities (ORS 221.120) elect 3 seats every two years on a 5-member
//   council (two 4-year terms + one 2-year term).
import { cleanCell } from './read.ts';

export type OrCityBallotContest = {
  readonly city: string;
  readonly county: string;
  readonly electionYear: number;
  readonly contestTitle: string;
  readonly voteFor: number;
};

export type OrCityBallotSummary = {
  readonly city: string;
  readonly counties: readonly string[];
  readonly hasElectedMayor: boolean;
  readonly mayorTermYears: 2 | 4 | null;
  readonly councilSize: number | null;
  readonly councilSizeMethod: 'position_union' | 'at_large_sum' | 'held_general_law_or_incomplete';
  readonly heldReason: string | null;
  readonly distinctPositions: readonly string[];
  readonly skippedUnexpiredContests: number;
};

const UNEXPIRED_RE = /\b(?:unexpired|short\s+term|to\s+fill\s+(?:a\s+)?vacancy|remainder)\b/iu;
const MAYOR_RE = /\bmayor\b/iu;
const COUNCIL_RE = /\b(?:city\s+)?council(?:or|ors|person|member|members)?\b/iu;
const POSITION_LABEL_RE = /\b(?:position|pos\.?|ward|district|dist\.?|seat)\s*#?\s*0*(\d{1,2})\b/iu;
const TWO_YEAR_RE = /\b(?:2|two)[- ]year\b/iu;
const FOUR_YEAR_RE = /\b(?:4|four)[- ]year\b/iu;
const MIXED_TERM_RE =
  /\bthree\s+4-year\s+terms?\s*\/\s*one\s+2-year\s+term|\btwo\s+4-year\s+terms?\s*\/\s*one\s+2-year\s+term/iu;

function normCity(raw: string): string {
  return cleanCell(raw)
    .replace(/^city\s+of\s+/iu, '')
    .replace(/\s+(?:city|town)$/u, '')
    .trim();
}

/**
 * Derives council seat counts and elected-mayor status for Oregon cities from two consecutive
 * even-year November county abstracts. Cities whose council contests appear in only one cycle,
 * repeat the same ward labels across both cycles (multi-member wards like McMinnville), or elect
 * 3 at-large seats per cycle (indistinguishable from a 5-member general-law city without charter
 * proof) are held (`councilSize: null`) with an explicit `heldReason`.
 */
export function summarizeOrCityBallots(
  contests: readonly OrCityBallotContest[],
): readonly OrCityBallotSummary[] {
  const byCity = new Map<
    string,
    { readonly name: string; readonly items: OrCityBallotContest[] }
  >();
  for (const contest of contests) {
    const cityName = normCity(contest.city);
    if (cityName === '') continue;
    const key = cityName.toLowerCase();
    const bucket = byCity.get(key);
    if (bucket === undefined) {
      byCity.set(key, { name: cityName, items: [contest] });
    } else {
      bucket.items.push(contest);
    }
  }

  const out: OrCityBallotSummary[] = [];
  for (const { name, items } of byCity.values()) {
    const counties = [...new Set(items.map((i) => cleanCell(i.county)).filter(Boolean))].sort();
    const mayorContests = items.filter((i) => MAYOR_RE.test(i.contestTitle));
    const hasElectedMayor = mayorContests.length > 0;
    let mayorTermYears: 2 | 4 | null = null;
    if (hasElectedMayor) {
      const mayorYears = [...new Set(mayorContests.map((m) => m.electionYear))].sort(
        (a, b) => a - b,
      );
      if (mayorContests.some((m) => TWO_YEAR_RE.test(m.contestTitle))) {
        mayorTermYears = 2;
      } else if (mayorContests.some((m) => FOUR_YEAR_RE.test(m.contestTitle))) {
        mayorTermYears = 4;
      } else if (mayorYears.length >= 2 && (mayorYears[1] ?? 0) - (mayorYears[0] ?? 0) === 2) {
        mayorTermYears = 2;
      }
    }

    const councilItems = items.filter(
      (i) => COUNCIL_RE.test(i.contestTitle) && !MAYOR_RE.test(i.contestTitle),
    );
    let skippedUnexpiredContests = 0;
    const regularCouncil: OrCityBallotContest[] = [];
    for (const c of councilItems) {
      if (UNEXPIRED_RE.test(c.contestTitle)) {
        skippedUnexpiredContests += 1;
        continue;
      }
      regularCouncil.push(c);
    }

    const cycleYears = [...new Set(regularCouncil.map((c) => c.electionYear))].sort(
      (a, b) => a - b,
    );
    // Deduplicate cross-county copies of the same city contest in the same year.
    const uniqueByYearAndTitle = new Map<string, OrCityBallotContest>();
    for (const c of regularCouncil) {
      const k = `${String(c.electionYear)}|${cleanCell(c.contestTitle).toLowerCase()}`;
      if (!uniqueByYearAndTitle.has(k)) {
        uniqueByYearAndTitle.set(k, c);
      }
    }
    const deduped = [...uniqueByYearAndTitle.values()];

    const labeledPositionsByYear = new Map<number, Set<string>>();
    const allLabels = new Set<string>();
    const unlabeledVoteForByYear = new Map<number, number>();
    let hasMixedTermRule = false;

    for (const c of deduped) {
      if (MIXED_TERM_RE.test(c.contestTitle)) hasMixedTermRule = true;
      const posMatch = POSITION_LABEL_RE.exec(c.contestTitle);
      if (posMatch?.[1] !== undefined) {
        const label = `Position ${String(Number(posMatch[1]))}`;
        allLabels.add(label);
        const set = labeledPositionsByYear.get(c.electionYear) ?? new Set<string>();
        set.add(label);
        labeledPositionsByYear.set(c.electionYear, set);
      } else if (c.voteFor > 0) {
        unlabeledVoteForByYear.set(
          c.electionYear,
          (unlabeledVoteForByYear.get(c.electionYear) ?? 0) + c.voteFor,
        );
      }
    }

    const distinctPositions = [...allLabels].sort((a, b) => {
      const na = Number(/\d+$/u.exec(a)?.[0] ?? 0);
      const nb = Number(/\d+$/u.exec(b)?.[0] ?? 0);
      return na - nb;
    });

    let councilSize: number | null = null;
    let councilSizeMethod: OrCityBallotSummary['councilSizeMethod'] =
      'held_general_law_or_incomplete';
    let heldReason: string | null = null;

    if (cycleYears.length < 2) {
      heldReason = 'fewer than two consecutive November ballots observed';
    } else if (hasMixedTermRule) {
      heldReason = 'mixed 4-year/2-year term contest requires charter verification';
    } else if (distinctPositions.length > 0 && unlabeledVoteForByYear.size === 0) {
      // Check for multi-member wards where the exact same ward labels appear in both years
      // (e.g., McMinnville Wards 1–3 each elect 1 of 2 ward seats every two years).
      const yearSets = [...labeledPositionsByYear.values()];
      const repeatedAcrossYears =
        yearSets.length >= 2 &&
        [...(yearSets[0] ?? [])].some((lbl) => yearSets.slice(1).some((s) => s.has(lbl)));
      if (repeatedAcrossYears) {
        councilSize = distinctPositions.length * 2;
        councilSizeMethod = 'position_union';
      } else {
        councilSize = distinctPositions.length;
        councilSizeMethod = 'position_union';
      }
    } else if (distinctPositions.length === 0 && unlabeledVoteForByYear.size >= 2) {
      const counts = [...unlabeledVoteForByYear.values()];
      const sum = counts.reduce((acc, n) => acc + n, 0);
      // General-law cities (ORS 221.120, 221.130) elect 3 seats every two years on a 5-member
      // council (two 4-year + one 2-year); never blindly sum 3 + 3 = 6 without charter proof.
      if (counts.every((n) => n === 3)) {
        heldReason =
          '3 at-large seats per cycle matches ORS 221.120 general-law 5-member council pattern; charter check required';
      } else if (sum >= 3 && sum <= 12) {
        councilSize = sum;
        councilSizeMethod = 'at_large_sum';
      } else {
        heldReason = `unusual summed Vote For count (${String(sum)}) requires charter verification`;
      }
    } else {
      heldReason = 'mixed labeled and unlabeled contests across cycles';
    }

    out.push({
      city: name,
      counties,
      hasElectedMayor,
      mayorTermYears,
      councilSize,
      councilSizeMethod,
      heldReason,
      distinctPositions,
      skippedUnexpiredContests,
    });
  }

  return out.sort((a, b) => (a.city < b.city ? -1 : a.city > b.city ? 1 : 0));
}
