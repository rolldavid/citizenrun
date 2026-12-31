// Single partisan-by-law enforcement rule for holder party attribution:
// - A holder/seat displays a party affiliation only when the office is partisan by law on the
//   relevant vote day (and has not since transitioned to nonpartisan), OR when an official
//   appointment record explicitly states a party / statutory same-party succession applies.
// - Ballot lines stay bound to the office and the election that began the current term; losing
//   runs, other offices, cross-county name collisions, one-sided suffixes, and non-official party
//   pages never attach a party.
// - Fusion and cross-filing preserve every ballot line; cross-filed major-party winners keep both
//   lines with no single party on the person.
// - Appointed holders with no vote for this seat yet show no ballot party (and never inherit the
//   prior holder's or governor's party).
import {
  formatAppointedNoVoteLine,
  formatRanAsLine,
  nameKey,
  parseName,
  STATED_NO_PARTY_TEXT,
} from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, FieldMetaRow, Suffix } from '@citizenrun/shared';
import {
  indexPartisanByLaw,
  jurisdictionKindToLawLevel,
  resolvePartisanByLaw,
} from '../lib/partisan-by-law.ts';
import type {
  PartisanByLawFile,
  PartisanByLawIndex,
  PartisanLawLevel,
} from '../lib/partisan-by-law.ts';
import type { DerivedFact } from '../stages/derive/output.ts';

export const MAJOR_PARTIES: ReadonlySet<string> = new Set(['democratic', 'republican']);

/** Non-party placeholders that must never produce a party key. */
const IGNORED_PARTY_PLACEHOLDER_RE =
  /^(?:n\/?a|inc|incumbent|vacant|not\s+listed|nopty|no\s+party\s+designated|np|n\/p|non[\s-]?partisan|unknown|unlisted|tx)$/iu;

/** Candidate-choice explicit non-affiliation answers (valid answers, not gaps). */
const STATED_NO_PARTY_RE =
  /^(?:none|none\s+stated|no\s+party\s+stated|no\s+party\s+selected|no\s+party)$/iu;
const WRITE_IN_RE = /^(?:write[\s-]?in|w\/i)$/iu;

export type ParsedBallotPartyKind = 'party' | 'none' | 'none_stated' | 'write_in' | 'unknown';

export type ParsedBallotParty = {
  readonly kind: ParsedBallotPartyKind;
  readonly lines: readonly string[];
  readonly unknownTokens: readonly string[];
};

const DISPLAY_NAME_BY_KEY: Readonly<Record<string, string>> = {
  democratic: 'Democratic',
  republican: 'Republican',
  libertarian: 'Libertarian',
  green: 'Green',
  independent: 'Independent',
  working_families: 'Working Families',
  conservative: 'Conservative',
  constitution: 'Constitution',
  progressive: 'Progressive',
  independence: 'Independence',
  independent_party_of_connecticut: 'Independent Party of Connecticut',
  independent_party_of_oregon: 'Independent Party of Oregon',
  democratic_farmer_labor: 'Democratic-Farmer-Labor',
  democratic_nonpartisan_league: 'Democratic-Nonpartisan League',
  american_independent: 'American Independent',
  peace_and_freedom: 'Peace and Freedom',
  forward: 'Forward',
  united_citizen: 'United Citizen',
  alaskan_independence: 'Alaskan Independence',
};

/** Returns a human-readable display name for a canonical party key. */
export function partyDisplayName(key: string): string {
  return (
    DISPLAY_NAME_BY_KEY[key] ??
    key
      .split('_')
      .map((part) => (part.length > 0 ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : ''))
      .join(' ')
  );
}

type SingleTokenResult =
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'unknown' };

