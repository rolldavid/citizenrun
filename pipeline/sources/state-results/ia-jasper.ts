// CR-58: Jasper County, Iowa (19099) City/School election discovery, informational candidate
// listing parsing, dual-scope official Board of Supervisors canvass resolution parsing
// (wholly-contained county_local + multi_jurisdiction school contests), write-in winner recovery,
// cross-jurisdiction deduplication, work-order reopening, and qualification/roster seating gates.
//
// Invariants:
// - Follow published event links and surrounding anchor context (e.g. `HERE`) — never construct
//   event slugs by prepending an extra `2025_`.
// - Store filing-office routing per county, office class, and cycle (Jasper routes city filings
//   to city clerks and school filings to school secretaries; Jones routes city filings to auditor).
// - Read BOTH resolution scopes (wholly-contained county_local AND multi_jurisdiction schools)
//   and reopen underfilled / no-candidate contests when later certificates or corrections publish.
// - Five no-candidate contests can produce named write-in winners (`*`); preserve the marker and
//   NEVER promote an anonymous write-in vote total.
// - Forwarding paragraphs to other counties never certify winners for outside jurisdictions.
// - Certified historical winners require qualification/acceptance/oath or an official current
//   roster before seating (`requiresQualificationOrRoster: true`, `currentHolderCredit: false`).
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { ContestAccumulator, sortTallies } from './read.ts';
import type { ContestTally } from './types.ts';

export const IA_JASPER_COUNTY_FIPS = '19099';
export const IA_JASPER_EVENT_BASE_URL = 'https://jaspercountyelections.iowa.gov';
export const IA_JASPER_RESOLUTIONS_URL =
  'https://www.jasperia.org/board_of_supervisors/resolutions/';

export type IaFilingOfficeTarget = 'city_clerk' | 'school_secretary' | 'county_auditor' | 'unknown';

export type IaCountyFilingRouting = {
  readonly countyFips: string;
  readonly cycle: string;
  readonly cityFilingOffice: IaFilingOfficeTarget;
  readonly schoolFilingOffice: IaFilingOfficeTarget;
  readonly filingWindowStart: string | null;
  readonly filingWindowEnd: string | null;
};

export type IaEventLinkDiscovery = {
  readonly eventUrl: string;
  readonly candidateListUrls: readonly string[];
  readonly filingRouting: IaCountyFilingRouting;
};

export type IaResolutionScope = 'county_local' | 'multi_jurisdiction';

export type IaResolutionLink = {
  readonly url: string;
  readonly resolutionNumber: string | null;
  readonly title: string;
  readonly scope: IaResolutionScope;
  readonly resolutionDate: string | null;
};

