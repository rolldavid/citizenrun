// Complete member-card coverage, inferred-size guard, bounded card field separation, and
// district candidate-reference matcher for school boards and school committees (CR-42).
//
// Core invariants:
// 1. A plausible odd count (e.g. 7 of 9 on Middleton-Cross Plains) MUST NEVER validate an
//    incomplete sublist or authorize deleting missing slots. Require complete visible-card
//    coverage and reconciliation against official size evidence before asserting an inferred size.
// 2. Preserve card heading, body, caption, area, chair/officer duty, term endpoints/precision,
//    and service-since separately; reject photo years and service-since as term endpoints.
// 3. Drop student cards (even with dates), outside clerk/treasurer/staff cards, subcommittees,
//    ex-officio mayors, and duplicate captions; hold caption-vs-list spelling disagreements.
// 4. Keep district election candidate references strictly separate from current board rosters
//    and never copy past-edition election dates forward to a new cycle.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import { extractServiceSince, termDatePrecision, termFromText } from './terms.ts';
import type { TermDatePrecision } from './terms.ts';

export type SchoolCardInput = {
  /** Zero-based card/block locator for auditability (never used as a permanent seat ID). */
  readonly locator: string;
  readonly heading?: string | null;
  readonly body?: string | null;
  readonly caption?: string | null;
  readonly adjacentTermLine?: string | null;
  readonly sectionHeading?: string | null;
};

export type ParsedSchoolMemberCard = {
  readonly locator: string;
  readonly name: string;
  readonly role: string | null;
  /** Published geographic area, ward, or constituent town (multi-member areas allowed). */
  readonly area: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly termEndPrecision: TermDatePrecision | null;
  /** Historical service-since date kept strictly separate from current term start/end. */
  readonly serviceSince: string | null;
  readonly heading: string | null;
  readonly caption: string | null;
};

export type HeldSchoolCard = {
  readonly locator: string;
  readonly reason:
    | 'student_card'
    | 'ex_officio_mayor'
    | 'staff_or_nonmember'
    | 'subcommittee_or_stop_section'
    | 'duplicate_caption'
    | 'spelling_conflict_hold'
    | 'contact_or_invalid_name';
  readonly detail: string;
};

export type BoundedSchoolCardsResult = {
  readonly members: readonly ParsedSchoolMemberCard[];
  readonly held: readonly HeldSchoolCard[];
  readonly stoppedAtLocator: string | null;
  /** Per-district normalized role/area/member/term change hash, independent of raw page bytes. */
  readonly changeHash: string;
};

const STUDENT_CARD_RE =
  /\b(?:student\s+(?:board\s+|school\s+(?:board|committee)\s+)?(?:member|representative|rep\.?|trustee|liaison|advisor|ex[- ]?officio)|high\s+school\s+student\s+rep(?:resentative)?|junior\s+student\s+rep|senior\s+student\s+rep)\b/iu;

const EX_OFFICIO_MAYOR_RE =
  /\b(?:ex[- ]?officio|mayor\s*(?:\(\s*ex[- ]?officio\s*\)|,\s*ex[- ]?officio|\s*-\s*ex[- ]?officio)|^mayor\b)/iu;

const STAFF_OR_OUTSIDE_OFFICER_RE =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|district\s+clerk|clerk\s+of\s+the\s+board|recording\s+secretary|board\s+secretary|district\s+treasurer|school\s+treasurer|business\s+(?:manager|administrator)|executive\s+assistant|administrative\s+assistant|general\s+counsel|legal\s+counsel|board\s+attorney|solicitor|principal|director\s+of\s+(?!the\s+board\b)|staff|employee|liaison)\b/iu;

