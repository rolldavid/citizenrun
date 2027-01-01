// The code reading of one governing-body page (T:1031, code first): its member list by the page
// family parsers and its sentences by the meeting, pay, hours and benefit readers, every value
// grounded against the page's main text, the exact text the AI would be sent (PIPE-grounding). A
// page whose registered purpose code read goes to no model; any other page is extracted by stage 6.
import { load } from 'cheerio';
import { extractHtmlText } from '../../text-html.ts';
import { groundFinding, isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import type { CanonicalValue } from '../../../extract/canonical.ts';
import type { GoverningBodyRole } from '../../../crawl/registry-schema.ts';
import { holderName } from '../../../sources/state-local-rosters/types.ts';
import { parseSchoolBoardLines } from '../../../sources/state-local-rosters/school-board-lines.ts';
import { looksPersonal } from '@citizenrun/shared';
import { cmsFamilyToken, detectCmsFamily } from './cms.ts';
import type { CmsFamily } from './cms.ts';
import { readSchoolBoardBlock, verifySchoolBoardSizeFromPage } from './district-cms.ts';
import type {
  SchoolBoardBlockRead,
  SchoolBoardBlockStatus,
  VerifiedPageBoardSize,
} from './district-cms.ts';
import { schoolList } from './school.ts';
import { AT_LARGE_LABEL, memberName, readMembers, roleOfTitle, seatLabelOf } from './members.ts';
import type { BodyMember, MemberFamily } from './members.ts';
import { refusesPartialOverVerifiedSize } from './district-cms.ts';
import { readSentences } from './sentences.ts';
import type { FindingTarget, SentenceField } from './sentences.ts';
import { buildBoardPage, readBoardByWinnerKey } from './winner-key.ts';
import type { BoardGovernmentKind } from './winner-key.ts';
import { readAndSecondCheckBoard } from './winner-key-scorer.ts';
import {
  evaluateBoardFreshness,
  extractPlainLineBoardBlock,
  isDiligentCommunityMembersUrl,
  parseDiligentCommunityMembers,
} from './held-block.ts';
import type { HeldBlockMember } from './held-block.ts';

export {
  extractWebsiteBuilderRoster,
  extractWebsiteBuilderScriptUrls,
  parseWebsiteBuilderJsonPayload,
  stripWebsiteBuilderAddressSuffix,
} from './websitebuilder.ts';
export type {
  WebsiteBuilderFoundMember,
  WebsiteBuilderQuarantineReason,
  WebsiteBuilderRole,
  WebsiteBuilderRosterMember,
  WebsiteBuilderRosterResult,
} from './websitebuilder.ts';
export { refusesPartialOverVerifiedSize } from './district-cms.ts';
export type { CmsFamily } from './cms.ts';
export { CMS_FAMILIES, cmsFamilyFromToken, cmsFamilyToken, detectCmsFamily } from './cms.ts';
export {
  MAX_NINJA_TABLES_PER_PAGE,
  MAX_NINJA_TABLE_ROWS,
  extractNinjaTableTargets,
  fetchAndHydrateNinjaTables,
  hasEmptyNinjaTable,
  hydrateNinjaTablesHtml,
} from './ninja-tables.ts';
export type { NinjaTableHydrationResult, NinjaTableTarget } from './ninja-tables.ts';
export {
  MUNICIPAL_GOVERNANCE_SLUG_VARIANTS,
  buildMinutesFallbackProbeUrls,
  extractMeetingDate,
  extractMeetingLinksFromMinutesIndex,
  extractMinutesRollCallOfficials,
  isBlankRosterPage,
  parseTribeEventsResponse,
  parseWpMediaPdfResponse,
  probeBlankRosterMinutesFallback,
  subtractMonthsIso,
} from './blank-roster-minutes-fallback.ts';
export type {
  BlankRosterMinutesResult,
  MinutesFallbackProbePlan,
  MinutesMeetingCandidate,
  MinutesOfficial,
  MinutesRollCallResult,
} from './blank-roster-minutes-fallback.ts';
export type { BodyMember, MemberFamily, MemberRole } from './members.ts';
export {
  AT_LARGE_LABEL,
  MEMBER_FAMILIES,
  memberName,
  roleOfTitle,
  seatKey,
  seatLabelOf,
} from './members.ts';
export type { FindingTarget, SentenceField } from './sentences.ts';
export {
  extractServiceSince,
  normalizeTermLabelText,
  termDatePrecision,
  termFromText,
  writtenDate,
} from './terms.ts';
export type { TermDatePrecision, WrittenTerm } from './terms.ts';
export {
  compareNuxtWithRenderedRoster,
  computeNuxtRosterDigest,
  parseKyEmeetingBoardRecords,
  parseNuxtSchoolBoardRoster,
  reconcileKyBoardEvidence,
} from './district-cms.ts';
export type {
  KyEmeetingParseResult,
  KyMemberVoteRecord,
  KyMotionLeadRecord,
  KyPassedActionRecord,
  KyProvisionalOathRecord,
  KyRollCallMember,
  KyVoteStatus,
  NuxtBoardRosterMember,
  NuxtBoardRosterResult,
  NuxtRenderedComparison,
  ReconciledKyBoardMember,
  ReconciledKyBoardResult,
} from './district-cms.ts';
export {
  checkCompleteMemberCardCoverage,
  computeSchoolBoardChangeHash,
  matchDistrictCandidateReferences,
  parseBoundedSchoolMemberCards,
} from './school-card-guard.ts';
export type {
  BoundedSchoolCardsResult,
  CompleteCoverageCheckInput,
  CompleteCoverageVerdict,
  DistrictCandidateRefInput,
  HeldSchoolCard,
  MatchedDistrictCandidateRef,
  ParsedSchoolMemberCard,
  SchoolCardInput,
} from './school-card-guard.ts';
export {
  QUARANTINED_SCHOOL_PORTALS,
  SCHOOL_SUCCESSION_RULES,
  joinLaSalleFilingToRoster,
  reconcileDistrictBoardCount,
  resolveSchoolSuccession,
  triageSchoolObservations,
  validateSchoolPortalJoin,
} from './school-succession.ts';
export type {
  DistrictBoardCountInput,
  DistrictBoardCountVerdict,
  LaSalleFilingJoinInput,
  LaSalleFilingJoinResult,
  LaSalleRosterEntry,
  QuarantinedPortalRule,
  SchoolObservationClass,
  SchoolObservationTriageItem,
  SchoolObservationTriageSummary,
  SchoolPortalJoinInput,
  SchoolPortalJoinVerdict,
  SchoolSuccessionResolution,
  SchoolSuccessionRule,
} from './school-succession.ts';
export {
  boardSelectionBasis,
  extractBoardSizeHits,
  extractCourtSizeHits,
  extractNumberedSeats,
  isForeignSchoolCommitteeHeading,
  readBoardSizeFromPages,
  sliceTextForSchoolDistrict,
} from './board-size.ts';
export type {
  BoardSelectionBasis,
  BoardSizeHeadMode,
  BoardSizeHit,
  BoardSizePageInput,
  BoardSizeResult,
  BoardSizeUnitKind,
  NumberedSeatMatch,
} from './board-size.ts';
export {
  ServerPacingGuard,
  evaluateBoardFreshness,
  extractPlainLineBoardBlock,
  hasHeldAddressCountyProof,
  inferBoardSizeFromProvedBlock,
  isDiligentCommunityMembersUrl,
  isRefusalRedirectUrl,
  parseDiligentCommunityMembers,
} from './held-block.ts';
export type {
  BoardFreshnessInput,
  BoardFreshnessVerdict,
  HeldAddressCandidate,
  HeldBlockExtractOptions,
  HeldBlockExtractResult,
  HeldBlockLayout,
  HeldBlockMember,
} from './held-block.ts';
export {
  checkElectedNotAppointed,
  checkMemberNotStaff,
  checkRightBoard,
  checkRightGovernment,
  checkStaffBase,
  evaluateSingleOfficerPages,
  extractBodyLines,
  extractHtmlTitle,
  extractPageHeadings,
  extractPageSignals,
  extractRosterRows,
  extractStructuredLines,
  hasStreetOrHomeAddress,
  isLawOfficer,
  isRosterCandidate,
  isTemplateFillerPage,
  matchLawOfficer,
  readGroupedSchoolCommittee,
  readMultiJudgeCourt,
  routeAndCheckPages,
  routeContentPages,
  scoreRosterCandidate,
  stripAddressLines,
} from './page-router.ts';
export type {
  CheckedRosterRow,
  CourtJudgeRow,
  DownloadedPage,
  GroupedSchoolCommitteeMember,
  GroupedSchoolCommitteeResult,
  MultiJudgeCourtResult,
  PageSignals,
  ParsedRosterRow,
  ReviewHoldStatus,
  RouteAndCheckResult,
  RouterLaw,
  RouterLawOffice,
  RouterSizeQuestion,
  RouterUnit,
  RouterUnitKind,
  SingleOfficerDecision,
  SingleOfficerGateOptions,
  SingleOfficerGateResult,
} from './page-router.ts';
export { fingerprintDirectory, rankDirectoryCandidates } from './directory-fingerprint.ts';
export type {
  DirectoryFingerprintInput,
  DirectoryFingerprintResult,
  DirectoryPlatform,
  DomainConfidenceTier,
  RejectionReason,
  UniversalParser,
} from './directory-fingerprint.ts';
export { buildBoardPage, readBoardByWinnerKey };
export type {
  BoardGovernmentKind,
  BoardPageCandidate,
  BuildBoardPageInput,
  ParsedBoardPage,
  WinnerKeyReadResult,
  WinnerKeyReadStats,
  WinnerKeyReadStatus,
  WinnerKeyRow,
} from './winner-key.ts';
export {
  createBoardPageScorer,
  evaluateBoardPageScorer,
  extractCandidateFeatures,
  fitBoardPageScorer,
  readAndSecondCheckBoard,
  scoreBoardPageForSecondCheck,
  secondCheckWinnerKeyRows,
} from './winner-key-scorer.ts';
export type {
  BoardPageScorer,
  FeatureVector,
  LabeledBoardPage,
  ScorerEvaluationMetrics,
  SecondCheckReadResult,
  SecondCheckScores,
  VerifiedWinnerKeyRow,
} from './winner-key-scorer.ts';
export {
  bioTermEnds as joinedGateBioTermEnds,
  blocks as joinedGateBlocks,
  endsBefore as joinedGateEndsBefore,
  entries as joinedGateEntries,
  gate as joinedGate,
  gatePage as joinedGatePage,
  lines as joinedGateLines,
  numbers as joinedGateNumbers,
  person as joinedGatePerson,
  proof as joinedGateProof,
  rightUnit as joinedGateRightUnit,
  token as joinedGateToken,
} from './joined-gate.ts';
export type {
  Block as JoinedGateBlock,
  Board as JoinedGateBoard,
  Line as JoinedGateLine,
  Names as JoinedGateNames,
  Page as JoinedGatePage,
  Row as JoinedGateRow,
  Second as JoinedGateSecond,
  SizeQuestion as JoinedGateSizeQuestion,
  Tok as JoinedGateToken,
  Unit as JoinedGateUnit,
  Verdict as JoinedGateVerdict,
} from './joined-gate.ts';

export { readSchoolBoardBlock, verifySchoolBoardSizeFromPage };
export type { SchoolBoardBlockRead, SchoolBoardBlockStatus, VerifiedPageBoardSize };

/** A grounded value a page's sentence states, in its canonical form (PIPE-grounding step 6). */
export type BodyFinding = {
  readonly field: SentenceField;
  readonly value: CanonicalValue;
  readonly quote: string;
  readonly target: FindingTarget;
  /** Findings of one stated pay share a group. */
  readonly group: number | null;
};

export type BodyPageRead = {
  readonly url: string;
  readonly role: GoverningBodyRole;
  readonly cmsFamily: CmsFamily;
  readonly family: MemberFamily | null;
  readonly members: readonly BodyMember[];
  readonly findings: readonly BodyFinding[];
  /** Verified board size proved directly from the same official school board page, when available. */
  readonly verifiedBoardSize: VerifiedPageBoardSize | null;
  /** Entries and sentences not read, by reason. */
  readonly counts: Readonly<Record<string, number>>;
};

const NOT_SCHOOL_BOARD_CONTEXT_RE =
  /\b(?:foundation|booster(?:s|\s+club)?|non[- ]?profit|advisory(?:\s+(?:board|committee|council))?|pta\b|pto\b|parent[- ]teacher\s+(?:association|organization))\b/iu;

/**
 * Classifies a page in a school-board context as `not_school_board` when URL path, `<title>`,
 * `<h1>`, breadcrumb, or active nav identifies a foundation, booster, nonprofit, advisory, PTA,
 * or PTO page — evaluated BEFORE stripping nav/header/breadcrumb elements.
 */
export function classifySchoolBoardNegativeContext(
  html: string,
  url: string,
): 'not_school_board' | null {
  try {
    const path = new URL(url).pathname;
    if (
      /\/(?:[a-z0-9_-]*foundation[a-z0-9_-]*|booster[a-z0-9_-]*|pta|pto|nonprofit)\b/iu.test(path)
    ) {
      return 'not_school_board';
    }
  } catch {
    // Ignore malformed URL.
  }
  const $ = load(html);
  const titleText = $('title').first().text().replace(/\s+/gu, ' ').trim();
  if (NOT_SCHOOL_BOARD_CONTEXT_RE.test(titleText)) return 'not_school_board';
  const spacedText = (el: Parameters<typeof $>[0]): string => {
    const clone = $(el).clone();
    clone.find('li, a, span, div, p, h1, h2, h3, h4, h5, h6').each((_, child) => {
      $(child).prepend(' ').append(' ');
    });
    return clone.text().replace(/\s+/gu, ' ').trim();
  };
  for (const el of $(
    'h1, .breadcrumb, .breadcrumbs, [itemtype*="BreadcrumbList"], nav [aria-current="page"], nav .active > a, nav .current-menu-item > a, header .page-title',
  ).toArray()) {
    const txt = spacedText(el);
    if (txt !== '' && NOT_SCHOOL_BOARD_CONTEXT_RE.test(txt)) return 'not_school_board';
  }
  for (const el of $('[aria-label]').toArray()) {
    const aria = $(el).attr('aria-label') ?? '';
    if (!/breadcrumb/i.test(aria)) continue;
    const txt = spacedText(el);
    if (txt !== '' && NOT_SCHOOL_BOARD_CONTEXT_RE.test(txt)) return 'not_school_board';
  }
  return null;
}

/**
 * Reads one HTML page registered for a body in `role`. A finding whose quote is not in the page's
 * main text, or whose value its quote does not state, is dropped (PIPE-grounding), and with it the
 * other findings of the same stated pay.
 */
export function readBodyPage(page: {
  readonly url: string;
  readonly html: string;
  readonly role: GoverningBodyRole;
  readonly today: string;
  readonly schoolBoard?: { readonly seats: number; readonly districtNumber: boolean };
  readonly schoolBoardClassification?: 'school_board' | 'not_school_board';
  readonly districtBoard?: { readonly district: string; readonly recent: boolean };
  readonly winnerKey?: {
    readonly kind: BoardGovernmentKind;
    readonly winners: readonly string[];
    readonly losers?: readonly string[];
    readonly left?: readonly string[];
  };
  readonly heldBlock?: {
    readonly expectedSeats?: number | null;
    readonly allowMayorPlusCouncil?: boolean;
    readonly lastChangeDate?: string | null;
    readonly newestMinutes?: { readonly date: string; readonly text: string } | null;
  };
}): BodyPageRead {
  const text = extractHtmlText(page.html);
  const keys = textKeys(text);
  const cmsFamily = detectCmsFamily({ url: page.url, html: page.html });
  const cmsToken = cmsFamilyToken(cmsFamily);
  const counts: Record<string, number> = {};
  const bump = (name: string, by = 1) => {
    if (by > 0) counts[name] = (counts[name] ?? 0) + by;
  };
  const bumpCms = (reason: string, by = 1) => {
    if (by > 0) bump(`cms_${cmsToken}_${reason}`, by);
  };
  // Respect negative school-board classifications (`not_school_board` / foundation page/nav/breadcrumb)
  // through EVERY fallback so neither `council_roster` nor generic `readMembers` emits foundation trustees.
  const negativeSchoolBoard =
    page.schoolBoardClassification === 'not_school_board' ||
    (page.schoolBoard !== undefined &&
      classifySchoolBoardNegativeContext(page.html, page.url) === 'not_school_board');
  const list = negativeSchoolBoard
    ? {
        family: null as MemberFamily | null,
        members: [] as readonly BodyMember[],
        skipped: {
          unreadable_name: 0,
          not_a_member: 0,
          ungrounded: 0,
          contact_in_quote: 0,
          duplicate: 0,
        },
        tooMany: false,
      }
    : readMembers(
        page.html,
        page.url,
        keys,
        page.role === 'members' && page.districtBoard
          ? { ...page.districtBoard, today: page.today }
          : undefined,
      );
  if (negativeSchoolBoard) {
    bump('not_school_board');
  }
  // A generic table or council roster may already have the same members but fail placement:
  // a number in the school district name looked like an individual seat.
  // Preserve every successful generic reading and all named seat evidence.
  const numberedGeneric =
    page.schoolBoard?.districtNumber &&
    (list.family === 'table' || list.family === 'council_roster');
  const incompleteGeneric =
    page.schoolBoard !== undefined &&
    list.members.length > 0 &&
    list.members.length < page.schoolBoard.seats &&
    (list.family === 'table' || list.family === 'council_roster' || list.family === 'district_cms');
  const atLargeDistrictCms =
    page.schoolBoard !== undefined &&
    list.family === 'district_cms' &&
    list.members.length > 0 &&
    list.members.every((m) => m.seat === null);
  const candidates =
    !negativeSchoolBoard &&
    page.schoolBoard &&
    !list.tooMany &&
    (!list.members.length || numberedGeneric || incompleteGeneric || atLargeDistrictCms) &&
    (page.role === 'members' || page.role === 'home')
      ? schoolList(text, keys, page.schoolBoard.seats, page.today, page.html)
      : [];
  const school =
    !list.members.length ||
    (list.members.length === candidates.length &&
      list.members.every(
        (m, i) =>
          m.role === 'member' &&
          m.seat === null &&
          m.memberPage === null &&
          m.termStart === null &&
          m.name.full === candidates[i]?.name.full &&
          m.termEnd === candidates[i].termEnd,
      )) ||
    (incompleteGeneric &&
      candidates.length === page.schoolBoard.seats &&
      list.members.every(
        (m) =>
          m.role === 'member' &&
          m.seat === null &&
          m.memberPage === null &&
          candidates.some((c) => c.name.full === m.name.full && c.termEnd === m.termEnd),
      ))
      ? candidates
      : [];
  for (const [reason, n] of Object.entries(list.skipped)) {
    bump(`member_${reason}`, n);
    if (reason === 'not_a_member' || reason === 'unreadable_name') {
      bumpCms(`member_${reason}`, n);
    }
  }
  if (list.tooMany) bump('member_list_too_long');
  // Refuse overwriting an explicitly verified school-board size with a partial district_cms /
  // parentsquare count when no full-size reading was obtained.
  const partialDistrictCmsRefused =
    page.schoolBoard !== undefined &&
    school.length === 0 &&
    (list.family === 'district_cms' || list.family === 'parentsquare') &&
    refusesPartialOverVerifiedSize(list.members.length, page.schoolBoard.seats);
  const primaryMembers = school.length > 0 ? school : partialDistrictCmsRefused ? [] : list.members;
  if (partialDistrictCmsRefused) {
    bump('partial_count_refused');
  }
  const winnerKeyMembers: BodyMember[] = [];
  if (
    !negativeSchoolBoard &&
    primaryMembers.length === 0 &&
    !list.tooMany &&
    (page.role === 'members' || page.role === 'home') &&
    page.winnerKey !== undefined &&
    page.winnerKey.winners.length > 0
  ) {
    const checked = readAndSecondCheckBoard({
      url: page.url,
      html: page.html,
      kind: page.winnerKey.kind,
      winners: page.winnerKey.winners,
      ...(page.winnerKey.losers === undefined ? {} : { losers: page.winnerKey.losers }),
      ...(page.winnerKey.left === undefined ? {} : { left: page.winnerKey.left }),
    });
    if (checked.read.status === 'ok') {
      for (const row of checked.verifiedRows) {
        const parsedName = holderName(row.name);
        if (parsedName === null) continue;
        const quoteCandidate =
          row.contextSnippet.trim() !== '' && isQuoteGrounded(row.contextSnippet, keys)
            ? row.contextSnippet.trim()
            : row.name;
        if (looksPersonal(quoteCandidate) || !isQuoteGrounded(quoteCandidate, keys)) continue;
        const title = row.contextSnippet.trim() === '' ? null : row.contextSnippet.trim();
        const seat = title === null ? null : seatLabelOf(title);
        winnerKeyMembers.push({
          family: 'winner_key',
          name: parsedName,
          role: roleOfTitle(title, seat) ?? 'member',
          title,
          seat,
          termStart: null,
          termEnd: null,
          memberPage: null,
          quote: quoteCandidate,
          termQuote: null,
        });
      }
    }
  }
  const schoolBlockMembers: BodyMember[] = [];
  let verifiedBoardSize: VerifiedPageBoardSize | null = null;
  let schoolBlockRefused = false;
  if (
    !negativeSchoolBoard &&
    primaryMembers.length === 0 &&
    winnerKeyMembers.length === 0 &&
    !list.tooMany &&
    (page.role === 'members' || page.role === 'home')
  ) {
    const block = readSchoolBoardBlock(
      load(page.html),
      page.url,
      keys,
      {
        memberName,
        seatLabelOf,
        roleOfTitle,
        atLargeLabel: AT_LARGE_LABEL,
      },
      { today: page.today },
    );
    const sizeMatchesExpected =
      block.verifiedBoardSize !== null &&
      (page.schoolBoard === undefined || block.members.length === page.schoolBoard.seats);
    if (
      block.status === 'ok' &&
      block.statedSize !== null &&
      block.members.length !== block.statedSize
    ) {
      schoolBlockRefused = true;
    } else if (block.status === 'ok' && sizeMatchesExpected) {
      for (const found of block.members) {
        const parsedName = memberName(found.nameText);
        if (parsedName === null) continue;
        if (looksPersonal(found.quote) || !isQuoteGrounded(found.quote, keys)) continue;
        schoolBlockMembers.push({
          family: 'district_cms',
          name: parsedName.name,
          role: roleOfTitle(found.titleText, found.seatText) ?? 'member',
          title: found.titleText,
          seat: found.seatText,
          termStart: found.term?.start ?? null,
          termEnd: found.term?.end ?? null,
          memberPage: found.memberPage,
          quote: found.quote,
          termQuote: found.termQuote,
        });
      }
      if (schoolBlockMembers.length === block.members.length) {
        verifiedBoardSize = block.verifiedBoardSize;
      } else {
        schoolBlockMembers.length = 0;
      }
    }
  }
  const schoolLineMembers: BodyMember[] = [];
  if (
    !negativeSchoolBoard &&
    !schoolBlockRefused &&
    primaryMembers.length === 0 &&
    winnerKeyMembers.length === 0 &&
    schoolBlockMembers.length === 0 &&
    !list.tooMany &&
    (page.role === 'members' || page.role === 'home') &&
    page.schoolBoard !== undefined &&
    !/<th\b/iu.test(page.html) &&
    !/\b(?:term(?:\s+of\s+office)?\s*(?::|\b(?:ends?|expires?|expiration|through|thru)\b)|expires?\b)/iu.test(
      text,
    )
  ) {
    const parsedLines = parseSchoolBoardLines(page.html, { today: page.today });
    const hasExplicitMemberHeading =
      /\b(?:(?:school |governing )?board(?: of (?:education|trustees|directors))?|school committee)\s+(?:members|roster)\b|\bboard members\b/iu.test(
        text,
      );
    const hasStaffOfficerRole = parsedLines.members.some((m) =>
      /\b(?:secretary|treasurer|clerk)\b/iu.test(m.roleLine),
    );
    const offsetCardsValid =
      parsedLines.mode !== 'offset' ||
      hasExplicitMemberHeading ||
      (/\b(?:school board|governing board|school committee|board of (?:education|school directors|school trustees|trustees|directors)|boe|board members|school district|trustees?)\b/iu.test(
        text,
      ) &&
        parsedLines.members.every(
          (m) => m.seat === null && /\b(?:board|trustee|director|committee)\b/iu.test(m.roleLine),
        ));
    if (
      parsedLines.status === 'ok' &&
      parsedLines.members.length === page.schoolBoard.seats &&
      (!hasStaffOfficerRole || hasExplicitMemberHeading) &&
      offsetCardsValid
    ) {
      for (const member of parsedLines.members) {
        const quoteCandidate = isQuoteGrounded(`${member.name} ${member.roleLine}`, keys)
          ? `${member.name} ${member.roleLine}`
          : member.name;
        if (looksPersonal(quoteCandidate) || !isQuoteGrounded(quoteCandidate, keys)) continue;
        schoolLineMembers.push({
          family: 'school_board',
          name: member.holder,
          role: roleOfTitle(member.roleLine, member.seat) ?? 'member',
          title: member.roleLine,
          seat: member.seat,
          termStart: null,
          termEnd: null,
          memberPage: null,
          quote: quoteCandidate,
          termQuote: null,
        });
      }
      if (schoolLineMembers.length !== parsedLines.members.length) {
        schoolLineMembers.length = 0;
      }
    }
  }
  const heldFallbackMembers: BodyMember[] = [];
  let heldFallbackFamily: MemberFamily | null = null;
  if (
    !negativeSchoolBoard &&
    !schoolBlockRefused &&
    primaryMembers.length === 0 &&
    winnerKeyMembers.length === 0 &&
    schoolBlockMembers.length === 0 &&
    schoolLineMembers.length === 0 &&
    !list.tooMany &&
    (page.role === 'members' || page.role === 'home')
  ) {
    const expectedSeats = page.heldBlock?.expectedSeats ?? page.schoolBoard?.seats ?? null;
    const blockOptions = {
      expectedSeats,
      ...(page.heldBlock?.allowMayorPlusCouncil === undefined
        ? {}
        : { allowMayorPlusCouncil: page.heldBlock.allowMayorPlusCouncil }),
    };
    const isDiligent = isDiligentCommunityMembersUrl(page.url);
    const block = isDiligent
      ? parseDiligentCommunityMembers(page.html, page.url, blockOptions)
      : extractPlainLineBoardBlock(page.html, blockOptions);

    if (block.status === 'size_mismatch') {
      bump('held_block_size_mismatch');
    } else if (block.status === 'ok') {
      const freshness = evaluateBoardFreshness({
        today: page.today,
        lastChangeDate: page.heldBlock?.lastChangeDate ?? null,
        members: block.members,
        pageHtmlOrText: page.html,
        newestMinutes: page.heldBlock?.newestMinutes ?? null,
      });
      if (freshness.status === 'hold_expired') {
        bump('held_block_expired');
      } else if (!isDiligent && freshness.status !== 'proved_current') {
        bump('held_block_unproved');
      } else {
        const fallbackFamily: MemberFamily =
          page.schoolBoard !== undefined ? 'school_board' : 'council_roster';
        const pickGroundedQuote = (member: HeldBlockMember): string | null => {
          const splitPipe =
            member.name.first !== null && member.name.last !== null
              ? `${member.name.first} | ${member.name.last}`
              : null;
          const candidates = [member.quote, member.name.full, splitPipe].filter(
            (v): v is string => v !== null && v.trim() !== '',
          );
          for (const cand of candidates) {
            if (!looksPersonal(cand) && isQuoteGrounded(cand, keys)) return cand;
          }
          return null;
        };
        const grounded: BodyMember[] = [];
        for (const member of block.members) {
          const quote = pickGroundedQuote(member);
          if (quote === null) continue;
          const title = member.role ?? member.duty ?? null;
          const termQuote =
            member.termEnd !== null &&
            !looksPersonal(member.quote) &&
            isQuoteGrounded(member.quote, keys)
              ? member.quote
              : null;
          grounded.push({
            family: fallbackFamily,
            name: member.name,
            role: roleOfTitle(title, member.seat) ?? 'member',
            title,
            seat: member.seat,
            termStart: member.termStart,
            termEnd: member.termEnd,
            memberPage: null,
            quote,
            termQuote,
          });
        }
        // Only seat when every member in the size-verified block grounded cleanly.
        if (grounded.length === block.members.length && grounded.length > 0) {
          heldFallbackMembers.push(...grounded);
          heldFallbackFamily = fallbackFamily;
        }
      }
    }
  }
  const resolvedMembers =
    winnerKeyMembers.length > 0
      ? winnerKeyMembers
      : schoolBlockMembers.length > 0
        ? schoolBlockMembers
        : schoolLineMembers.length > 0
          ? schoolLineMembers
          : heldFallbackMembers.length > 0
            ? heldFallbackMembers
            : primaryMembers;
  if (
    verifiedBoardSize === null &&
    resolvedMembers.length >= 3 &&
    (page.schoolBoard !== undefined ||
      /\b(?:board\s+of\s+education|school\s+(?:board|committee|district))\b/iu.test(text) ||
      (/\bschool\b/iu.test(text) && /\bboard\s+members?\b/iu.test(text)) ||
      (/<title[^>]*>[^<]*\bschool\b/iu.test(page.html) && /\bboard\s+members?\b/iu.test(text)))
  ) {
    const presidents = resolvedMembers.filter(
      (m) =>
        m.title !== null &&
        /\b(?:president|chair(?:man|woman|person)?)\b/iu.test(m.title) &&
        !/\b(?:vice|v\.?\s?p\.?)\b/iu.test(m.title),
    ).length;
    const hasExpired = resolvedMembers.some(
      (m) => m.termEnd !== null && m.termEnd < page.today.slice(0, m.termEnd.length),
    );
    const firstLine = text.split('\n')[0]?.trim() || 'Board of Education';
    verifiedBoardSize = verifySchoolBoardSizeFromPage({
      mainText: text,
      memberCount: resolvedMembers.length,
      presidentCount: presidents,
      hasExpiredTerms: hasExpired,
      headingQuote: looksPersonal(firstLine) ? 'Board of Education' : firstLine.slice(0, 140),
    }).verifiedBoardSize;
  }
  if (page.role === 'members' && resolvedMembers.length === 0 && !list.tooMany) {
    bump('body_no_members');
    bumpCms('body_no_members');
  }
  const unparsedTermCount = resolvedMembers.filter((m) => m.unparsedTerm === true).length;
  if (unparsedTermCount > 0) {
    bump('member_unparsed_term', unparsedTermCount);
  }
  const sentences = readSentences(text, {
    compensationPage: page.role === 'compensation',
    today: page.today,
  });
  for (const [reason, n] of Object.entries(sentences.skipped)) {
    bump(reason, n);
    if (reason === 'meeting_no_time' || reason === 'meeting_ambiguous') {
      bumpCms(reason, n);
    }
  }
  const kept: BodyFinding[] = [];
  const failedGroups = new Set<number>();
  for (const reading of sentences.readings) {
    const grounded = groundFinding(reading.field, reading.value, reading.quote, keys);
    if (!grounded.kept) {
      bump(`${reading.field}_${grounded.reason}`);
      if (reading.group !== null) failedGroups.add(reading.group);
      continue;
    }
    kept.push({
      field: reading.field,
      value: grounded.value,
      quote: reading.quote,
      target: reading.target,
      group: reading.group,
    });
  }
  return {
    url: page.url,
    role: page.role,
    cmsFamily,
    family:
      winnerKeyMembers.length > 0
        ? 'winner_key'
        : schoolBlockMembers.length > 0
          ? 'district_cms'
          : school.length > 0 || schoolLineMembers.length > 0
            ? 'school_board'
            : heldFallbackFamily !== null
              ? heldFallbackFamily
              : list.family,
    members: resolvedMembers,
    findings: kept.filter((f) => f.group === null || !failedGroups.has(f.group)),
    verifiedBoardSize,
    counts,
  };
}

/**
 * True when code read what the page is registered for: a member list on a members or home page,
 * the meeting times on a meetings page, stated pay on a compensation page, or anything on the
 * body's contact page. A home page that yielded no members is never closed by findings alone.
 */
export function readByCode(read: BodyPageRead): boolean {
  switch (read.role) {
    case 'members':
    case 'home':
      return read.members.length > 0;
    case 'meetings':
      return read.findings.some((f) => f.field === 'meeting_times');
    case 'compensation':
      return read.findings.some((f) => f.field === 'pay_amount');
    case 'contact':
      return read.members.length > 0 || read.findings.length > 0;
  }
}