function resolveSafeHttps(href: string, baseUrl: string): string | null {
  try {
    const u = new URL(href, baseUrl);
    if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Extracts published candidate-listing PDF links (including generic anchor text like `HERE`
 * interpreted via surrounding paragraph context) and county-specific filing-office routing
 * from an Iowa county election event page.
 */
export function parseIaCountyEventLinks(
  html: string,
  opts: { readonly eventUrl: string; readonly countyFips: string; readonly cycle: string },
): IaEventLinkDiscovery {
  const $ = load(html);
  const candidateListUrls: string[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    const url = resolveSafeHttps(href, opts.eventUrl);
    if (url === null || seen.has(url)) return;
    const linkText = $(el).text().replace(/\s+/gu, ' ').trim();
    const surrounding = $(el).closest('p, li, div, td').text().replace(/\s+/gu, ' ').trim();
    const combined = `${linkText} ${surrounding} ${url}`;
    if (
      /\.pdf(?:$|\?)/iu.test(url) &&
      /\b(?:candidate|candidates|nomination|filing\s+list|ballot\s+list)\b/iu.test(combined)
    ) {
      seen.add(url);
      candidateListUrls.push(url);
    }
  });

  const bodyText = $('body').text().replace(/\s+/gu, ' ');
  let cityFilingOffice: IaFilingOfficeTarget = 'unknown';
  let schoolFilingOffice: IaFilingOfficeTarget = 'unknown';

  if (/city\s+(?:forms?|filings?|papers?|candidates?)[^.]{0,120}city\s+clerk/iu.test(bodyText)) {
    cityFilingOffice = 'city_clerk';
  } else if (
    /city\s+(?:forms?|filings?|papers?|candidates?)[^.]{0,120}county\s+auditor/iu.test(bodyText)
  ) {
    cityFilingOffice = 'county_auditor';
  }
  if (
    /school\s+(?:forms?|filings?|papers?|candidates?)[^.]{0,120}school\s+(?:board\s+)?secretar/iu.test(
      bodyText,
    )
  ) {
    schoolFilingOffice = 'school_secretary';
  } else if (
    /school\s+(?:forms?|filings?|papers?|candidates?)[^.]{0,120}county\s+auditor/iu.test(bodyText)
  ) {
    schoolFilingOffice = 'county_auditor';
  }

  return {
    eventUrl: opts.eventUrl,
    candidateListUrls,
    filingRouting: {
      countyFips: opts.countyFips,
      cycle: opts.cycle,
      cityFilingOffice,
      schoolFilingOffice,
      filingWindowStart: null,
      filingWindowEnd: null,
    },
  };
}

/**
 * Extracts BOTH official canvass resolution certificates from a county Board of Supervisors
 * resolution register (`county_local` wholly-contained jurisdictions and `multi_jurisdiction`
 * school contests), regardless of differing titles or filenames.
 */
export function parseIaResolutionRegisterLinks(
  html: string,
  baseUrl: string = IA_JASPER_RESOLUTIONS_URL,
): readonly IaResolutionLink[] {
  const $ = load(html);
  const links: IaResolutionLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    const url = resolveSafeHttps(href, baseUrl);
    if (url === null || !/\.pdf(?:$|\?)/iu.test(url) || seen.has(url)) return;

    const anchorText = $(el).text().replace(/\s+/gu, ' ').trim();
    const rowText = $(el).closest('tr, li, p, div').text().replace(/\s+/gu, ' ').trim();
    const combined = `${anchorText} ${rowText} ${url}`;
    if (!/\b(?:canvass|certification)\b/iu.test(combined) || !/\belection\b/iu.test(combined)) {
      return;
    }

    const scope: IaResolutionScope = /\bmulti[-\s]?jurisdiction\b/iu.test(combined)
      ? 'multi_jurisdiction'
      : 'county_local';
    const resNum = /\b(\d{2}-\d{2,4})\b/u.exec(rowText)?.[1] ?? null;
    const isoDate = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(rowText)?.[1] ?? null;
    seen.add(url);
    links.push({
      url,
      resolutionNumber: resNum,
      title: anchorText || rowText,
      scope,
      resolutionDate: isoDate,
    });
  });

  return links;
}

// ---------------------------------------------------------------------------------------------
// Text normalization & office key helpers