const STOP_SECTION_RE =
  /\b(?:sub-?committees?|advisory\s+committees?|standing\s+committees?|district\s+staff|administration|superintendent(?:'s)?\s+office|former\s+members?|past\s+members?|archives?|student\s+representatives?)\b/iu;

const AREA_OR_TOWN_RE =
  /\b((?:Trustee\s+)?Area\s+(?:[IVX]+|\d{1,2})|Ward\s+\d{1,2}|District\s+\d{1,2}|Division\s+\d{1,2}|Zone\s+\d{1,2}|Sub-?district\s+\d{1,2}|At[- ]Large|(?:City|Town|Village)\s+of\s+[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}|Representing\s+[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2})\b/iu;

const ELECTED_ROLE_RE =
  /\b((?:Vice[- ]?)?(?:Chair(?:man|woman|person)?|President)(?:\s+Pro[- ]?Tem(?:pore)?)?|Clerk|Secretary|Treasurer|Member|Trustee|Director)\b/iu;

const SERVICE_SINCE_ONLY_RE =
  /\b(?:(?:board\s+)?member\s+since|on\s+(?:the\s+)?board\s+since|serv(?:ed|es|ing)\s+since|in\s+office\s+since)\b/iu;

function cleanCardName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/^(?:hon(?:orable)?\.?|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/\s*(?:,|\s[-–—|]\s|\().*$/u, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned) || /\d/u.test(cleaned)) return null;
  if (
    STUDENT_CARD_RE.test(cleaned) ||
    EX_OFFICIO_MAYOR_RE.test(cleaned) ||
    STAFF_OR_OUTSIDE_OFFICER_RE.test(cleaned)
  ) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed.full;
}

/**
 * Computes a deterministic per-district change hash over normalized `(name, role, area, termStart,
 * termEnd)` fields, strictly separate from raw HTML page bytes.
 */
export function computeSchoolBoardChangeHash(
  members: readonly Pick<
    ParsedSchoolMemberCard,
    'name' | 'role' | 'area' | 'termStart' | 'termEnd'
  >[],
): string {
  const canonical = members
    .map((m) =>
      [
        m.name.toLowerCase().trim(),
        (m.role ?? '').toLowerCase().trim(),
        (m.area ?? '').toLowerCase().trim(),
        m.termStart ?? '',
        m.termEnd ?? '',
      ].join('|'),
    )
    .sort()
    .join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Parses bounded elected school-board / school-committee member cards while keeping card heading,
 * body, caption, area, role, term endpoints/precision, and service-since cleanly separated:
 * - Drops student cards even when they carry dates (West Genesee, Lockport, Monroe-Woodbury, Roosevelt);
 * - Drops outside clerk/treasurer/staff cards (Shiloh's 8th staff card) and ex-officio mayors (Holyoke, Westfield);
 * - Stops at the first subcommittee/staff/archive section boundary;
 * - Rejects duplicate captions and holds photo-vs-list spelling disagreements (Franklin);
 * - Never treats photo years or service-since dates as current term start or end dates.
 */
export function parseBoundedSchoolMemberCards(
  cards: readonly SchoolCardInput[],
): BoundedSchoolCardsResult {
  const members: ParsedSchoolMemberCard[] = [];
  const held: HeldSchoolCard[] = [];
  const seenKeys = new Map<string, number>();
  let stoppedAtLocator: string | null = null;

  for (const card of cards) {
    const section = words(card.sectionHeading ?? '');
    if (section !== '' && STOP_SECTION_RE.test(section)) {
      stoppedAtLocator = card.locator;
      held.push({
        locator: card.locator,
        reason: 'subcommittee_or_stop_section',
        detail: section,
      });
      break;
    }

    const heading = words(card.heading ?? '');
    const body = words(card.body ?? '');
    const caption = words(card.caption ?? '');
    const termLine = words(card.adjacentTermLine ?? '');
    const combined = [heading, body, caption, termLine].filter(Boolean).join(' | ');

    if (STUDENT_CARD_RE.test(combined)) {
      held.push({ locator: card.locator, reason: 'student_card', detail: heading || body });
      continue;
    }
    if (EX_OFFICIO_MAYOR_RE.test(combined)) {
      held.push({ locator: card.locator, reason: 'ex_officio_mayor', detail: heading || body });
      continue;
    }
    if (STAFF_OR_OUTSIDE_OFFICER_RE.test(combined)) {
      held.push({ locator: card.locator, reason: 'staff_or_nonmember', detail: heading || body });
      continue;
    }

    const headingName = heading !== '' ? cleanCardName(heading) : null;
    const bodyName = body !== '' ? cleanCardName(body) : null;
    const captionName = caption !== '' ? cleanCardName(caption) : null;
    const primaryName = headingName ?? bodyName ?? captionName;
    if (primaryName === null) {
      held.push({
        locator: card.locator,
        reason: 'contact_or_invalid_name',
        detail: heading || body || caption,
      });
      continue;
    }

    // Hold spelling disagreements between photo caption and member card list (Franklin case).
    if (
      headingName !== null &&
      captionName !== null &&
      headingName.toLowerCase() !== captionName.toLowerCase()
    ) {
      held.push({
        locator: card.locator,
        reason: 'spelling_conflict_hold',
        detail: `${headingName} vs ${captionName}`,
      });
      continue;
    }

    const parsedHolder = holderName(primaryName);
    const nk =
      parsedHolder?.first && parsedHolder.last
        ? nameKey(parsedHolder.first, parsedHolder.last)
        : primaryName.toLowerCase();
    if (nk !== null && seenKeys.has(nk)) {
      held.push({ locator: card.locator, reason: 'duplicate_caption', detail: primaryName });
      continue;
    }

    const metaText = [
      body,
      termLine,
      heading.replace(primaryName, ''),
      caption.replace(primaryName, ''),
    ]
      .map(words)
      .filter(Boolean)
      .join(' | ');

    const areaMatch = AREA_OR_TOWN_RE.exec(metaText);
    const area = areaMatch?.[1] !== undefined ? words(areaMatch[1]) : null;

    const roleMatch = ELECTED_ROLE_RE.exec(metaText);
    const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;

    const serviceSince = extractServiceSince(metaText);

    // Strip service-since clauses before parsing current term endpoints so "Serving since 2018"
    // is never promoted into `termStart` or `termEnd` (DN-160).
    const termInput = [termLine, body, heading]
      .map(words)
      .filter((s) => s !== '' && !SERVICE_SINCE_ONLY_RE.test(s))
      .join(' | ');
    const parsedTerm = termInput !== '' ? termFromText(termInput) : null;

    if (nk !== null) seenKeys.set(nk, members.length);
    members.push({
      locator: card.locator,
      name: primaryName,
      role,
      area,
      termStart: parsedTerm?.start ?? null,
      termEnd: parsedTerm?.end ?? null,
      termEndPrecision: termDatePrecision(parsedTerm?.end ?? null),
      serviceSince,
      heading: heading || null,
      caption: caption || null,
    });
  }

  return {
    members,
    held,
    stoppedAtLocator,
    changeHash: computeSchoolBoardChangeHash(members),
  };
}

export type CompleteCoverageCheckInput = {
  /** Number of elected member cards extracted by a candidate block parser. */
  readonly blockMemberCount: number;
  /** Total visible elected member cards present in the full governing-body container. */
  readonly totalVisibleElectedCards: number;
  /** Official statutory/clerk/organization-record board size, if known. */
  readonly officialSize?: number | null;
  /** True when the input HTML is a research projection rather than live rendered DOM. */
  readonly isProjectedHtml?: boolean;
};

export type CompleteCoverageVerdict = {
  readonly complete: boolean;
  readonly canInferSize: boolean;
  readonly inferredSize: number | null;
  readonly allowSlotDeletion: boolean;
  readonly reason:
    | 'complete_verified'
    | 'incomplete_sublist_blocked'
    | 'size_conflict_hold'
    | 'projected_html_test_only';
};

/**
 * Guards against a plausible odd count (such as 7 of 9 on Middleton-Cross Plains) validating an
 * incomplete sublist or deleting missing seats. Requires:
 * - Non-projected live visible DOM (projected HTML is test-only and never asserts size);
 * - Complete coverage of all visible elected member cards (`blockMemberCount === totalVisibleElectedCards`);
 * - Agreement with official size evidence when present (otherwise holds for reconciliation).
 */
export function checkCompleteMemberCardCoverage(
  input: CompleteCoverageCheckInput,
): CompleteCoverageVerdict {
  if (input.isProjectedHtml === true) {
    return {
      complete:
        input.blockMemberCount === input.totalVisibleElectedCards && input.blockMemberCount > 0,
      canInferSize: false,
      inferredSize: null,
      allowSlotDeletion: false,
      reason: 'projected_html_test_only',
    };
  }

  if (
    input.blockMemberCount <= 0 ||
    input.totalVisibleElectedCards <= 0 ||
    input.blockMemberCount < input.totalVisibleElectedCards
  ) {
    return {
      complete: false,
      canInferSize: false,
      inferredSize: null,
      allowSlotDeletion: false,
      reason: 'incomplete_sublist_blocked',
    };
  }

  if (
    input.officialSize !== undefined &&
    input.officialSize !== null &&
    input.officialSize !== input.blockMemberCount
  ) {
    return {
      complete: false,
      canInferSize: false,
      inferredSize: null,
      allowSlotDeletion: false,
      reason: 'size_conflict_hold',
    };
  }

  return {
    complete: true,
    canInferSize: true,
    inferredSize: input.blockMemberCount,
    allowSlotDeletion: false,
    reason: 'complete_verified',
  };
}

export type DistrictCandidateRefInput = {
  readonly candidateName: string;
  readonly seatOrAreaLabel: string | null;
  readonly electionCycleYear: number;
  readonly noticePublishedYear?: number | null;
  readonly sourceUrl: string;
  readonly locator: string;
};

export type MatchedDistrictCandidateRef = {
  readonly candidateName: string;
  readonly seatOrAreaLabel: string | null;
  readonly electionCycleYear: number;
  readonly matchedCurrentBoardMember: string | null;
  readonly isIncumbentMatch: boolean;
  /** District election list supports observed candidacy ONLY — never certification, unopposed, or victory. */
  readonly status: 'observed_candidacy_only' | 'held_past_edition';
  readonly impliesCertification: false;
  readonly impliesVictory: false;
  readonly sourceUrl: string;
  readonly locator: string;
};

/**
 * Joins district election-page candidate references (e.g. Port Washington-Saukville 3 incumbent
 * candidates across City of Port Washington and Village of Saukville) to current board members by
 * exact full normalized name within the same district, while keeping past-edition notices (e.g.
 * 2026 notices in a 2027 cycle) strictly held and never inferring certification or victory.
 */
export function matchDistrictCandidateReferences(input: {
  readonly targetCycleYear: number;
  readonly currentBoardNames: readonly string[];
  readonly candidates: readonly DistrictCandidateRefInput[];
}): readonly MatchedDistrictCandidateRef[] {
  const boardByKey = new Map<string, string>();
  for (const raw of input.currentBoardNames) {
    const h = holderName(words(raw));
    if (h?.first && h.last) {
      const k = nameKey(h.first, h.last);
      if (k !== null) boardByKey.set(k, h.full);
    }
  }

  return input.candidates.map((cand) => {
    const h = holderName(words(cand.candidateName));
    const displayName = h?.full ?? words(cand.candidateName);
    const k = h?.first && h.last ? nameKey(h.first, h.last) : null;
    const isPastEdition = cand.electionCycleYear < input.targetCycleYear;
    const matched = !isPastEdition && k !== null ? (boardByKey.get(k) ?? null) : null;
    return {
      candidateName: displayName,
      seatOrAreaLabel: cand.seatOrAreaLabel,
      electionCycleYear: cand.electionCycleYear,
      matchedCurrentBoardMember: matched,
      isIncumbentMatch: matched !== null,
      status: isPastEdition ? 'held_past_edition' : 'observed_candidacy_only',
      impliesCertification: false,
      impliesVictory: false,
      sourceUrl: cand.sourceUrl,
      locator: cand.locator,
    };
  });
}
