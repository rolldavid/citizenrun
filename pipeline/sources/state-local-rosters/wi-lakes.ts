// Wisconsin public inland lake protection and rehabilitation district roster reader,
// DOR LGSDIST303WI & UW Extension crosswalk, and regression-guarded reconcilers (CR-07 + CR-16).
//
// Landowner-only hold guard (CR-33 / DN-87):
// ALWAYS classify electorate eligibility FIRST via `classifyWiLakeElectorate`. Any seat or board
// elected solely by landowners/property owners is classified `held_landowner_only` and NEVER
// emitted into active `DirectoryRow`s. Town/county appointed delegates are excluded.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { dataDir } from '../../lib/paths.ts';
import {
  assembleReadingLines,
  splitColumnsByX,
  type PositionedPdfItem,
} from '../../lib/pdf-columns.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  classifyElectionStageEvidence,
  classifyExOfficioControlBody,
  disambiguateDistrictByCounty,
  isExcludedSpecialDistrictRole,
} from './district-service-crosswalk.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-lake-districts'] as const;

export const WI_LAKE_DISTRICTS: DirectorySource = {
  key: 'wi-lake-districts',
  state: 'WI',
  name: 'Wisconsin Public Inland Lake District Boards & DOR/UW Crosswalk',
  publisher:
    'Wisconsin Public Inland Lake Districts, WI DOR (LGSDIST303WI), UW-Stevens Point Extension Lakes',
  url: 'https://www.uwsp.edu/extension-lakes/lake-organizations/lake-districts/',
  hosts: [
    'uwsp.edu',
    'extensionlakes.org',
    'revenue.wi.gov',
    'tregolakedistrict.com',
    'whitewaterricelakesdistrict.org',
    'prettylakewi.com',
    'lakeripley.org',
    'bearlakeprd.org',
    'pinelakedistrict.org',
    'rkld.org',
    'lakeonalaska.org',
    'nepcolakedistrict.com',
    'tuglake.com',
    'andersonld.org',
    'callahanandmudlakedistrict.org',
    'crescentlakedistrict.com',
    'squashlakedistrict.com',
    'berrylakecommunitydistrict.org',
    'wpldistrict.org',
    'tainterlakedistrict.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'role', 'holder', 'termEnd', 'selection', 'bodySize', 'asOf'],
  notes:
    'Reads Wisconsin public inland lake district boards with explicit electorate/delegate guards (holding landowner-only seats), scoped 3-vs-5 seat bylaw overrides, DOR LGSDIST303WI LR crosswalk, and UW Extension index discovery.',
};

const MAX_BYTES = 1_500_000;

export type WiLakeElectorateClass =
  'mixed_elector_and_owner' | 'held_landowner_only' | 'excluded_delegate' | 'method_unknown';

export type WiLakeElectorateClassification = {
  readonly electorate: WiLakeElectorateClass;
  readonly emitActiveRow: boolean;
  readonly reason: string;
};

const DELEGATE_ROLE_RE =
  /\b(?:town\s+(?:board\s+)?(?:appointee|representative|delegate|liaison)|county\s+(?:board\s+)?(?:appointee|representative|delegate|liaison)|municipal\s+(?:appointee|representative|delegate)|city\s+(?:appointee|representative|delegate)|village\s+(?:appointee|representative|delegate)|appointed\s+delegate|appointed\s+by\s+(?:the\s+)?(?:town|county|city|village)|deputy\b|nominator\b)\b/iu;

const LANDOWNER_ONLY_RE =
  /\b(?:landowners?\s+only|property\s+owners?\s+only|elected\s+(?:solely|exclusively|only)\s+by\s+(?:property\s+owners?|landowners?|freeholders?)|freeholders?\s+only|only\s+property\s+owners?\s+(?:may|can)\s+vote)\b/iu;

const MIXED_ELECTOR_AND_OWNER_RE =
  /(?:\b33\.28\s*\(\s*2\s*\)\s*\(\s*c\s*\)|\b33\.30\b|\bresident\s+electors?\s+and\s+(?:property\s+)?owners?\b|\belectors?\s+and\s+(?:property\s+)?owners?\b|\belectors?\s+at\s+(?:the\s+)?annual\s+meeting\b|\bpublic\s+inland\s+lake\s+(?:protection\s+and\s+)?rehabilitation\s+district\b)/iu;

/**
 * Classifies electorate eligibility for a Wisconsin lake district board or seat FIRST.
 * - Town/county appointed delegates & unproven deputies -> `excluded_delegate` (never emitted).
 * - Landowner-only / property-owner-only seats -> `held_landowner_only` (CR-33/DN-87: NEVER emitted).
 * - Wis. Stat. § 33.28(2)(c) mixed resident-elector + owner districts -> `mixed_elector_and_owner`.
 * - Undated directories, tax rows alone, or owners' associations -> `method_unknown` (held).
 */
export function classifyWiLakeElectorate(input: {
  readonly roleText?: string | null;
  readonly governanceText?: string | null;
  readonly statuteRef?: string | null;
  readonly isAppointedDelegate?: boolean;
}): WiLakeElectorateClassification {
  const role = words(input.roleText ?? '');
  const gov = words(`${input.governanceText ?? ''} ${input.statuteRef ?? ''}`);

  if (input.isAppointedDelegate === true || DELEGATE_ROLE_RE.test(role)) {
    return {
      electorate: 'excluded_delegate',
      emitActiveRow: false,
      reason: 'town/county appointed delegate or unproven deputy is excluded from elected seats',
    };
  }

  if (LANDOWNER_ONLY_RE.test(gov) || LANDOWNER_ONLY_RE.test(role)) {
    return {
      electorate: 'held_landowner_only',
      emitActiveRow: false,
      reason: 'landowner-only / property-owner-only electorate is held under CR-33/DN-87',
    };
  }

  if (
    /\b(?:owners['’]?\s+association|lake\s+association|voluntary\s+association)\b/iu.test(gov) &&
    !MIXED_ELECTOR_AND_OWNER_RE.test(gov)
  ) {
    return {
      electorate: 'method_unknown',
      emitActiveRow: false,
      reason: 'private owners association is distinct from a public inland lake district',
    };
  }

  if (MIXED_ELECTOR_AND_OWNER_RE.test(gov)) {
    return {
      electorate: 'mixed_elector_and_owner',
      emitActiveRow: true,
      reason: 'Wis. Stat. § 33.28(2)(c) mixed resident-elector and property-owner district',
    };
  }

  return {
    electorate: 'method_unknown',
    emitActiveRow: false,
    reason: 'election method unconfirmed; held in review',
  };
}

/** Explicit five-seat bylaw overrides verified in public evidence (CR-07). */
export const WI_LAKE_FIVE_SEAT_OVERRIDES: ReadonlyMap<
  string,
  {
    readonly electedSeats: 5;
    readonly proof: string;
    readonly requiresCanonicalLocationMatch: boolean;
  }
> = new Map([
  [
    'trego',
    {
      electedSeats: 5,
      proof: 'Trego five explicit elected commissioner labels',
      requiresCanonicalLocationMatch: false,
    },
  ],
  [
    'whitewater-rice',
    {
      electedSeats: 5,
      proof: 'Whitewater-Rice bylaws pp 3-4',
      requiresCanonicalLocationMatch: false,
    },
  ],
  [
    'pretty lake',
    {
      electedSeats: 5,
      proof: 'Pretty Lake bylaws pp 5-6 (2024 amendment)',
      requiresCanonicalLocationMatch: true,
    },
  ],
  [
    'lake ripley',
    {
      electedSeats: 5,
      proof: 'Lake Ripley election and roster rules',
      requiresCanonicalLocationMatch: true,
    },
  ],
]);

export type WiLakeBoardSizeResolution = {
  readonly electedSeats: 3 | 5 | null;
  readonly source: 'explicit_5_seat_bylaw' | 'explicit_3_seat_proof' | 'unconfirmed';
  readonly requiresCanonicalLocationMatch: boolean;
  readonly officerRolesAddSeats: false;
  readonly reason: string;
};

function normalizeLakeKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/[–—]/gu, '-')
    .replace(
      /\b(?:public\s+inland\s+)?(?:lakes?\s+)?(?:protection\s+(?:and\s+)?rehabilitation|rehabilitation|management|improvement|community)?\s*district\b/gu,
      '',
    )
    .replace(/\bprd\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Resolves elected commissioner board size without assuming 3 or 5 automatically.
 * Returns 5 only for verified five-seat bylaw proofs (Trego, Whitewater-Rice, Pretty Lake, Lake
 * Ripley) or explicit bylaw text stating 5 elected commissioners; returns 3 only when explicit
 * district evidence confirms 3 elected commissioners; otherwise `null` (`unconfirmed`).
 */
export function resolveWiLakeBoardSize(input: {
  readonly districtName: string;
  readonly bylawOrEvidenceText?: string | null;
}): WiLakeBoardSizeResolution {
  const key = normalizeLakeKey(input.districtName);
  const override = WI_LAKE_FIVE_SEAT_OVERRIDES.get(key);
  if (override !== undefined) {
    return {
      electedSeats: override.electedSeats,
      source: 'explicit_5_seat_bylaw',
      requiresCanonicalLocationMatch: override.requiresCanonicalLocationMatch,
      officerRolesAddSeats: false,
      reason: override.proof,
    };
  }

  const evidence = words(input.bylawOrEvidenceText ?? '');
  if (/\b(?:5|five)\s+(?:explicit\s+)?elected\s+commissioners?\b/iu.test(evidence)) {
    return {
      electedSeats: 5,
      source: 'explicit_5_seat_bylaw',
      requiresCanonicalLocationMatch: false,
      officerRolesAddSeats: false,
      reason: 'explicit bylaw or roster proof of five elected commissioners',
    };
  }
  if (/\b(?:3|three)\s+(?:explicit\s+)?elected\s+commissioners?\b/iu.test(evidence)) {
    return {
      electedSeats: 3,
      source: 'explicit_3_seat_proof',
      requiresCanonicalLocationMatch: false,
      officerRolesAddSeats: false,
      reason: 'explicit district proof of three elected commissioners',
    };
  }

  return {
    electedSeats: null,
    source: 'unconfirmed',
    requiresCanonicalLocationMatch: false,
    officerRolesAddSeats: false,
    reason: 'never assume 3 or 5 seats automatically without explicit district evidence',
  };
}

/**
 * Normalizes a printed lake-district term end without inventing month or day.
 * Bare years (`2027`) stay `'2027'` — NEVER inferred as `'2027-12-31'`.
 */
export function normalizeWiLakeTermEnd(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(raw);
  if (text === '') return null;
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(text);
  if (iso?.[1] && isIsoDate(iso[1])) return iso[1];
  const ym = /\b(20\d{2}-(?:0[1-9]|1[0-2]))\b/u.exec(text);
  if (ym?.[1]) return ym[1];
  const monthYear =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan\.?|feb\.?|mar\.?|apr\.?|jun\.?|jul\.?|aug\.?|sep\.?|sept\.?|oct\.?|nov\.?|dec\.?)\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const months = [
      'jan',
      'feb',
      'mar',
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
    ];
    const mIdx = months.indexOf(monthYear[1].slice(0, 3).toLowerCase());
    if (mIdx >= 0) return `${monthYear[2]}-${String(mIdx + 1).padStart(2, '0')}`;
  }
  const bareYear = /\b(20\d{2})\b/u.exec(text);
  return bareYear?.[1] ?? null;
}

export type BearLakeBoardEntry = {
  readonly name: string;
  readonly role: string;
  readonly termEnd: string | null;
  readonly isDelegate?: boolean;
  readonly isNominatorOnly?: boolean;
};

export type BearLakeReconciliationResult = {
  readonly confirmedHolders: readonly {
    readonly name: string;
    readonly role: string;
    readonly termEnd: string | null;
    readonly source: 'approved_org_minutes' | 'board_page_held_draft';
  }[];
  readonly excludedDelegates: readonly string[];
  readonly excludedNominators: readonly string[];
  readonly draftPromoted: boolean;
  readonly nextAnnualDateTentative: boolean;
};

/**
 * Reconciles Bear Lake PRD board page, unapproved Annual Meeting draft, and approved September 5
 * organization minutes. Never promotes an unapproved draft alone; excludes the 2 appointed
 * delegates and any nominator-only names.
 */
export function reconcileBearLakeBoard(input: {
  readonly boardPage: readonly BearLakeBoardEntry[];
  readonly annualDraft?: {
    readonly isApproved: boolean;
    readonly nomineeName: string;
    readonly nominatorName?: string | null;
    readonly proposedTermEnd: string | null;
    readonly nextAnnualDate?: string | null;
  } | null;
  readonly approvedOrgMinutes?: {
    readonly isApproved: boolean;
    readonly meetingDate: string;
    readonly confirmedMembers: readonly BearLakeBoardEntry[];
  } | null;
}): BearLakeReconciliationResult {
  const excludedDelegates: string[] = [];
  const excludedNominators: string[] = [];

  if (input.annualDraft?.nominatorName) {
    excludedNominators.push(words(input.annualDraft.nominatorName));
  }

  const filterEntry = (entry: BearLakeBoardEntry): boolean => {
    if (entry.isNominatorOnly === true) {
      excludedNominators.push(words(entry.name));
      return false;
    }
    const cls = classifyWiLakeElectorate({
      roleText: entry.role,
      governanceText: 'Wis. Stat. 33.28(2)(c) public inland lake district',
      isAppointedDelegate: entry.isDelegate === true,
    });
    if (cls.electorate === 'excluded_delegate') {
      excludedDelegates.push(words(entry.name));
      return false;
    }
    return cls.emitActiveRow;
  };

  // Only approved organization minutes confirm the successor alongside incumbents.
  if (input.approvedOrgMinutes && input.approvedOrgMinutes.isApproved) {
    const seen = new Set<string>();
    const confirmed: {
      readonly name: string;
      readonly role: string;
      readonly termEnd: string | null;
      readonly source: 'approved_org_minutes';
    }[] = [];
    for (const entry of input.approvedOrgMinutes.confirmedMembers) {
      if (!filterEntry(entry)) continue;
      const parsed = holderName(entry.name);
      if (parsed === null || !parsed.first || !parsed.last) continue;
      const key = nameKey(parsed.first, parsed.last);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      confirmed.push({
        name: parsed.full,
        role: words(entry.role) || 'Commissioner',
        termEnd: normalizeWiLakeTermEnd(entry.termEnd),
        source: 'approved_org_minutes',
      });
    }
    return {
      confirmedHolders: confirmed,
      excludedDelegates,
      excludedNominators,
      draftPromoted: true,
      nextAnnualDateTentative: true,
    };
  }

  // Without approved org minutes, NEVER promote the draft alone — keep only filtered board page entries.
  const seen = new Set<string>();
  const kept: {
    readonly name: string;
    readonly role: string;
    readonly termEnd: string | null;
    readonly source: 'board_page_held_draft';
  }[] = [];
  for (const entry of input.boardPage) {
    if (!filterEntry(entry)) continue;
    const parsed = holderName(entry.name);
    if (parsed === null || !parsed.first || !parsed.last) continue;
    const key = nameKey(parsed.first, parsed.last);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push({
      name: parsed.full,
      role: words(entry.role) || 'Commissioner',
      termEnd: normalizeWiLakeTermEnd(entry.termEnd),
      source: 'board_page_held_draft',
    });
  }

  return {
    confirmedHolders: kept,
    excludedDelegates,
    excludedNominators,
    draftPromoted: false,
    nextAnnualDateTentative: true,
  };
}

export type RankedStaggerCandidate = {
  readonly name: string;
  readonly votes: number;
};

export type RankedStaggerAssignment = {
  readonly name: string;
  readonly votes: number;
  readonly termYears: 3 | 2 | 1 | null;
  readonly termEnd: string | null;
  readonly status: 'assigned' | 'mediated_stagger_required';
};

/**
 * Assigns ranked stagger terms (3, 2, 1 years by descending vote count — e.g. Pine Lake Hiles
 * 17/8/5 votes -> 2029/2028/2027; Callahan & Mud 2025; Berry 31/29/27) instead of a default 3-year
 * calculation. Flags ties as `mediated_stagger_required`.
 */
export function assignRankedStaggerTerms(
  candidates: readonly RankedStaggerCandidate[],
  electionYear: number,
  options?: { readonly leaveUnnamedRenewalOpen?: boolean; readonly openRankIndex?: number },
): readonly RankedStaggerAssignment[] {
  const sorted = [...candidates].sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  const voteCounts = new Map<number, number>();
  for (const c of sorted) {
    voteCounts.set(c.votes, (voteCounts.get(c.votes) ?? 0) + 1);
  }
  const lengths = [3, 2, 1] as const;

  return sorted.map((candidate, idx) => {
    const tied = (voteCounts.get(candidate.votes) ?? 0) > 1;
    if (tied) {
      return {
        name: words(candidate.name),
        votes: candidate.votes,
        termYears: null,
        termEnd: null,
        status: 'mediated_stagger_required',
      };
    }
    if (
      options?.leaveUnnamedRenewalOpen === true &&
      options.openRankIndex !== undefined &&
      idx === options.openRankIndex
    ) {
      return {
        name: words(candidate.name),
        votes: candidate.votes,
        termYears: null,
        termEnd: null,
        status: 'assigned',
      };
    }
    const years = lengths[idx] ?? 1;
    return {
      name: words(candidate.name),
      votes: candidate.votes,
      termYears: years,
      termEnd: String(electionYear + years),
      status: 'assigned',
    };
  });
}

export type RockKoshkonongPacketResult =
  | {
      readonly kind: 'document_type_mismatch';
      readonly expected: 'candidate_list_or_minutes';
      readonly actualDocumentType: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'ok';
      readonly sectionsByYear: Readonly<Record<string, readonly string[]>>;
      readonly year2026Names: readonly string[];
      readonly year2025MinutesNames: readonly string[];
    };

/**
 * Guards against Rock Koshkonong document-type mismatches (e.g., Financial/Transactional Audit PDF
 * linked under a candidate-list label) and splits meeting sections by year heading so 2025 annual
 * meeting minutes and nominees NEVER reload as 2026 results.
 */
export function parseRockKoshkonongPacket(input: {
  readonly linkLabel: string;
  readonly documentText: string;
}): RockKoshkonongPacketResult {
  const text = input.documentText;
  const label = words(input.linkLabel);

  if (
    /\b(?:candidate|nominee|election|minutes|roster)\b/iu.test(label) &&
    /\b(?:transactional\s+audit|financial\s+audit|independent\s+auditor|balance\s+sheet|audit\s+report)\b/iu.test(
      text,
    )
  ) {
    return {
      kind: 'document_type_mismatch',
      expected: 'candidate_list_or_minutes',
      actualDocumentType: 'financial_audit',
      reason: 'linked document is a financial/transactional audit rather than a candidate list',
    };
  }

  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter(Boolean);

  const sections: Record<string, string[]> = {};
  let currentYear: string | null = null;
  let currentHeadingIsMinutes = false;

  for (const line of lines) {
    const headingMatch =
      /^(?:##?\s*)?(20\d{2})\s+annual\s+meeting\s+(agenda|minutes|packet|summary)\b/iu.exec(line);
    if (headingMatch?.[1] && headingMatch[2]) {
      currentYear = headingMatch[1];
      currentHeadingIsMinutes = headingMatch[2].toLowerCase() === 'minutes';
      sections[currentYear] ??= [];
      continue;
    }
    const datedMinutesHeading =
      /^(?:minutes\s+of\s+(?:the\s+)?)?(?:annual\s+meeting\s+)?(?:[a-z]+\s+\d{1,2},\s*)?(20\d{2})\s*(?:minutes|agenda)/iu.exec(
        line,
      );
    if (datedMinutesHeading?.[1]) {
      currentYear = datedMinutesHeading[1];
      currentHeadingIsMinutes = /minutes/iu.test(line);
      sections[currentYear] ??= [];
      continue;
    }

    if (currentYear === null) continue;
    const candidateMatch = /^(?:candidate|floor\s+nominee|nominee|elected)\s*[:–—-]\s*(.+)$/iu.exec(
      line,
    );
    if (candidateMatch?.[1]) {
      const parsed = holderName(candidateMatch[1]);
      if (parsed !== null) {
        const bucket = sections[currentYear] ?? [];
        if (!bucket.includes(parsed.full)) bucket.push(parsed.full);
        sections[currentYear] = bucket;
      }
      continue;
    }
    if (currentHeadingIsMinutes) {
      const inline = /\b(?:nominated|elected)\s+([A-Z][a-z]+\s+[A-Z][a-z]+)\b/u.exec(line);
      if (inline?.[1]) {
        const parsed = holderName(inline[1]);
        if (parsed !== null) {
          const bucket = sections[currentYear] ?? [];
          if (!bucket.includes(parsed.full)) bucket.push(parsed.full);
          sections[currentYear] = bucket;
        }
      }
    }
  }

  return {
    kind: 'ok',
    sectionsByYear: sections,
    year2026Names: sections['2026'] ?? [],
    year2025MinutesNames: sections['2025'] ?? [],
  };
}

export type LakeOnalaskaVacancyRow = {
  readonly vacant: true;
  readonly holder: null;
  readonly role: string | null;
  readonly asOf: string;
  readonly strippedFormerHolder: string | null;
};

/**
 * Parses a Lake Onalaska vacancy line such as `"Secretary: Vacant (Former Holder)"` into a dated
 * vacancy (`vacant: true`, `holder: null`, `asOf`), strictly stripping the parenthetical former
 * holder so the former holder is NEVER inserted as a current holder.
 */
export function parseLakeOnalaskaVacancy(
  rawLine: string,
  asOfDate: string,
): LakeOnalaskaVacancyRow | null {
  const cleaned = words(rawLine);
  if (!/\bvacan(?:t|cy)\b/iu.test(cleaned)) return null;
  const parenMatch = /\bvacan(?:t|cy)\s*\(([^)]+)\)/iu.exec(cleaned);
  const roleMatch = /^([A-Za-z][A-Za-z\s/-]{1,35}?)\s*[:–—-]\s*vacan/iu.exec(cleaned);
  return {
    vacant: true,
    holder: null,
    role: roleMatch?.[1] ? words(roleMatch[1]) : null,
    asOf: isIsoDate(asOfDate) ? asOfDate : '2026-09-16',
    strippedFormerHolder: parenMatch?.[1] ? words(parenMatch[1]) : null,
  };
}

export type NepcoRosterEntry = {
  readonly name: string;
  readonly role: string;
  readonly temporaryAppointmentToElectedSeat?: boolean;
  readonly isAppointedDelegate?: boolean;
  readonly termEnd?: string | null;
};

export type NepcoReconciliationResult = {
  readonly electedHolders: readonly {
    readonly name: string;
    readonly role: string;
    readonly selection: 'elected' | 'appointed';
    readonly appointedToElectedSeat: boolean;
    readonly termEnd: string | null;
  }[];
  readonly excludedDelegates: readonly string[];
  readonly noticeClassification: 'vacancy_recruitment_notice' | 'candidate_filing' | 'other';
  readonly isCandidateFiling: boolean;
  readonly replacementConflictHold: boolean;
};

/**
 * Reconciles NEPCO Lake District entries: separates temporary appointments to elected seats from
 * the two separately appointed town/county delegates, classifies vacancy recruitment calls as
 * non-filings, and flags conflicting replacement accounts across October/November/roster sources.
 */
export function reconcileNepcoBoard(input: {
  readonly entries: readonly NepcoRosterEntry[];
  readonly noticeText?: string | null;
  readonly octoberAccountReplacement?: string | null;
  readonly novemberOpeningsReplacement?: string | null;
}): NepcoReconciliationResult {
  const electedHolders: {
    readonly name: string;
    readonly role: string;
    readonly selection: 'elected' | 'appointed';
    readonly appointedToElectedSeat: boolean;
    readonly termEnd: string | null;
  }[] = [];
  const excludedDelegates: string[] = [];

  for (const entry of input.entries) {
    const cls = classifyWiLakeElectorate({
      roleText: entry.role,
      governanceText: 'Wis. Stat. 33.28(2)(c) public inland lake district',
      isAppointedDelegate: entry.isAppointedDelegate === true,
    });
    if (cls.electorate === 'excluded_delegate') {
      excludedDelegates.push(words(entry.name));
      continue;
    }
    const parsed = holderName(entry.name);
    if (parsed === null) continue;
    const tempAppointed = entry.temporaryAppointmentToElectedSeat === true;
    electedHolders.push({
      name: parsed.full,
      role: words(entry.role) || 'Commissioner',
      selection: tempAppointed ? 'appointed' : 'elected',
      appointedToElectedSeat: tempAppointed,
      termEnd: normalizeWiLakeTermEnd(entry.termEnd),
    });
  }

  const notice = words(input.noticeText ?? '');
  const isVacancyRequest =
    /\b(?:opportunities\s+to\s+serve|help\s+shape\s+what['’]?s\s+next|open\s+board\s+seats?|seeking\s+(?:interested|volunteers|applicants)|vacancy\s+request|letter\s+of\s+interest)\b/iu.test(
      notice,
    );
  const isFiling =
    !isVacancyRequest &&
    /\b(?:certified\s+candidate\s+list|nomination\s+papers\s+filed|official\s+ballot\s+filing)\b/iu.test(
      notice,
    );

  const oct = input.octoberAccountReplacement
    ? words(input.octoberAccountReplacement).toLowerCase()
    : null;
  const nov = input.novemberOpeningsReplacement
    ? words(input.novemberOpeningsReplacement).toLowerCase()
    : null;
  const replacementConflictHold = oct !== null && nov !== null && oct !== nov;

  return {
    electedHolders,
    excludedDelegates,
    noticeClassification: isVacancyRequest
      ? 'vacancy_recruitment_notice'
      : isFiling
        ? 'candidate_filing'
        : 'other',
    isCandidateFiling: isFiling,
    replacementConflictHold,
  };
}

export type WiLakeScheduleRule = {
  readonly districtKey: string;
  readonly annualWindowStart: string;
  readonly annualWindowEnd: string;
  readonly monitorDaysBeforeWindow: number;
  readonly nominationLeadDays: number | null;
  readonly noticeLeadDays: number | null;
  readonly specificFilingCutoff: string | null;
  readonly scheduled2027Meeting: string | null;
  readonly tentative: boolean;
  readonly scope: 'district_specific' | 'uw_extension_default';
};

/**
 * Returns the district-specific nomination/meeting schedule rule or the May 22–Sep 8 UW Extension
 * default window. NEVER broadcasts a statewide 45-day filing rule.
 */
export function resolveWiLakeSchedule(districtName: string): WiLakeScheduleRule {
  const key = normalizeLakeKey(districtName);

  if (key === 'lake ripley' || key === 'ripley') {
    return {
      districtKey: 'lake-ripley',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: 45,
      noticeLeadDays: null,
      specificFilingCutoff: 'before 2027-07-07',
      scheduled2027Meeting: '2027-08-21',
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'whitewater-rice') {
    return {
      districtKey: 'whitewater-rice',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: 35,
      noticeLeadDays: 30,
      specificFilingCutoff: null,
      scheduled2027Meeting: null,
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'pretty lake' || key === 'pretty') {
    return {
      districtKey: 'pretty-lake',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: 45,
      noticeLeadDays: 14,
      specificFilingCutoff: null,
      scheduled2027Meeting: null,
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'horseshoe' || key === 'horseshoe lake') {
    return {
      districtKey: 'horseshoe',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: null,
      noticeLeadDays: null,
      specificFilingCutoff: '2026-08-13T16:00',
      scheduled2027Meeting: null,
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'trego') {
    return {
      districtKey: 'trego',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: null,
      noticeLeadDays: null,
      specificFilingCutoff: null,
      scheduled2027Meeting: '2027-06-05',
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'pine lake' || key === 'pine') {
    return {
      districtKey: 'pine-lake',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: null,
      noticeLeadDays: null,
      specificFilingCutoff: null,
      scheduled2027Meeting: '2027-07-03',
      tentative: false,
      scope: 'district_specific',
    };
  }
  if (key === 'bear lake' || key === 'bear') {
    return {
      districtKey: 'bear-lake',
      annualWindowStart: '05-22',
      annualWindowEnd: '09-08',
      monitorDaysBeforeWindow: 60,
      nominationLeadDays: null,
      noticeLeadDays: null,
      specificFilingCutoff: null,
      scheduled2027Meeting: '2027-09-04',
      tentative: true,
      scope: 'district_specific',
    };
  }

  return {
    districtKey: key || 'default',
    annualWindowStart: '05-22',
    annualWindowEnd: '09-08',
    monitorDaysBeforeWindow: 60,
    nominationLeadDays: null,
    noticeLeadDays: null,
    specificFilingCutoff: null,
    scheduled2027Meeting: null,
    tentative: false,
    scope: 'uw_extension_default',
  };
}

// ============================================================================
// CR-16: WI DOR LGSDIST303WI & UW Extension Lake District Crosswalk
// ============================================================================

export type WiDorDistrictType = 'LR' | 'TS' | 'MS';

export type WiDorMunicipalityLink = {
  readonly county: string;
  readonly municipality: string;
};

export type WiDorSpecialDistrictRecord = {
  /** Preserves leading zeros (e.g. `D0624`, `D0014`, `D0544`). Not a permanent seat ID. */
  readonly taxCode: string;
  readonly districtType: WiDorDistrictType;
  readonly name: string;
  /** Full set of counties covered by the district (never truncated to first county). */
  readonly counties: readonly string[];
  readonly municipalities: readonly WiDorMunicipalityLink[];
  readonly isPermanentSeatId: false;
};

export type WiDorParseResult = {
  /** Strictly `LR` (lake rehabilitation) rows entering the lake crosswalk. */
  readonly lakeDistricts: readonly WiDorSpecialDistrictRecord[];
  /** Town Sanitary (`TS`) districts kept strictly separate. */
  readonly townSanitaryDistricts: readonly WiDorSpecialDistrictRecord[];
  /** Metropolitan Sewerage (`MS`) districts kept strictly separate. */
  readonly metroSewerageDistricts: readonly WiDorSpecialDistrictRecord[];
};

const DOR_PAGE_HEADER_RE =
  /^(?:LGSDIST303WI|WISCONSIN\s+DEPARTMENT\s+OF\s+REVENUE|SPECIAL\s+TAXING\s+DISTRICTS|CODE\s+TYPE\s+DISTRICT|PAGE\s+\d+|RUN\s+DATE|AS\s+OF\s+)/iu;

const DOR_START_RE =
  /^(D\d{4})\s+(LR|TS|MS)\s+(.+?)(?:\s{2,}|\s*\|\s*)([A-Za-z][A-Za-z.\s'-]+?)(?:\s{2,}|\s*\/\s*|\s*\|\s*)((?:Town|City|Village)\s+of\s+.+|(?:T|C|V)\s+.+)$/iu;

const DOR_START_SIMPLE_RE = /^(D\d{4})\s+(LR|TS|MS)\s+(.+)$/iu;

const DOR_GEO_CONTINUATION_RE =
  /^(?:\s*\|\s*)?([A-Za-z][A-Za-z.\s'-]+?)(?:\s{2,}|\s*\/\s*|\s*\|\s*)((?:Town|City|Village)\s+of\s+.+|(?:T|C|V)\s+[A-Za-z].+)$/iu;

/**
 * Parses lines from WI DOR `LGSDIST303WI` (`sptxds.pdf`):
 * - Preserves leading zeros on tax codes (`D0624`, `D0014`).
 * - Filters strictly to `LR` rows for `lakeDistricts`, keeping `TS` and `MS` separate.
 * - Carries wrapped district names and multi-county / multi-municipality continuations over page
 *   headings, retaining the full county set and municipality list.
 */
export function parseWiDorSpecialDistrictLines(lines: readonly string[]): WiDorParseResult {
  type MutableDor = {
    taxCode: string;
    districtType: WiDorDistrictType;
    name: string;
    counties: Set<string>;
    municipalities: WiDorMunicipalityLink[];
    muniKeys: Set<string>;
  };

  const all: MutableDor[] = [];
  let current: MutableDor | null = null;

  const addGeo = (target: MutableDor, countyRaw: string, muniRaw: string) => {
    const county = words(countyRaw).replace(/\s+County$/iu, '');
    const municipality = words(muniRaw);
    if (county === '' || municipality === '') return;
    target.counties.add(county);
    const pairKey = `${county.toLowerCase()}|${municipality.toLowerCase()}`;
    if (!target.muniKeys.has(pairKey)) {
      target.muniKeys.add(pairKey);
      target.municipalities.push({ county, municipality });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '' || DOR_PAGE_HEADER_RE.test(trimmed)) continue;

    const fullMatch = DOR_START_RE.exec(trimmed);
    if (fullMatch?.[1] && fullMatch[2] && fullMatch[3] && fullMatch[4] && fullMatch[5]) {
      current = {
        taxCode: fullMatch[1].toUpperCase(),
        districtType: fullMatch[2].toUpperCase() as WiDorDistrictType,
        name: words(fullMatch[3]),
        counties: new Set(),
        municipalities: [],
        muniKeys: new Set(),
      };
      addGeo(current, fullMatch[4], fullMatch[5]);
      all.push(current);
      continue;
    }

    const simpleMatch = DOR_START_SIMPLE_RE.exec(trimmed);
    if (simpleMatch?.[1] && simpleMatch[2] && simpleMatch[3]) {
      current = {
        taxCode: simpleMatch[1].toUpperCase(),
        districtType: simpleMatch[2].toUpperCase() as WiDorDistrictType,
        name: words(simpleMatch[3]),
        counties: new Set(),
        municipalities: [],
        muniKeys: new Set(),
      };
      all.push(current);
      continue;
    }

    if (current === null) continue;

    const geoCont = DOR_GEO_CONTINUATION_RE.exec(trimmed);
    if (geoCont?.[1] && geoCont[2]) {
      addGeo(current, geoCont[1], geoCont[2]);
      continue;
    }

    // Wrapped district name continuation line.
    if (!/^\d+$/u.test(trimmed) && !looksPersonal(trimmed)) {
      current.name = words(`${current.name} ${trimmed}`);
    }
  }

  const finalize = (m: MutableDor): WiDorSpecialDistrictRecord => ({
    taxCode: m.taxCode,
    districtType: m.districtType,
    name: m.name,
    counties: [...m.counties],
    municipalities: m.municipalities,
    isPermanentSeatId: false,
  });

  return {
    lakeDistricts: all.filter((r) => r.districtType === 'LR').map(finalize),
    townSanitaryDistricts: all.filter((r) => r.districtType === 'TS').map(finalize),
    metroSewerageDistricts: all.filter((r) => r.districtType === 'MS').map(finalize),
  };
}

export type UwLakesIndexCard = {
  readonly name: string;
  readonly counties: readonly string[];
  readonly waterbodyId: string | null;
  readonly website: string | null;
  readonly suppressedSocialUrl: boolean;
  readonly isPermanentSeatId: false;
};

const SOCIAL_HOST_RE =
  /(?:^|\.)(?:facebook\.com|fb\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|tiktok\.com)$/iu;

function isSocialWebsite(rawUrl: string): boolean {
  try {
    return SOCIAL_HOST_RE.test(new URL(rawUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Parses UW-Stevens Point Extension Lakes index cards (`extensionlakes.org`).
 * Extracts district name, counties, waterbody ID, and official website while suppressing social
 * media links. Marks `isPermanentSeatId: false` because waterbody IDs name water, not seats.
 */
export function parseUwLakesIndexCards(html: string): readonly UwLakesIndexCard[] {
  const $ = load(html);
  const cards: UwLakesIndexCard[] = [];

  $('.lake-card, .org-card, article, tr[data-org-id], li.organization').each((_idx, el) => {
    const $el = $(el);
    const name = words($el.find('h2, h3, h4, .org-name, .district-name, td.name').first().text());
    if (name === '') return;

    const countyRaw = words($el.find('.county, .counties, td.county').first().text()).replace(
      /^Count(?:y|ies)\s*:\s*/iu,
      '',
    );
    const counties = countyRaw
      .split(/[,;/]+/u)
      .map((c) => words(c).replace(/\s+County$/iu, ''))
      .filter(Boolean);

    const text = words($el.text());
    const wbicMatch =
      /\b(?:WBIC|Waterbody\s+ID)\s*[:#]?\s*(\d{4,9})\b/iu.exec(text) ??
      /\b(\d{5,9})\b/u.exec(words($el.find('.wbic, .waterbody-id, td.wbic').first().text()));
    const waterbodyId = wbicMatch?.[1] ?? null;

    let website: string | null = null;
    let suppressedSocialUrl = false;
    for (const anchor of $el.find('a[href]').toArray()) {
      const href = $(anchor).attr('href')?.trim() ?? '';
      if (href === '' || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
      const safe = officialUrl(href);
      if (safe === null) continue;
      if (isSocialWebsite(safe)) {
        suppressedSocialUrl = true;
        continue;
      }
      website = safe;
      break;
    }

    cards.push({
      name,
      counties,
      waterbodyId,
      website,
      suppressedSocialUrl,
      isPermanentSeatId: false,
    });
  });

  return cards;
}

export type WiLakeSnapshotUnit = {
  readonly slug: string;
  readonly unitKey: string;
  readonly name: string;
  readonly counties: readonly string[];
  readonly template?: 'lake_commissioner' | 'other_template' | 'no_office';
  readonly aliases?: readonly string[];
};

export type WiLakeCrosswalkMatch = {
  readonly taxCode: string;
  readonly dorName: string;
  readonly counties: readonly string[];
  readonly snapshotSlug?: string;
  readonly snapshotUnitKey?: string;
  readonly uwWebsite?: string | null;
  readonly inferredSeats: 0;
  readonly reason: string;
  readonly requiresFirstElectorMeeting?: boolean;
  readonly canCountSeats?: boolean;
};

export type WiLakeCrosswalkResult = {
  readonly matched_1to1: readonly WiLakeCrosswalkMatch[];
  readonly alias_review: readonly WiLakeCrosswalkMatch[];
  readonly county_conflict: readonly WiLakeCrosswalkMatch[];
  readonly multiple_match: readonly WiLakeCrosswalkMatch[];
  readonly other_template: readonly WiLakeCrosswalkMatch[];
  readonly no_office: readonly WiLakeCrosswalkMatch[];
  readonly unmatched_queue: readonly WiLakeCrosswalkMatch[];
  /** Existing snapshot units absent from DOR (e.g., NEPCO): index absence CANNOT close an office. */
  readonly unlinkedSnapshot: readonly {
    readonly slug: string;
    readonly unitKey: string;
    readonly name: string;
    readonly canCloseOffice: false;
    readonly reason: string;
  }[];
  readonly unlinkedUw: readonly UwLakesIndexCard[];
};

function normCompareName(name: string): string {
  return normalizeLakeKey(name)
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Crosswalks WI DOR `LR` rows, UW Extension index cards, and existing WI office snapshots.
 * - Produces explicit review buckets (`matched_1to1`, `alias_review`, `county_conflict`,
 *   `multiple_match`, `other_template`, `no_office`, `unmatched_queue`).
 * - Taxation alone NEVER establishes election method or multiplies rows by 3 (`inferredSeats: 0`).
 * - Reverse unlinked snapshot units (e.g., NEPCO absent from DOR) NEVER close an office.
 * - Newly formed ordinance districts (e.g., Moose Lake `D0641` ordinance `180-64`) require a first
 *   elector meeting result before counting seats.
 */
export function crosswalkWiLakeDistricts(input: {
  readonly dorRows: readonly WiDorSpecialDistrictRecord[];
  readonly uwCards: readonly UwLakesIndexCard[];
  readonly snapshotUnits: readonly WiLakeSnapshotUnit[];
  readonly pendingOrdinanceCodes?: ReadonlySet<string>;
  readonly governanceNotesByTaxCode?: Readonly<Record<string, string>>;
}): WiLakeCrosswalkResult {
  const lrRows = input.dorRows.filter((r) => r.districtType === 'LR');
  const matched_1to1: WiLakeCrosswalkMatch[] = [];
  const alias_review: WiLakeCrosswalkMatch[] = [];
  const county_conflict: WiLakeCrosswalkMatch[] = [];
  const multiple_match: WiLakeCrosswalkMatch[] = [];
  const other_template: WiLakeCrosswalkMatch[] = [];
  const no_office: WiLakeCrosswalkMatch[] = [];
  const unmatched_queue: WiLakeCrosswalkMatch[] = [];

  const linkedSnapshotSlugs = new Set<string>();
  const linkedUwIdx = new Set<number>();

  const snapshotCandidates = input.snapshotUnits.map((u) => ({
    id: u.slug,
    taxCode: null,
    name: u.name,
    state: 'WI',
    counties: u.counties,
    unit: u,
  }));

  for (const dor of lrRows) {
    const dorNorm = normCompareName(dor.name);

    // Find matching UW card (if any) for website discovery.
    let uwWebsite: string | null = null;
    for (let i = 0; i < input.uwCards.length; i += 1) {
      const card = input.uwCards[i];
      if (card === undefined) continue;
      if (normCompareName(card.name) !== dorNorm) continue;
      const dorCounties = new Set(dor.counties.map((c) => c.toLowerCase()));
      const countyOverlap =
        card.counties.length === 0 || card.counties.some((c) => dorCounties.has(c.toLowerCase()));
      if (countyOverlap) {
        linkedUwIdx.add(i);
        uwWebsite = card.website;
        break;
      }
    }

    const exOfficioNote = input.governanceNotesByTaxCode?.[dor.taxCode] ?? '';
    const exOfficio = classifyExOfficioControlBody({ text: exOfficioNote });
    const isPendingOrdinance = input.pendingOrdinanceCodes?.has(dor.taxCode) === true;

    const geoMatch = disambiguateDistrictByCounty(
      {
        name: dor.name,
        state: 'WI',
        counties: dor.counties,
        municipalities: dor.municipalities.map((m) => m.municipality),
      },
      snapshotCandidates,
    );

    if (geoMatch.kind === 'matched') {
      const snap = geoMatch.candidate.unit;
      linkedSnapshotSlugs.add(snap.slug);
      const base: WiLakeCrosswalkMatch = {
        taxCode: dor.taxCode,
        dorName: dor.name,
        counties: dor.counties,
        snapshotSlug: snap.slug,
        snapshotUnitKey: snap.unitKey,
        uwWebsite,
        inferredSeats: 0,
        reason: 'normalized name and county match',
      };
      if (snap.template === 'other_template') {
        other_template.push({
          ...base,
          reason: 'matched unit uses non-lake-commissioner template',
        });
      } else if (snap.template === 'no_office') {
        no_office.push({ ...base, reason: 'matched unit currently carries no modeled office' });
      } else {
        matched_1to1.push(base);
      }
      continue;
    }

    if (geoMatch.kind === 'county_conflict') {
      county_conflict.push({
        taxCode: dor.taxCode,
        dorName: dor.name,
        counties: dor.counties,
        uwWebsite,
        inferredSeats: 0,
        reason: geoMatch.reason,
      });
      continue;
    }

    if (geoMatch.kind === 'ambiguous') {
      multiple_match.push({
        taxCode: dor.taxCode,
        dorName: dor.name,
        counties: dor.counties,
        uwWebsite,
        inferredSeats: 0,
        reason: geoMatch.reason,
      });
      continue;
    }

    // Check alias match against snapshot aliases within overlapping county.
    const dorCounties = new Set(dor.counties.map((c) => c.toLowerCase()));
    const aliasHits = input.snapshotUnits.filter((u) => {
      const hasAlias = (u.aliases ?? []).some((a) => normCompareName(a) === dorNorm);
      if (!hasAlias) return false;
      return u.counties.some((c) => dorCounties.has(c.toLowerCase()));
    });
    if (aliasHits.length === 1 && aliasHits[0] !== undefined) {
      linkedSnapshotSlugs.add(aliasHits[0].slug);
      alias_review.push({
        taxCode: dor.taxCode,
        dorName: dor.name,
        counties: dor.counties,
        snapshotSlug: aliasHits[0].slug,
        snapshotUnitKey: aliasHits[0].unitKey,
        uwWebsite,
        inferredSeats: 0,
        reason: 'matched via alias within overlapping county; requires alias review',
      });
      continue;
    }

    if (exOfficio.kind === 'ex_officio_municipal') {
      other_template.push({
        taxCode: dor.taxCode,
        dorName: dor.name,
        counties: dor.counties,
        uwWebsite,
        inferredSeats: 0,
        reason: exOfficio.reason,
      });
      continue;
    }

    unmatched_queue.push({
      taxCode: dor.taxCode,
      dorName: dor.name,
      counties: dor.counties,
      uwWebsite,
      inferredSeats: 0,
      requiresFirstElectorMeeting: isPendingOrdinance,
      canCountSeats: false,
      reason: isPendingOrdinance
        ? 'newly enrolled ordinance district; obtain first elector meeting result before counting seats'
        : 'unmatched DOR LR work queue item; taxation alone never establishes election method or seat count',
    });
  }

  const unlinkedSnapshot = input.snapshotUnits
    .filter((u) => !linkedSnapshotSlugs.has(u.slug))
    .map((u) => ({
      slug: u.slug,
      unitKey: u.unitKey,
      name: u.name,
      canCloseOffice: false as const,
      reason: 'absence from DOR edition cannot close an active office',
    }));

  const unlinkedUw = input.uwCards.filter((_c, idx) => !linkedUwIdx.has(idx));

  return {
    matched_1to1,
    alias_review,
    county_conflict,
    multiple_match,
    other_template,
    no_office,
    unmatched_queue,
    unlinkedSnapshot,
    unlinkedUw,
  };
}

// ============================================================================
// Wave 2 body regression helpers (Tug, Crescent, Squash, Berry, White Potato, Tainter)
// ============================================================================

export type TugLakeSeatRecord = {
  readonly name: string;
  readonly role: string;
  readonly termEnd: string | null;
  readonly plannedDepartureDate: string | null;
  readonly excludedDeputy: boolean;
};

/**
 * Evaluates Tug Lake (D0624) entries: preserves underlying seat term end even when an incumbent
 * announces an earlier planned departure (Apr 1, 2027), and excludes any deputy whose selection is
 * unproven.
 */
export function parseTugLakeMember(input: {
  readonly name: string;
  readonly role: string;
  readonly termEnd: string | null;
  readonly plannedDepartureDate?: string | null;
}): TugLakeSeatRecord | null {
  const cls = classifyWiLakeElectorate({
    roleText: input.role,
    governanceText: 'Wis. Stat. 33.28(2)(c) public inland lake district',
  });
  if (cls.electorate === 'excluded_delegate') {
    return {
      name: words(input.name),
      role: words(input.role),
      termEnd: null,
      plannedDepartureDate: null,
      excludedDeputy: true,
    };
  }
  const parsed = holderName(input.name);
  if (parsed === null) return null;
  return {
    name: parsed.full,
    role: words(input.role) || 'Commissioner',
    termEnd: normalizeWiLakeTermEnd(input.termEnd),
    plannedDepartureDate:
      input.plannedDepartureDate && isIsoDate(input.plannedDepartureDate)
        ? input.plannedDepartureDate
        : null,
    excludedDeputy: false,
  };
}

export type CrescentMeetingDateCheck = {
  readonly agendaDate: string;
  readonly letterClaimedWeekday: string;
  readonly letterDate: string;
  readonly actualLetterWeekday: string;
  readonly dateContradiction: boolean;
  readonly heldMeetingDate: string | null;
  readonly nextConfirmedDate: string | null;
};

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/**
 * Checks Crescent Lake (D0625) meeting-date contradictions (e.g., agenda gives Sep 5, 2026 while
 * letter gives "Saturday Sep 6, 2026" — Sep 6, 2026 is a Sunday). Holds precise date on conflict.
 */
export function checkCrescentMeetingDateContradiction(input: {
  readonly agendaDate: string;
  readonly letterDate: string;
  readonly letterClaimedWeekday: string;
  readonly nextConfirmedDate?: string | null;
}): CrescentMeetingDateCheck {
  const dt = new Date(`${input.letterDate}T00:00:00Z`);
  const actualWeekday = WEEKDAYS[dt.getUTCDay()] ?? 'Unknown';
  const weekdayMismatch =
    actualWeekday.toLowerCase() !== words(input.letterClaimedWeekday).toLowerCase();
  const dateMismatch = input.agendaDate !== input.letterDate;
  const contradiction = weekdayMismatch || dateMismatch;
  return {
    agendaDate: input.agendaDate,
    letterClaimedWeekday: words(input.letterClaimedWeekday),
    letterDate: input.letterDate,
    actualLetterWeekday: actualWeekday,
    dateContradiction: contradiction,
    heldMeetingDate: contradiction ? null : input.agendaDate,
    nextConfirmedDate: input.nextConfirmedDate ?? null,
  };
}

/**
 * Evaluates Berry Lake (D0639) internal officer votes: confirms board officer roles without creating
 * a new public term or altering the commissioner's underlying term end.
 */
export function applyInternalOfficerVote(input: {
  readonly memberName: string;
  readonly existingTermEnd: string | null;
  readonly newOfficerRole: string;
  readonly officerVoteDate: string;
}): {
  readonly memberName: string;
  readonly role: string;
  readonly termEnd: string | null;
  readonly internalOfficerVoteChangesTerm: false;
  readonly officerRoleUpdatedOn: string;
} {
  return {
    memberName: words(input.memberName),
    role: words(input.newOfficerRole),
    termEnd: normalizeWiLakeTermEnd(input.existingTermEnd),
    internalOfficerVoteChangesTerm: false,
    officerRoleUpdatedOn: input.officerVoteDate,
  };
}

/**
 * Evaluates White Potato Lake (D0636) agenda mentions: a person's name printed near an election
 * heading in an agenda CANNOT prove nomination or election victory.
 */
export function evaluateAgendaElectionMention(input: {
  readonly agendaHeading: string;
  readonly nearbyName: string;
}): {
  readonly nearbyName: string;
  readonly agendaNameProvesElection: false;
  readonly agendaNameProvesNomination: false;
  readonly stage: ReturnType<typeof classifyElectionStageEvidence>['stage'];
} {
  const stage = classifyElectionStageEvidence({
    title: input.agendaHeading,
    bodyText: `${input.agendaHeading} ${input.nearbyName}`,
  });
  return {
    nearbyName: words(input.nearbyName),
    agendaNameProvesElection: false,
    agendaNameProvesNomination: false,
    stage: stage.stage,
  };
}

/**
 * Parses Tainter Lake (D0631) two-column PDF packet items by splitting columns geometrically via
 * `splitColumnsByX` and reading ONLY the right-side commissioner column so project titles on the
 * left NEVER interleave with commissioner names.
 */
export function parseTainterRightColumnRoster(
  items: readonly PositionedPdfItem[],
  options?: { readonly minGap?: number },
): readonly { readonly name: string; readonly role: string | null }[] {
  const columns = splitColumnsByX(items, { minGap: options?.minGap ?? 50, maxColumns: 2 });
  if (columns.length < 2) return [];
  const rightColumn = columns[columns.length - 1] ?? [];
  const lines = assembleReadingLines(rightColumn);
  const results: { readonly name: string; readonly role: string | null }[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (
      /^(?:board\s+of\s+commissioners|commissioners|officers|tainter\s+lake)/iu.test(line) ||
      isExcludedSpecialDistrictRole(line)
    ) {
      continue;
    }
    const split = /^([^,–—:-]{3,50})\s*[,–—:-]\s*(.+)$/u.exec(line);
    const rawName = split?.[1] ? words(split[1]) : line;
    const rawRole = split?.[2] ? words(split[2]) : null;
    if (rawRole !== null && isExcludedSpecialDistrictRole(rawRole)) continue;
    const parsed = holderName(rawName);
    if (parsed === null || !parsed.first || !parsed.last) continue;
    const key = nameKey(parsed.first, parsed.last);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    results.push({ name: parsed.full, role: rawRole });
  }

  return results;
}

// ============================================================================
// Live HTML Board Parser & Networked Reader
// ============================================================================

export type WiLakeDistrictTarget = {
  readonly taxCode: string | null;
  readonly name: string;
  readonly counties: readonly string[];
  readonly url: string;
  readonly governanceText: string;
  readonly bylawText?: string | null;
  readonly asOf?: string | null;
};

export type WiLakeParsedBoard = {
  readonly electorate: WiLakeElectorateClassification;
  readonly boardSize: WiLakeBoardSizeResolution;
  readonly rows: readonly DirectoryRow[];
  readonly skippedCount: number;
};

/**
 * Parses a Wisconsin lake district HTML board page into `DirectoryRow`s, enforcing:
 * 1. Landowner-only hold guard (`classifyWiLakeElectorate` FIRST -> zero active rows if held).
 * 2. Exclusion of town/county delegates, nonvoting staff, and personal contact data.
 * 3. Preservation of explicit dated vacancies (stripping parenthetical former holder).
 * 4. One-year reader floor via `isTermEndBeyondReaderFloor`.
 */
export function parseWiLakeBoardHtml(
  html: string,
  target: WiLakeDistrictTarget,
  readOn: string,
): WiLakeParsedBoard {
  const electorate = classifyWiLakeElectorate({ governanceText: target.governanceText });
  const boardSize = resolveWiLakeBoardSize({
    districtName: target.name,
    bylawOrEvidenceText: target.bylawText ?? target.governanceText,
  });

  if (!electorate.emitActiveRow || isSuspiciousPage(html)) {
    return { electorate, boardSize, rows: [], skippedCount: 0 };
  }

  const $ = load(html);
  $('script, style, noscript, nav, footer, aside, form, template').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let skippedCount = 0;
  const primaryCounty = target.counties[0] ?? null;

  const processCandidate = (rawRole: string, rawName: string, rawTerm: string | null) => {
    const cleanRole = words(rawRole);
    const cleanName = words(rawName);
    if (cleanName === '') return;

    const seatElectorate = classifyWiLakeElectorate({
      roleText: cleanRole,
      governanceText: target.governanceText,
    });
    if (!seatElectorate.emitActiveRow || isExcludedSpecialDistrictRole(cleanRole, cleanName)) {
      skippedCount += 1;
      return;
    }

    // Explicit dated vacancy (e.g., Lake Onalaska "Vacant (Former Holder)").
    if (/\bvacan(?:t|cy)\b/iu.test(cleanName)) {
      const vac = parseLakeOnalaskaVacancy(
        `${cleanRole ? `${cleanRole}: ` : ''}${cleanName}`,
        target.asOf ?? readOn,
      );
      if (vac !== null) {
        rows.push(
          directoryRow({
            directory: WI_LAKE_DISTRICTS.key,
            unit: {
              state: 'WI',
              name: target.name,
              kind: 'special_district',
              county: primaryCounty,
            },
            officeTitle: 'Commissioner',
            bodyName: 'Board of Commissioners',
            role: vac.role ?? (cleanRole || null),
            holder: null,
            vacant: true,
            asOf: vac.asOf,
            bodySize: boardSize.electedSeats,
            selection: 'elected',
            sourceUrl: target.url,
            quote: words(`${target.name} | ${cleanRole || 'Commissioner'} | Vacant`),
            readOn,
          }),
        );
      }
      return;
    }

    const strippedName = cleanName.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
    const parsed = holderName(strippedName);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(strippedName, parsed)) {
      skippedCount += 1;
      return;
    }

    const termEnd = normalizeWiLakeTermEnd(rawTerm);
    if (isTermEndBeyondReaderFloor(termEnd, readOn)) {
      skippedCount += 1;
      return;
    }

    // Officer role changes within the same district do not create extra seats.
    const personKey = nameKey(parsed.first, parsed.last);
    if (!personKey || seen.has(personKey)) return;
    seen.add(personKey);

    rows.push(
      directoryRow({
        directory: WI_LAKE_DISTRICTS.key,
        unit: {
          state: 'WI',
          name: target.name,
          kind: 'special_district',
          county: primaryCounty,
        },
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        role: cleanRole || null,
        holder: parsed,
        termEnd,
        bodySize: boardSize.electedSeats,
        selection: 'elected',
        asOf: target.asOf ?? null,
        sourceUrl: target.url,
        quote: words(
          `${target.name} | ${parsed.full}${cleanRole ? ` | ${cleanRole}` : ''}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
        ),
        readOn,
      }),
    );
  };

  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td')
      .map((_, c) => words($(c).text()))
      .get();
    if (cells.length >= 2) {
      processCandidate(cells[0] ?? '', cells[1] ?? '', cells[2] ?? null);
    }
  });

  if (rows.length === 0) {
    $('li, p').each((_idx, el) => {
      const line = words($(el).text());
      const m = /^([^:–—-]{2,40})\s*[:–—-]\s*(.+)$/u.exec(line);
      if (m?.[1] && m[2]) {
        const termMatch =
          /\b(?:term\s*(?:ends?|expires?)?[:\s]*)?(20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/iu.exec(m[2]);
        const namePart = termMatch
          ? m[2].slice(0, termMatch.index).replace(/[,;\s-]+$/u, '')
          : m[2];
        processCandidate(m[1], namePart, termMatch?.[1] ?? null);
      }
    });
  }

  return {
    electorate,
    boardSize,
    rows: cleanRows(rows).rows,
    skippedCount,
  };
}

const WiLakeDistrictTargetSchema = z.strictObject({
  taxCode: z.string().nullable(),
  name: z.string().min(1),
  counties: z.array(z.string().min(1)),
  url: z.url(),
  governanceText: z.string().min(1),
  bylawText: z.string().nullable().optional(),
  asOf: z.string().nullable().optional(),
});

const WiLakeDistrictTargetsFileSchema = z.strictObject({
  targets: z.array(WiLakeDistrictTargetSchema),
});

const wiLakeTargetsCache = new Map<string, readonly WiLakeDistrictTarget[]>();

/** Loads verified Wisconsin public inland lake district targets from `data/wi-lake-district-targets.json`. */
export function loadWiLakeDistrictTargets(
  dir: string = dataDir(),
): readonly WiLakeDistrictTarget[] {
  const existing = wiLakeTargetsCache.get(dir);
  if (existing !== undefined) return existing;
  const raw = readFileSync(join(dir, 'wi-lake-district-targets.json'), 'utf8');
  const parsed = WiLakeDistrictTargetsFileSchema.parse(JSON.parse(raw)).targets.map(
    (item): WiLakeDistrictTarget => ({
      taxCode: item.taxCode,
      name: item.name,
      counties: item.counties,
      url: item.url,
      governanceText: item.governanceText,
      ...(item.bylawText !== undefined ? { bylawText: item.bylawText } : {}),
      ...(item.asOf !== undefined ? { asOf: item.asOf } : {}),
    }),
  );
  wiLakeTargetsCache.set(dir, parsed);
  return parsed;
}

/**
 * Live networked reader for verified Wisconsin public inland lake district boards.
 * Always checks electorate eligibility first and holds landowner-only boards out of active rows.
 * Calling with no targets fails instead of returning `ok` with 0 rows.
 */
export async function readWiLakeDistricts(
  ctx: RunContext,
  targets: readonly WiLakeDistrictTarget[] = [],
): Promise<DirectoryRead> {
  const directory = WI_LAKE_DISTRICTS.key;
  if (targets.length === 0) {
    ctx.log.warn('roster.empty_targets', { directory, state: 'WI' });
    return { kind: 'failed', directory };
  }
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const target of targets) {
    const electorate = classifyWiLakeElectorate({ governanceText: target.governanceText });
    if (!electorate.emitActiveRow) {
      unread.push(`${target.name} | ${electorate.electorate}`);
      continue;
    }

    const page = await fetchBody(ctx, target.url, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: 'WI',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseWiLakeBoardHtml(html, { ...target, url: page.finalUrl }, ctx.today);
    rows.push(...parsed.rows);
    if (parsed.rows.length === 0) {
      unread.push(`${target.name} | empty`);
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