function parseSinglePartyToken(token: string, state: string): SingleTokenResult {
  const cleaned = token
    .trim()
    .replace(/^\((.+)\)$/u, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || IGNORED_PARTY_PLACEHOLDER_RE.test(cleaned)) {
    return { kind: 'none' };
  }
  const st = state.toUpperCase();
  const lower = cleaned.toLowerCase();
  const key = (k: string): SingleTokenResult => ({ kind: 'key', key: k });

  // State-specific party codes where the same abbreviation names different parties.
  if (lower === 'con' || lower === 'cons') {
    return key(st === 'NY' ? 'conservative' : 'constitution');
  }
  if (lower === 'independent party') {
    if (st === 'CT') return key('independent_party_of_connecticut');
    if (st === 'OR') return key('independent_party_of_oregon');
    if (st === 'NY') return key('independence');
    return key('independent');
  }
  if (lower === 'ind' || lower === 'ind.') {
    if (st === 'CT') return key('independent_party_of_connecticut');
    if (st === 'OR') return key('independent_party_of_oregon');
    if (st === 'NY') return key('independence');
    return key('independent');
  }

  if (/^(?:d|dem\.?|democrat|democratic|democratic\s+party)$/iu.test(cleaned)) {
    return key('democratic');
  }
  if (/^(?:r|rep\.?|gop|republican|republican\s+party)$/iu.test(cleaned)) {
    return key('republican');
  }
  if (/^(?:l|lp|lib\.?|libertarian|libertarian\s+party)$/iu.test(cleaned)) {
    return key('libertarian');
  }
  if (/^(?:g|grn|green|green\s+party)$/iu.test(cleaned)) {
    return key('green');
  }
  if (/^(?:wf|wfp|working\s+families(?:\s+party)?)$/iu.test(cleaned)) {
    return key('working_families');
  }
  if (/^(?:c|crv|conservative(?:\s+party)?)$/iu.test(cleaned)) {
    return key('conservative');
  }
  if (/^(?:constitution(?:\s+party)?)$/iu.test(cleaned)) {
    return key('constitution');
  }
  if (/^(?:p|pro|prog|progressive(?:\s+party)?)$/iu.test(cleaned)) {
    return key('progressive');
  }
  if (
    /^(?:i|independent|unaffiliated|uaf|unenrolled|npa|no\s+party\s+preference)$/iu.test(cleaned)
  ) {
    return key('independent');
  }
  if (/^(?:ai|aip|american\s+independent(?:\s+party)?)$/iu.test(cleaned)) {
    return key('american_independent');
  }
  if (/^(?:pf|pfp|peace\s+(?:and|&)\s+freedom(?:\s+party)?)$/iu.test(cleaned)) {
    return key('peace_and_freedom');
  }
  if (/^(?:dfl|democratic[- ]farmer[- ]labor)$/iu.test(cleaned)) {
    return key('democratic_farmer_labor');
  }
  if (/^(?:npl|dnl|dem[- ]npl|democratic[- ]nonpartisan\s+league)$/iu.test(cleaned)) {
    return key('democratic_nonpartisan_league');
  }
  if (/^(?:fwd|forward(?:\s+party)?)$/iu.test(cleaned)) {
    return key('forward');
  }
  if (/^(?:ucp|uc|united\s+citizen(?:\s+party)?)$/iu.test(cleaned)) {
    return key('united_citizen');
  }
  if (/^(?:alp|aki|alaskan\s+independence(?:\s+party)?)$/iu.test(cleaned)) {
    return key('alaskan_independence');
  }

  // Never invent a party from ambiguous abbreviations (such as COM or LAB) or unknown words.
  return { kind: 'unknown' };
}

/**
 * State-aware parser for printed ballot party strings. Splits fusion/cross-filed lines (such as
 * `Progressive/Democratic`, `P/D`, `DEM/REP`), ignores non-party placeholders (`NA`, `INC`,
 * `Vacant`, `Not Listed`), distinguishes explicit `"none stated"` / `"write-in"` candidate choices,
 * and flags unknown party words without inventing party keys.
 */