/** Normalizes a person label for strict full-label equality (case, diacritics, punctuation). */
export function normalizeIaPersonLabel(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase()
    .replace(/[’']/gu, "'")
    .replace(/[^A-Z0-9'\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Strips leading candidate ordinals from informational candidate listing rows, even when there
 * is NO separating space (`1Devon Carter` -> `Devon Carter`, `2. Jamie Park` -> `Jamie Park`).
 */
export function stripIaLeadingCandidateOrdinal(raw: string): string {
  return raw
    .trim()
    .replace(/^\d{1,2}(?:[.)]\s*|\s+|(?=[A-Z]))/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Canonicalizes a Jasper office title into a comparable office key while strictly preserving
 * wards vs at-large, vacancy vs regular, and director districts:
 * - Resolves short school title `Colfax Director ...` -> `Colfax-Mingo School Board Director ...`.
 * - Normalizes `Lamb Grove` typo -> `Lambs Grove` for matching while signaling spelling review.
 */
export function canonicalizeIaJasperOfficeKey(raw: string): {
  readonly key: string;
  readonly isVacancy: boolean;
  readonly ward: string | null;
  readonly directorDistrict: string | null;
  readonly printedTermYears: number | null;
  readonly spellingReviewNote: string | null;
} {
  let text = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  let spellingReviewNote: string | null = null;
  if (/\bLamb\s+Grove\b/iu.test(text) && !/\bLambs\s+Grove\b/iu.test(text)) {
    spellingReviewNote = 'certificate prints "Lamb Grove" instead of "Lambs Grove"';
    text = text.replace(/\bLamb\s+Grove\b/giu, 'Lambs Grove');
  }

  // Resolve short school title `Colfax Director ...` against full `Colfax-Mingo` district set
  if (/^Colfax\s+(?:School\s+(?:Board\s+)?)?Director\b/iu.test(text)) {
    text = text.replace(
      /^Colfax\s+(?:School\s+(?:Board\s+)?)?Director\b/iu,
      'Colfax-Mingo School Board Director',
    );
  }

  // Normalize Baxter/Lynnville-Sully/PCM school director headers
  text = text
    .replace(/\bSchool\s+Director\b/giu, 'School Board Director')
    .replace(/\bAt[-\s]+Large\b/giu, 'At Large');

  const isVacancy = /\b(?:to\s+fill\s+(?:a\s+)?vacancy|vacancy|unexpired)\b/iu.test(text);
  const ward = /\bWard\s+(\d+)\b/iu.exec(text)?.[1] ?? null;
  const directorDistrict = /\bDirector\s+District\s+(\d+)\b/iu.exec(text)?.[1] ?? null;
  const termMatch = /\b(\d+)\s*[- ]?Year\s+Term\b/iu.exec(text);
  const printedTermYears = termMatch?.[1] !== undefined ? Number(termMatch[1]) : null;

  const normalized = text
    .toUpperCase()
    .replace(/\bCITY\s+OF\s+/gu, '')
    .replace(/\b(?:VOTE\s+FOR\s+(?:UP\s+TO\s+)?\d+|ELECT\s+\d+)\b/gu, '')
    .replace(/\b\d+\s*[- ]?YEAR\s+TERM\b/gu, '')
    .replace(/[^A-Z0-9\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

  return {
    key: normalized,
    isVacancy,
    ward,
    directorDistrict,
    printedTermYears,
    spellingReviewNote,
  };
}

// ---------------------------------------------------------------------------------------------
// 1. Informational Candidate Listing Parser

export type IaListingStatus = 'lineup' | 'underfilled' | 'explicit_none_filed';

export type IaJasperListingContest = {
  readonly contestNo: number;
  readonly listingOffice: string;
  readonly officeKey: string;
  readonly baseSlug: string | null;
  readonly printedVoteLimit: number | null;
  readonly printedTermYears: number | null;
  readonly isVacancy: boolean;
  readonly candidates: readonly {
    readonly listOrdinal: number;
    readonly label: string;
    readonly normalizedLabel: string;
  }[];
  readonly listingStatus: IaListingStatus;
  readonly listingUpdateDate: string | null;
  /** Informational listing does not establish individual filing dates or ballot acceptance. */
  readonly individualFilingDate: null;
  readonly ballotAcceptanceConfirmed: false;
};

const IA_OFFICE_HEADER_RE =
  /^(?:Mayor\b|City\s+Council\b|Council\s+Member\b|.+?\s+School\s+Board\b|.+?\s+School\s+Director\b|.+?\s+Director\s+(?:District|At[-\s]+Large)\b)/iu;
const IA_VOTE_LIMIT_RE = /\b(?:Vote\s+for\s+(?:up\s+to\s+)?|Elect\s+)(\d+)\b/iu;
const IA_NONE_FILED_RE = /^(?:no\s+candidates?\s+filed|none\s+filed|no\s+filings?)$/iu;

/**
 * Parses an informational Jasper County candidate listing text extraction.
 * - Reads office and candidate columns only.
 * - Strips leading candidate ordinals even with no separating space (`1Devon Carter`).
 * - Stops at the next office header and distinguishes `explicit_none_filed`, `underfilled`, and `lineup`.
 */
export function parseIaJasperCandidateListing(
  text: string,
  opts: {
    readonly listingUpdateDate?: string | null;
    readonly baseSlugByOfficeKey?: ReadonlyMap<string, string>;
  } = {},
): readonly IaJasperListingContest[] {
  const lines = text
    .split(/\r?\n/u)
    .map((l) => l.replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  const contests: IaJasperListingContest[] = [];
  let current: {
    listingOffice: string;
    officeKey: string;
    printedVoteLimit: number | null;
    printedTermYears: number | null;
    isVacancy: boolean;
    explicitNone: boolean;
    candidates: { listOrdinal: number; label: string; normalizedLabel: string }[];
  } | null = null;

  const flush = () => {
    if (current === null) return;
    const count = current.candidates.length;
    const limit = current.printedVoteLimit;
    let listingStatus: IaListingStatus = 'lineup';
    if (current.explicitNone || count === 0) {
      listingStatus = 'explicit_none_filed';
    } else if (limit !== null && count < limit) {
      listingStatus = 'underfilled';
    }
    contests.push({
      contestNo: contests.length + 1,
      listingOffice: current.listingOffice,
      officeKey: current.officeKey,
      baseSlug: opts.baseSlugByOfficeKey?.get(current.officeKey) ?? null,
      printedVoteLimit: limit,
      printedTermYears: current.printedTermYears,
      isVacancy: current.isVacancy,
      candidates: current.candidates,
      listingStatus,
      listingUpdateDate: opts.listingUpdateDate ?? null,
      individualFilingDate: null,
      ballotAcceptanceConfirmed: false,
    });
    current = null;
  };

  for (const line of lines) {
    if (/^(?:informational\s+candidate|updated\s+\w+\s+\d+|page\s+\d+)/iu.test(line)) continue;
    if (looksPersonal(line)) continue;

    if (IA_OFFICE_HEADER_RE.test(line)) {
      flush();
      const voteLimitMatch = IA_VOTE_LIMIT_RE.exec(line);
      const printedVoteLimit = voteLimitMatch?.[1] !== undefined ? Number(voteLimitMatch[1]) : null;
      const officeOnly = line
        .replace(/\(\s*(?:Vote\s+for\s+(?:up\s+to\s+)?|Elect\s+)\d+\s*\)/giu, '')
        .replace(/[-–]\s*(?:Vote\s+for\s+(?:up\s+to\s+)?|Elect\s+)\d+/giu, '')
        .trim();
      const canonical = canonicalizeIaJasperOfficeKey(officeOnly);
      current = {
        listingOffice: officeOnly,
        officeKey: canonical.key,
        printedVoteLimit,
        printedTermYears: canonical.printedTermYears,
        isVacancy: canonical.isVacancy,
        explicitNone: false,
        candidates: [],
      };
      continue;
    }

    if (current === null) continue;

    if (IA_NONE_FILED_RE.test(line)) {
      current.explicitNone = true;
      continue;
    }

    const voteLimitOnly = IA_VOTE_LIMIT_RE.exec(line);
    if (voteLimitOnly?.[1] !== undefined && line.length <= 24) {
      current.printedVoteLimit ??= Number(voteLimitOnly[1]);
      continue;
    }

    const cleaned = stripIaLeadingCandidateOrdinal(line);
    if (cleaned === '' || looksPersonal(cleaned)) continue;
    current.candidates.push({
      listOrdinal: current.candidates.length + 1,
      label: cleaned,
      normalizedLabel: normalizeIaPersonLabel(cleaned),
    });
  }
  flush();

  return contests;
}

// ---------------------------------------------------------------------------------------------
// 2. Signed Resolution Certificate Parser (Both county_local and multi_jurisdiction)

export type IaCertifiedWinnerLine = {
  readonly scope: IaResolutionScope;
  readonly resolutionNumber: string | null;
  readonly certifiedOn: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly ocrLine: number; // 1-based line number
  readonly certOffice: string;
  readonly officeKey: string;
  readonly electedOrdinal: number;
  readonly winnerName: string;
  readonly normalizedWinner: string;
  readonly writeIn: boolean;
  readonly printedWriteInMarker: boolean;
  readonly printedTermYears: number | null;
  readonly isVacancy: boolean;
  readonly spellingReviewNote: string | null;
  readonly supplementalContinuation: boolean;
};

export type IaParsedResolutionCertificate = {
  readonly scope: IaResolutionScope;
  readonly resolutionNumber: string | null;
  readonly certifiedOn: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly winners: readonly IaCertifiedWinnerLine[];
  /** Outside jurisdictions mentioned in forwarding paragraphs (never certified as winners). */
  readonly forwardedOutsideJurisdictions: readonly string[];
};

const ANONYMOUS_WRITE_IN_RE =
  /^(?:write[\s-]*ins?(?:\s+votes?|\s+totals?)?|scattering|unresolved\s+write[\s-]*in)(?:\s*[:-]?\s*\d+)?$/iu;
const FORWARDING_PARAGRAPH_RE =
  /\b(?:votes?\s+(?:are\s+)?forwarded\s+to|forwarded\s+to\s+(?:the\s+)?(?:controlling|other)\s+count(?:y|ies)|abstract\s+forwarded)\b/iu;

/**
 * Parses a Jasper County Board of Supervisors signed canvass resolution (25-147 `county_local`
 * or 25-148 `multi_jurisdiction`).
 * - Preserves explicit `*` write-in winner markers and NEVER promotes anonymous write-in totals.
 * - Handles supplemental continuation lines (Lambs Grove / Valeria councils).
 * - Excludes forwarding paragraphs so votes forwarded to outside counties never certify winners.
 */
export function parseIaJasperResolutionCertificate(
  text: string,
  opts: {
    readonly scope: IaResolutionScope;
    readonly resolutionNumber: string | null;
    readonly certifiedOn: string;
    readonly electionDate: string;
    readonly sourceUrl: string;
  },
): IaParsedResolutionCertificate {
  const rawLines = text.split(/\r?\n/u);
  const winners: IaCertifiedWinnerLine[] = [];
  const forwardedOutsideJurisdictions: string[] = [];

  let inForwardingSection = false;
  let lastOffice: string | null = null;
  const ordinalByOffice = new Map<string, number>();

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    const line = (rawLines[i] ?? '').replace(/\s+/gu, ' ').trim();
    if (line === '' || looksPersonal(line)) continue;

    if (FORWARDING_PARAGRAPH_RE.test(line)) {
      inForwardingSection = true;
      forwardedOutsideJurisdictions.push(line);
      continue;
    }

    // Resume parsing if an explicit supplemental winner section appears after forwarding
    if (/^(?:supplemental|continued)\s*:/iu.test(line)) {
      inForwardingSection = false;
    }
    if (inForwardingSection) {
      forwardedOutsideJurisdictions.push(line);
      continue;
    }

    const supplementalMatch = /^(?:supplemental|continued)\s*:\s*(.+)$/iu.exec(line);
    const supplementalContinuation = supplementalMatch !== null;
    const content = (supplementalMatch?.[1] ?? line).trim();

    // Format A: `Office Title : Winner Name [*], Winner Two` or `Office Title - Winner Name*`
    let officePart: string | null = null;
    let namesPart: string | null = null;

    const colonIdx = content.indexOf(':');
    if (colonIdx > 0) {
      const left = content.slice(0, colonIdx).trim();
      const right = content.slice(colonIdx + 1).trim();
      if (
        left !== '' &&
        right !== '' &&
        !/^(?:resolution|whereas|therefore|note|date)$/iu.test(left)
      ) {
        officePart = left;
        namesPart = right;
      }
    } else if (supplementalContinuation && lastOffice !== null) {
      officePart = lastOffice;
      namesPart = content;
    } else if (IA_OFFICE_HEADER_RE.test(content) && !content.includes(',')) {
      lastOffice = content;
      continue;
    } else if (lastOffice !== null && /^(?:elected\s*[-–]\s*)?[*]?[A-Z]/u.test(content)) {
      officePart = lastOffice;
      namesPart = content.replace(/^elected\s*[-–]\s*/iu, '').trim();
    }

    if (officePart === null || namesPart === null) continue;
    lastOffice = officePart;
    const canonical = canonicalizeIaJasperOfficeKey(officePart);

    const rawWinners = namesPart
      .split(/\s*[;,]\s*/u)
      .map((s) => s.trim())
      .filter((s) => s !== '');

    for (const rawWinner of rawWinners) {
      const hasStar = rawWinner.startsWith('*') || rawWinner.endsWith('*');
      const cleanedName = rawWinner.replace(/^\*+|\*+$/gu, '').trim();
      if (cleanedName === '' || looksPersonal(cleanedName)) continue;
      // Never promote an anonymous write-in vote total!
      if (ANONYMOUS_WRITE_IN_RE.test(cleanedName)) continue;

      const prevOrd = ordinalByOffice.get(canonical.key) ?? 0;
      const nextOrd = prevOrd + 1;
      ordinalByOffice.set(canonical.key, nextOrd);

      winners.push({
        scope: opts.scope,
        resolutionNumber: opts.resolutionNumber,
        certifiedOn: opts.certifiedOn,
        electionDate: opts.electionDate,
        sourceUrl: opts.sourceUrl,
        ocrLine: lineNo,
        certOffice: officePart,
        officeKey: canonical.key,
        electedOrdinal: nextOrd,
        winnerName: cleanedName,
        normalizedWinner: normalizeIaPersonLabel(cleanedName),
        writeIn: hasStar,
        printedWriteInMarker: hasStar,
        printedTermYears: canonical.printedTermYears,
        isVacancy: canonical.isVacancy,
        spellingReviewNote: canonical.spellingReviewNote,
        supplementalContinuation,
      });
    }
  }

  return {
    scope: opts.scope,
    resolutionNumber: opts.resolutionNumber,
    certifiedOn: opts.certifiedOn,
    electionDate: opts.electionDate,
    sourceUrl: opts.sourceUrl,
    winners,
    forwardedOutsideJurisdictions,
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Contest & Dual-Scope Certificate Reconciliation, Deduplication, and Work-Order Gate

export type IaCertifiedDisposition = 'full_label' | 'write_in_elected' | 'needs_identity_review';

export type IaReconciledWinner = {
  readonly contestNo: number;
  readonly baseSlug: string | null;
  readonly officeKey: string;
  readonly certOffice: string;
  readonly scope: IaResolutionScope;
  readonly certifiedOn: string;
  readonly electionDate: string;
  readonly electedOrdinal: number;
  readonly winnerName: string;
  readonly normalizedWinner: string;
  readonly writeIn: boolean;
  readonly printedWriteInMarker: boolean;
  readonly disposition: IaCertifiedDisposition;
  readonly matchedListOrdinal: number | null;
  readonly spellingReviewNote: string | null;
  /** Historical certified winners require qualification/acceptance/roster before seating. */
  readonly requiresQualificationOrRoster: true;
  readonly currentHolderCredit: false;
};

export type IaContestWorkOrderStatus =
  'closed_certified' | 'open_pending_resolution' | 'reopened_correction';

export type IaReconciledContest = {
  readonly contestNo: number;
  readonly baseSlug: string | null;
  readonly listingOffice: string;
  readonly officeKey: string;
  readonly listingStatus: IaListingStatus;
  readonly printedVoteLimit: number | null;
  readonly candidatesListed: number;
  readonly scope: IaResolutionScope | null;
  readonly workOrderStatus: IaContestWorkOrderStatus;
  readonly winners: readonly IaReconciledWinner[];
  readonly electedSameLabel: number;
  readonly electedOtherLabel: number;
  readonly electedExplicitWriteIn: number;
};

export type IaJasperReconciliationReport = {
  readonly contestCount: number;
  readonly distinctBaseOfficeCount: number;
  readonly certifiedWinnerCount: number;
  readonly countyLocalWinnerCount: number;
  readonly multiJurisdictionWinnerCount: number;
  readonly fullLabelCount: number;
  readonly explicitWriteInCount: number;
  readonly identityReviewCount: number;
  readonly noCandidateContestCount: number;
  readonly noCandidateWriteInWinnerCount: number;
  readonly underfilledContestCount: number;
  readonly underfilledWriteInWinnerCount: number;
  readonly deduplicatedCrossJurisdictionCount: number;
  readonly openWorkOrderCount: number;
  readonly reopenedCorrectionCount: number;
  readonly contests: readonly IaReconciledContest[];
  readonly winners: readonly IaReconciledWinner[];
  /** No certified historical result can grant current holder credit without qualification/roster. */
  readonly currentHolderCredit: 0;
};

/**
 * Reconciles Jasper County's candidate listing against both official resolution scopes
 * (`county_local` and `multi_jurisdiction`) and any superseding correction certificates:
 * - Recovers named `*` write-in winners in no-candidate and underfilled contests.
 * - Keeps label differences on `needs_identity_review` (never auto-merged).
 * - Deduplicates identical winners across jurisdictions by `(electionDate, officeKey, normalizedWinner)`.
 * - Keeps unresolved school / no-filer / underfilled work orders open and reopens contests when
 *   corrections arrive.
 */
export function reconcileIaJasperContests(params: {
  readonly listingContests: readonly IaJasperListingContest[];
  readonly certificates: readonly IaParsedResolutionCertificate[];
  readonly correctedOfficeKeys?: ReadonlySet<string>;
}): IaJasperReconciliationReport {
  const correctedKeys = params.correctedOfficeKeys ?? new Set<string>();

  // Deduplicate certified winner lines across jurisdictions by (electionDate, officeKey, normalizedWinner)
  const dedupSeen = new Set<string>();
  const winnersByOfficeKey = new Map<string, IaCertifiedWinnerLine[]>();
  let deduplicatedCrossJurisdictionCount = 0;

  for (const cert of params.certificates) {
    for (const w of cert.winners) {
      const dedupKey = `${w.electionDate}|${w.officeKey}|${w.normalizedWinner}`;
      if (dedupSeen.has(dedupKey)) {
        deduplicatedCrossJurisdictionCount += 1;
        continue;
      }
      dedupSeen.add(dedupKey);
      const list = winnersByOfficeKey.get(w.officeKey);
      if (list === undefined) winnersByOfficeKey.set(w.officeKey, [w]);
      else list.push(w);
    }
  }

  const contests: IaReconciledContest[] = [];
  const allWinners: IaReconciledWinner[] = [];
  const distinctBaseSlugs = new Set<string>();

  let countyLocalWinnerCount = 0;
  let multiJurisdictionWinnerCount = 0;
  let fullLabelCount = 0;
  let explicitWriteInCount = 0;
  let identityReviewCount = 0;
  let noCandidateContestCount = 0;
  let noCandidateWriteInWinnerCount = 0;
  let underfilledContestCount = 0;
  let underfilledWriteInWinnerCount = 0;
  let openWorkOrderCount = 0;
  let reopenedCorrectionCount = 0;

  for (const listing of params.listingContests) {
    if (listing.baseSlug !== null) distinctBaseSlugs.add(listing.baseSlug);
    if (listing.listingStatus === 'explicit_none_filed') noCandidateContestCount += 1;
    if (listing.listingStatus === 'underfilled') underfilledContestCount += 1;

    const certWinners = winnersByOfficeKey.get(listing.officeKey) ?? [];
    const reconciledWinners: IaReconciledWinner[] = [];
    let electedSameLabel = 0;
    let electedOtherLabel = 0;
    let electedExplicitWriteIn = 0;

    for (const cw of certWinners) {
      if (cw.scope === 'county_local') countyLocalWinnerCount += 1;
      else multiJurisdictionWinnerCount += 1;

      const listMatch = listing.candidates.find((c) => c.normalizedLabel === cw.normalizedWinner);
      let disposition: IaCertifiedDisposition;
      if (cw.writeIn) {
        disposition = 'write_in_elected';
        electedExplicitWriteIn += 1;
        explicitWriteInCount += 1;
        if (listing.listingStatus === 'explicit_none_filed') noCandidateWriteInWinnerCount += 1;
        if (listing.listingStatus === 'underfilled') underfilledWriteInWinnerCount += 1;
      } else if (listMatch !== undefined) {
        disposition = 'full_label';
        electedSameLabel += 1;
        fullLabelCount += 1;
      } else {
        disposition = 'needs_identity_review';
        electedOtherLabel += 1;
        identityReviewCount += 1;
      }

      const rw: IaReconciledWinner = {
        contestNo: listing.contestNo,
        baseSlug: listing.baseSlug,
        officeKey: listing.officeKey,
        certOffice: cw.certOffice,
        scope: cw.scope,
        certifiedOn: cw.certifiedOn,
        electionDate: cw.electionDate,
        electedOrdinal: cw.electedOrdinal,
        winnerName: cw.winnerName,
        normalizedWinner: cw.normalizedWinner,
        writeIn: cw.writeIn,
        printedWriteInMarker: cw.printedWriteInMarker,
        disposition,
        matchedListOrdinal: listMatch?.listOrdinal ?? null,
        spellingReviewNote: cw.spellingReviewNote,
        requiresQualificationOrRoster: true,
        currentHolderCredit: false,
      };
      reconciledWinners.push(rw);
      allWinners.push(rw);
    }

    let workOrderStatus: IaContestWorkOrderStatus;
    if (correctedKeys.has(listing.officeKey)) {
      workOrderStatus = 'reopened_correction';
      reopenedCorrectionCount += 1;
    } else if (
      reconciledWinners.length === 0 ||
      (listing.printedVoteLimit !== null && reconciledWinners.length < listing.printedVoteLimit)
    ) {
      workOrderStatus = 'open_pending_resolution';
      openWorkOrderCount += 1;
    } else {
      workOrderStatus = 'closed_certified';
    }

    contests.push({
      contestNo: listing.contestNo,
      baseSlug: listing.baseSlug,
      listingOffice: listing.listingOffice,
      officeKey: listing.officeKey,
      listingStatus: listing.listingStatus,
      printedVoteLimit: listing.printedVoteLimit,
      candidatesListed: listing.candidates.length,
      scope: certWinners[0]?.scope ?? null,
      workOrderStatus,
      winners: reconciledWinners,
      electedSameLabel,
      electedOtherLabel,
      electedExplicitWriteIn,
    });
  }

  return {
    contestCount: contests.length,
    distinctBaseOfficeCount: distinctBaseSlugs.size,
    certifiedWinnerCount: allWinners.length,
    countyLocalWinnerCount,
    multiJurisdictionWinnerCount,
    fullLabelCount,
    explicitWriteInCount,
    identityReviewCount,
    noCandidateContestCount,
    noCandidateWriteInWinnerCount,
    underfilledContestCount,
    underfilledWriteInWinnerCount,
    deduplicatedCrossJurisdictionCount,
    openWorkOrderCount,
    reopenedCorrectionCount,
    contests,
    winners: allWinners,
    currentHolderCredit: 0,
  };
}

/**
 * Converts reconciled Jasper certified contests into canonical `ContestTally` objects for
 * downstream state-results verification (holding winners on contests requiring identity review
 * or still open/reopened).
 */
export function iaJasperCertificatesToTallies(
  report: IaJasperReconciliationReport,
  opts: { readonly sourceId?: string; readonly electionLabel?: string } = {},
): readonly ContestTally[] {
  const sourceId = opts.sourceId ?? 'ia-jasper-resolutions';
  const tallies: ContestTally[] = [];

  for (const contest of report.contests) {
    if (contest.winners.length === 0) continue;
    const acc = new ContestAccumulator(contest.listingOffice, {
      districtText: null,
      partyText: null,
      electionLabel: opts.electionLabel ?? '2025 City-School Election',
    });
    for (const w of contest.winners) {
      acc.add({
        choice: w.winnerName,
        namedWriteIn: w.writeIn ? w.winnerName : null,
        partyText: null,
        votes: 1,
        place: 'Jasper County',
        magnitude: contest.printedVoteLimit,
      });
    }
    const tally = acc.tally(sourceId, 'Jasper County');
    const hold = contest.electedOtherLabel > 0 || contest.workOrderStatus !== 'closed_certified';
    tallies.push(hold ? { ...tally, holdWinner: true } : tally);
  }

  return sortTallies(tallies);
}