export function parseBallotPartyLines(
  raw: string | null | undefined,
  state: string,
): ParsedBallotParty {
  if (raw === null || raw === undefined) {
    return { kind: 'none', lines: [], unknownTokens: [] };
  }
  const trimmed = raw.trim().replace(/\s+/gu, ' ');
  if (trimmed === '' || IGNORED_PARTY_PLACEHOLDER_RE.test(trimmed)) {
    return { kind: 'none', lines: [], unknownTokens: [] };
  }
  if (STATED_NO_PARTY_RE.test(trimmed)) {
    return { kind: 'none_stated', lines: [], unknownTokens: [] };
  }
  if (WRITE_IN_RE.test(trimmed)) {
    return { kind: 'write_in', lines: [], unknownTokens: [] };
  }
  if (trimmed.toLowerCase() === 'dar' && state.toUpperCase() === 'PA') {
    return { kind: 'party', lines: ['democratic', 'republican'], unknownTokens: [] };
  }

  // Split fusion / cross-filing separators (`/`, `,`, `&`, `+`) into individual ballot lines.
  const parts = trimmed
    .split(/\s*(?:\/|&|\+|,|\band\b)\s*/iu)
    .map((p) => p.trim())
    .filter((p) => p !== '');

  const lines: string[] = [];
  const unknownTokens: string[] = [];
  for (const part of parts) {
    const parsed = parseSinglePartyToken(part, state);
    if (parsed.kind === 'none') continue;
    if (parsed.kind === 'unknown') {
      unknownTokens.push(part);
      continue;
    }
    if (!lines.includes(parsed.key)) {
      lines.push(parsed.key);
    }
  }

  if (unknownTokens.length > 0 && lines.length === 0) {
    return { kind: 'unknown', lines: [], unknownTokens };
  }
  if (lines.length === 0) {
    return { kind: 'none', lines: [], unknownTokens };
  }
  return { kind: 'party', lines, unknownTokens };
}

/**
 * Checks whether the share of rows with unknown party words exceeds the reader safety threshold
 * (default 2%). Readers halt when exceeded rather than silently inventing parties.
 */
export function checkUnknownPartyRate(
  unknownCount: number,
  totalCount: number,
  maxRate = 0.02,
): { readonly exceeded: boolean; readonly rate: number } {
  if (totalCount <= 0) return { exceeded: false, rate: 0 };
  const rate = unknownCount / totalCount;
  return { exceeded: rate > maxRate, rate };
}

/**
 * True only when an office's `partisan` flag is explicitly `true`. An empty (`null`) or
 * nonpartisan (`false`) mark never allows a ballot-line party fill.
 */
export function officeAllowsBallotParty(officePartisan: boolean | null | undefined): boolean {
  return officePartisan === true;
}

/** True when a `FieldMetaRow` proof records an explicit official appointment or same-party succession. */
export function isOfficialAppointmentPartyProof(proof: FieldMetaRow | undefined | null): boolean {
  if (proof === undefined || proof === null) return false;
  if (proof.derived !== undefined) return false;
  const quote = proof.quote ?? '';
  const citation = proof.rule_citation ?? '';
  if (
    proof.source_url !== null &&
    (/\b(?:appointed|appointment|same\s+political\s+party|statutory\s+same-party|vacancy\s+appointment)\b/iu.test(
      quote,
    ) ||
      /\bsame[- ]party\b/iu.test(citation))
  ) {
    return true;
  }
  return false;
}

export type PartyEvidenceStatementKind =
  | 'ballot_line'
  | 'enrollment'
  | 'campaign_registration'
  | 'official_directory'
  | 'official_appointment'
  | 'party_page';

export type BallotEvidenceRow = {
  readonly officeKey: string;
  readonly electionDate: string;
  readonly electionKind: 'general' | 'general_runoff' | 'special' | 'special_runoff' | 'primary';
  readonly certified: boolean;
  readonly winner: boolean;
  /** True only when a primary line is the sole nominee whose general election is certified won. */
  readonly unopposedPrimaryWonGeneral?: boolean;
  readonly candidateName: string;
  readonly candidateSuffix?: Suffix | null;
  readonly partyRaw: string | null;
  readonly statementKind: PartyEvidenceStatementKind;
  readonly sourceUrl: string;
};

export type HolderPartyContext = {
  readonly personKey: string;
  readonly fullName: string;
  readonly suffix?: Suffix | null;
  /** First day of the holder's current term (`YYYY-MM-DD`), when known. */
  readonly termStart: string | null;
  /** Date the holder was appointed without an election for this seat (`YYYY-MM-DD`), if appointed. */
  readonly appointedOn?: string | null;
  /** Explicit party key stated in an official appointment paper or statutory same-party succession. */
  readonly officialAppointmentParty?: string | null;
  /** Verbatim wording from the official appointment paper naming the party. */
  readonly officialAppointmentQuote?: string | null;
  /** True when statute mandates same-party appointment for a vacancy in this office. */
  readonly statutorySamePartySuccession?: boolean;
};

export type OfficePartyContext = {
  readonly officeKey: string;
  readonly state: string;
  readonly officeType: string;
  readonly level?: PartisanLawLevel | null;
  readonly jurisdictionName?: string | null;
  readonly templateKey?: string | null;
  readonly templatePartisan: boolean | null;
};

export type HolderPartyResolutionStatus =
  | 'party'
  | 'fusion'
  | 'cross_filed'
  | 'stated_no_party'
  | 'appointed_no_vote'
  | 'official_appointment'
  | 'nonpartisan'
  | 'unmarked'
  | 'conflict'
  | 'no_match';

export type HolderPartyResolution = {
  readonly status: HolderPartyResolutionStatus;
  /** Single person-level party key, or null for nonpartisan/unmarked/cross-filed/conflict/appointed. */
  readonly partyKey: string | null;
  /** All ballot party lines preserved in file order (populated for single, fusion, and cross-filed). */
  readonly lines: readonly string[];
  /** Human-readable display wording (e.g., `"ran as Republican, 2024"`, `"Appointed on ..."`, `"stated no party"`). */
  readonly displayLine: string | null;
  /** True when missing a party is NOT a data gap (nonpartisan office, pre-transition, or stated no party). */
  readonly isGap: boolean;
  readonly voteDate: string | null;
  readonly conflict: boolean;
  readonly disagreeingParties: readonly string[];
};

const ELIGIBLE_RESULT_KINDS: ReadonlySet<BallotEvidenceRow['electionKind']> = new Set([
  'general',
  'general_runoff',
  'special',
  'special_runoff',
]);

function strictSuffixMatch(a: Suffix | null, b: Suffix | null): boolean {
  // Refuse one-sided suffixes (e.g., father vs. son where "Jr." appears on one side only).
  return a === b;
}

function samePersonStrict(
  holderName: string,
  holderSuffix: Suffix | null | undefined,
  candidateName: string,
  candidateSuffix: Suffix | null | undefined,
): boolean {
  const hParts = parseName(holderName, 'auto');
  const cParts = parseName(candidateName, 'auto');
  const hKey = nameKey(hParts.first, hParts.last);
  const cKey = nameKey(cParts.first, cParts.last);
  if (hKey === null || cKey === null || hKey !== cKey) return false;
  const hSuf = holderSuffix ?? hParts.suffix ?? null;
  const cSuf = candidateSuffix ?? cParts.suffix ?? null;
  return strictSuffixMatch(hSuf, cSuf);
}

function voteBeganCurrentTerm(
  voteDate: string,
  termStart: string | null,
  asOfDate: string,
  regularElectionDates: readonly string[],
): boolean {
  if (voteDate > asOfDate) return false;
  if (termStart === null) return true;
  if (voteDate > termStart) return false;
  // No other regular election for this seat may occur strictly between voteDate and termStart.
  for (const regDate of regularElectionDates) {
    if (regDate > voteDate && regDate <= termStart) {
      return false;
    }
  }
  return true;
}

/**
 * Unified partisan-by-law resolution rule for one holder in one office on `asOfDate`.
 * Enforces office-key join, term-start vote-day alignment, winner-only ballot lines, strict suffix
 * matching, partisan-by-law gating (including dated statutory transitions), fusion/cross-filing
 * preservation, appointment isolation, source-conflict withholding, and candidate-choice answers.
 */
export function resolveHolderParty(input: {
  readonly office: OfficePartyContext;
  readonly holder: HolderPartyContext;
  readonly evidence: readonly BallotEvidenceRow[];
  readonly regularElectionDates?: readonly string[];
  readonly asOfDate: string;
  readonly partisanByLaw: PartisanByLawFile | PartisanByLawIndex;
}): HolderPartyResolution {
  const { office, holder, asOfDate } = input;
  const index =
    'byState' in input.partisanByLaw
      ? input.partisanByLaw
      : indexPartisanByLaw(input.partisanByLaw);
  const regularDates = input.regularElectionDates ?? [];

  const lawOnToday = resolvePartisanByLaw(index, {
    state: office.state,
    officeType: office.officeType,
    level: office.level ?? null,
    jurisdictionName: office.jurisdictionName ?? null,
    officeKey: office.officeKey,
    templateKey: office.templateKey ?? null,
    asOfDate,
    templatePartisan: office.templatePartisan,
  });

  // Rule 8: Appointed holder gets no ballot line (never prior holder's or governor's party).
  if (holder.appointedOn !== undefined && holder.appointedOn !== null) {
    if (lawOnToday.partisan === false) {
      return {
        status: 'nonpartisan',
        partyKey: null,
        lines: [],
        displayLine: null,
        isGap: false,
        voteDate: null,
        conflict: false,
        disagreeingParties: [],
      };
    }
    if (
      holder.officialAppointmentParty !== undefined &&
      holder.officialAppointmentParty !== null &&
      ((holder.officialAppointmentQuote !== undefined &&
        holder.officialAppointmentQuote !== null) ||
        holder.statutorySamePartySuccession === true)
    ) {
      return {
        status: 'official_appointment',
        partyKey: holder.officialAppointmentParty,
        lines: [holder.officialAppointmentParty],
        displayLine:
          holder.officialAppointmentQuote ??
          `${partyDisplayName(holder.officialAppointmentParty)} (appointed ${holder.appointedOn})`,
        isGap: false,
        voteDate: null,
        conflict: false,
        disagreeingParties: [],
      };
    }
    return {
      status: 'appointed_no_vote',
      partyKey: null,
      lines: [],
      displayLine: formatAppointedNoVoteLine(holder.appointedOn),
      isGap: false,
      voteDate: null,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // If the office is nonpartisan on `asOfDate` (including after a dated statutory transition such
  // as GA probate judges on/after 2028-01-01), display no party beside the office.
  if (lawOnToday.partisan === false) {
    return {
      status: 'nonpartisan',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: false,
      voteDate: null,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // If the office has no partisan-by-law confirmation on `asOfDate` (empty or local_choice),
  // withhold ballot party lines rather than leaking a party onto an unverified office.
  if (lawOnToday.partisan !== true) {
    return {
      status: 'unmarked',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: false,
      voteDate: null,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // Rules 1, 2, 3, 5, 7, 9: Filter to official winning lines for THIS exact office, person, and term.
  const matchingRows = input.evidence.filter((row) => {
    if (row.statementKind === 'party_page') return false;
    if (row.officeKey !== office.officeKey) return false;
    if (!row.certified || !row.winner) return false;
    if (row.electionKind === 'primary') {
      if (row.unopposedPrimaryWonGeneral !== true) return false;
    } else if (!ELIGIBLE_RESULT_KINDS.has(row.electionKind)) {
      return false;
    }
    if (!voteBeganCurrentTerm(row.electionDate, holder.termStart, asOfDate, regularDates)) {
      return false;
    }
    return samePersonStrict(holder.fullName, holder.suffix, row.candidateName, row.candidateSuffix);
  });

  if (matchingRows.length === 0) {
    // Check if the holder's term began before a candidate-choice law took effect (e.g. IN school
    // board member elected in 2024 before November 2026 -> nonpartisan, no gap).
    if (
      lawOnToday.effectiveFrom !== null &&
      lawOnToday.priorMark === 'no' &&
      holder.termStart !== null &&
      holder.termStart < lawOnToday.effectiveFrom
    ) {
      return {
        status: 'nonpartisan',
        partyKey: null,
        lines: [],
        displayLine: null,
        isGap: false,
        voteDate: null,
        conflict: false,
        disagreeingParties: [],
      };
    }
    return {
      status: 'no_match',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: true,
      voteDate: null,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // Take the newest eligible election date that began this term.
  const sortedDates = [...new Set(matchingRows.map((r) => r.electionDate))].sort().reverse();
  const [voteDate] = sortedDates;
  if (voteDate === undefined) {
    return {
      status: 'no_match',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: true,
      voteDate: null,
      conflict: false,
      disagreeingParties: [],
    };
  }
  const rowsOnVoteDay = matchingRows.filter((r) => r.electionDate === voteDate);

  // Rule 4: Verify the office was partisan by law ON THE VOTE DAY itself!
  const lawOnVoteDay = resolvePartisanByLaw(index, {
    state: office.state,
    officeType: office.officeType,
    level: office.level ?? null,
    jurisdictionName: office.jurisdictionName ?? null,
    officeKey: office.officeKey,
    templateKey: office.templateKey ?? null,
    asOfDate: voteDate,
    templatePartisan: office.templatePartisan,
  });

  if (lawOnVoteDay.partisan === false) {
    return {
      status: 'nonpartisan',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: false,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }
  if (lawOnVoteDay.partisan !== true) {
    return {
      status: 'unmarked',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: false,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }

  const parsedRows = rowsOnVoteDay.map((row) => ({
    row,
    parsed: parseBallotPartyLines(row.partyRaw, office.state),
  }));

  // Rule 12: Candidate-choice offices ("none stated" / "write-in" is a complete answer, not a gap).
  if (
    lawOnVoteDay.isChoice &&
    parsedRows.every((p) => p.parsed.kind === 'none_stated' || p.parsed.kind === 'write_in')
  ) {
    return {
      status: 'stated_no_party',
      partyKey: null,
      lines: [],
      displayLine: STATED_NO_PARTY_TEXT,
      isGap: false,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // Rule 10: Detect disagreements between distinct sources (not same-source fusion rows).
  const bySource = new Map<string, string[]>();
  for (const { row, parsed } of parsedRows) {
    if (parsed.kind !== 'party') continue;
    const list = bySource.get(row.sourceUrl) ?? [];
    for (const line of parsed.lines) {
      if (!list.includes(line)) list.push(line);
    }
    bySource.set(row.sourceUrl, list);
  }
  if (bySource.size >= 2) {
    const sourceSignatures = new Set(
      [...bySource.values()].map((lines) => [...lines].sort().join('|')),
    );
    if (sourceSignatures.size > 1) {
      const disagreeingParties = [...new Set([...bySource.values()].flat())].sort();
      return {
        status: 'conflict',
        partyKey: null,
        lines: [],
        displayLine: null,
        isGap: false,
        voteDate,
        conflict: true,
        disagreeingParties,
      };
    }
  }

  const allLines: string[] = [];
  for (const { parsed } of parsedRows) {
    if (parsed.kind !== 'party') continue;
    for (const line of parsed.lines) {
      if (!allLines.includes(line)) allLines.push(line);
    }
  }

  const [firstLine] = allLines;
  if (firstLine === undefined) {
    return {
      status: 'no_match',
      partyKey: null,
      lines: [],
      displayLine: null,
      isGap: !lawOnVoteDay.isChoice,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }

  const year = Number(voteDate.slice(0, 4));
  const displayNames = allLines.map(partyDisplayName);

  // Rule 6: Both major parties (cross-filing in NY/PA) -> show both lines and no single person party.
  const majorLines = allLines.filter((line) => MAJOR_PARTIES.has(line));
  if (majorLines.length >= 2) {
    return {
      status: 'cross_filed',
      partyKey: null,
      lines: allLines,
      displayLine: formatRanAsLine(displayNames, year),
      isGap: false,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }

  // Rule 6: Multiple lines (one major party + minor parties, or two minor parties) -> preserve all lines.
  if (allLines.length >= 2) {
    return {
      status: 'fusion',
      partyKey: majorLines[0] ?? firstLine,
      lines: allLines,
      displayLine: formatRanAsLine(displayNames, year),
      isGap: false,
      voteDate,
      conflict: false,
      disagreeingParties: [],
    };
  }

  return {
    status: 'party',
    partyKey: firstLine,
    lines: allLines,
    displayLine: formatRanAsLine(displayNames, year),
    isGap: false,
    voteDate,
    conflict: false,
    disagreeingParties: [],
  };
}

export type PartyDisagreementRecord = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly parties: readonly string[];
  readonly sources: readonly string[];
};

export type ClearedHolderPartyEntry = {
  readonly personKey: string;
  readonly officeKeys: readonly string[];
  readonly previousParty: string;
  readonly reason: 'nonpartisan' | 'transitioned' | 'unmarked' | 'disagreement';
};

export type PartyEnforcementSummary = {
  readonly cleared_nonpartisan: number;
  readonly cleared_unmarked: number;
  readonly cleared_transitioned_nonpartisan: number;
  readonly cleared_disagreement: number;
  readonly preserved_partisan: number;
  readonly preserved_official_appointment: number;
  readonly total_cleared: number;
};

/**
 * Stage 10 enforcement pass: strips any derived party fact or derived person party whose office is
 * not partisan by law on `today` (unless supported by an explicit official appointment proof), or
 * where two official sources disagree (show neither), and emits both summary counts and the list
 * of holders who lost a previously shown party for the derive run log.
 */
export function enforcePartisanByLawOnDerivedHolders(input: {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly jurisdictions: ReadonlyMap<string, { readonly name: string; readonly kind: string }>;
  readonly templateKeysBySlug?: ReadonlyMap<string, string>;
  readonly holders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
  readonly partyFacts: readonly DerivedFact[];
  readonly partyFusionLines: ReadonlyMap<string, readonly string[]>;
  readonly partisanByLaw: PartisanByLawFile | PartisanByLawIndex;
  readonly partyDisagreements?: readonly PartyDisagreementRecord[];
}): {
  readonly people: readonly BPerson[];
  readonly partyFacts: readonly DerivedFact[];
  readonly partyFusionLines: ReadonlyMap<string, readonly string[]>;
  readonly clearedHolders: readonly ClearedHolderPartyEntry[];
  readonly summary: PartyEnforcementSummary;
} {
  const index =
    'byState' in input.partisanByLaw
      ? input.partisanByLaw
      : indexPartisanByLaw(input.partisanByLaw);
  const officeBySlug = new Map(input.offices.map((o) => [o.slug, o]));
  const disagreeingPersons = new Set((input.partyDisagreements ?? []).map((d) => d.personKey));

  // Map each personKey to the offices they currently hold in this state.
  const officesByPerson = new Map<string, BOffice[]>();
  for (const holder of input.holders) {
    if (holder.until !== null && holder.until < input.today) continue;
    const office = officeBySlug.get(holder.office_key);
    if (office === undefined) continue;
    const list = officesByPerson.get(holder.person_key) ?? [];
    list.push(office);
    officesByPerson.set(holder.person_key, list);
  }

  let clearedNonpartisan = 0;
  let clearedUnmarked = 0;
  let clearedTransitioned = 0;
  let clearedDisagreement = 0;
  let preservedPartisan = 0;
  let preservedAppointment = 0;
  const clearedHolders: ClearedHolderPartyEntry[] = [];

  const evaluatePersonOffices = (
    personKey: string,
    proof: FieldMetaRow | undefined,
  ): {
    readonly allow: boolean;
    readonly reason:
      'partisan' | 'appointment' | 'nonpartisan' | 'transitioned' | 'unmarked' | 'disagreement';
  } => {
    if (disagreeingPersons.has(personKey)) {
      return { allow: false, reason: 'disagreement' };
    }
    const heldOffices = officesByPerson.get(personKey) ?? [];
    if (heldOffices.length === 0) {
      return isOfficialAppointmentPartyProof(proof)
        ? { allow: true, reason: 'appointment' }
        : { allow: false, reason: 'unmarked' };
    }

    let sawNonpartisan = false;
    let sawTransitioned = false;
    for (const office of heldOffices) {
      const unit = input.jurisdictions.get(office.jurisdiction_key);
      const res = resolvePartisanByLaw(index, {
        state: input.state,
        officeType: office.office_type_id,
        level: jurisdictionKindToLawLevel(unit?.kind),
        jurisdictionName: unit?.name ?? null,
        officeKey: office.slug,
        templateKey: input.templateKeysBySlug?.get(office.slug) ?? null,
        asOfDate: input.today,
        templatePartisan: office.partisan,
      });
      if (res.partisan === true) {
        return { allow: true, reason: 'partisan' };
      }
      if (res.partisan === false) {
        sawNonpartisan = true;
        if (
          res.effectiveFrom !== null &&
          res.priorMark === 'yes' &&
          input.today >= res.effectiveFrom
        ) {
          sawTransitioned = true;
        }
      }
    }

    // Explicit official appointment proof may preserve a party only when the office is not nonpartisan.
    if (!sawNonpartisan && isOfficialAppointmentPartyProof(proof)) {
      return { allow: true, reason: 'appointment' };
    }
    if (sawTransitioned) return { allow: false, reason: 'transitioned' };
    if (sawNonpartisan) return { allow: false, reason: 'nonpartisan' };
    return { allow: false, reason: 'unmarked' };
  };

  const clearedPersons = new Set<string>();
  const recordCleared = (
    personKey: string,
    previousParty: string,
    reason: 'nonpartisan' | 'transitioned' | 'unmarked' | 'disagreement',
  ): void => {
    if (clearedPersons.has(personKey)) return;
    clearedPersons.add(personKey);
    if (reason === 'disagreement') clearedDisagreement += 1;
    else if (reason === 'transitioned') clearedTransitioned += 1;
    else if (reason === 'nonpartisan') clearedNonpartisan += 1;
    else clearedUnmarked += 1;
    const officeKeys = (officesByPerson.get(personKey) ?? []).map((o) => o.slug).sort();
    clearedHolders.push({ personKey, officeKeys, previousParty, reason });
  };

  const keptFacts: DerivedFact[] = [];
  for (const fact of input.partyFacts) {
    if (fact.table !== 'people' || fact.field !== 'party') {
      keptFacts.push(fact);
      continue;
    }
    const decision = evaluatePersonOffices(fact.key, fact.meta);
    if (decision.allow) {
      if (decision.reason === 'appointment') preservedAppointment += 1;
      else preservedPartisan += 1;
      keptFacts.push(fact);
    } else if (
      decision.reason === 'disagreement' ||
      decision.reason === 'transitioned' ||
      decision.reason === 'nonpartisan' ||
      decision.reason === 'unmarked'
    ) {
      recordCleared(fact.key, String(fact.value), decision.reason);
    }
  }

  const nextPeople: BPerson[] = [];
  for (const person of input.people) {
    if (person.party === null) {
      nextPeople.push(person);
      continue;
    }
    const decision = evaluatePersonOffices(person.source_key, person.field_meta?.['party']);
    if (decision.allow) {
      if (
        !keptFacts.some(
          (f) => f.table === 'people' && f.field === 'party' && f.key === person.source_key,
        )
      ) {
        if (decision.reason === 'appointment') preservedAppointment += 1;
        else preservedPartisan += 1;
      }
      nextPeople.push(person);
    } else {
      if (
        decision.reason === 'disagreement' ||
        decision.reason === 'transitioned' ||
        decision.reason === 'nonpartisan' ||
        decision.reason === 'unmarked'
      ) {
        recordCleared(person.source_key, person.party, decision.reason);
      }
      const nextMeta = { ...(person.field_meta ?? {}) };
      delete nextMeta['party'];
      nextPeople.push({
        ...person,
        party: null,
        ...(person.field_meta !== undefined ? { field_meta: nextMeta } : {}),
      });
    }
  }

  const nextFusion = new Map<string, readonly string[]>();
  for (const [personKey, lines] of input.partyFusionLines) {
    if (!clearedPersons.has(personKey)) {
      nextFusion.set(personKey, lines);
    }
  }

  return {
    people: nextPeople,
    partyFacts: keptFacts,
    partyFusionLines: nextFusion,
    clearedHolders,
    summary: {
      cleared_nonpartisan: clearedNonpartisan,
      cleared_unmarked: clearedUnmarked,
      cleared_transitioned_nonpartisan: clearedTransitioned,
      cleared_disagreement: clearedDisagreement,
      preserved_partisan: preservedPartisan,
      preserved_official_appointment: preservedAppointment,
      total_cleared:
        clearedNonpartisan + clearedUnmarked + clearedTransitioned + clearedDisagreement,
    },
  };
}
