// Maine municipal ward positions (Biddeford under Maine 21-A § 501 city-by-city charter rule)
// and Massachusetts early town-clerk filing windows (Lynnfield and Chester 2027 municipal cycles)
// (CR-18).
//
// Guards:
// - Biddeford ME: 14 elected ward positions (Wards 1-7 Warden + Ward Clerk) are city-charter
//   specific under 21-A M.R.S. § 501 and are NEVER extrapolated to Maine towns. Blank nomination
//   logs + write-in ballot lines emit ZERO seated holders unless explicit named write-in
//   acceptance, oath, or later appointment is present.
// - Lynnfield MA: current officeholders listed on the clerk's "Running for Office" page are
//   strictly `kind: 'incumbent_service'` and NEVER enter `candidateFilings` without an explicit
//   filing record.
// - Chester MA: preserves 2-year vs 3-year Water Commissioner terms separately, 2 Library Trustee
//   openings, and Electric Light Commissioner; trailing `*` marks `compensationSignal: 'paid_unspecified'`
//   without inventing a dollar rate.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['me-biddeford-wards', 'ma-early-clerk-windows'] as const;

export const BIDDEFORD_ELECTION_NOTICE_URL =
  'https://www.biddefordmaine.org/DocumentCenter/View/14502/City-of-Biddeford-Notice-of-Municipal-Election---November-4-2025';
export const BIDDEFORD_DIRECTORY_URL = 'https://www.biddefordmaine.org/Directory.aspx';
export const LYNNFIELD_RUNNING_URL =
  'https://www.lynnfieldma.gov/280/Running-for-Office-in-Lynnfield';
export const CHESTER_ELECTIONS_URL = 'https://townofchester.net/2026/12/2027-elections/';

export const ME_BIDDEFORD_WARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ME',
  name: 'Biddeford Elected Wardens, Ward Clerks, Mayor, and City Council — Maine',
  publisher: 'City of Biddeford, Maine City Clerk',
  url: BIDDEFORD_ELECTION_NOTICE_URL,
  hosts: ['www.biddefordmaine.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termYears', 'selection'],
  notes:
    'City-charter elected ward positions (Wards 1-7 Warden and Ward Clerk) under Maine 21-A § 501, separated from Mayor (2-year term) and 9-member City Council. Never extrapolates elected wardens/clerks to Maine towns and requires explicit write-in acceptance, oath, or appointment before seating any write-in line.',
};

export const MA_EARLY_CLERK_WINDOWS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MA',
  name: 'Massachusetts Early Municipal Clerk Filing Windows — Lynnfield & Chester',
  publisher: 'Town Clerks of Lynnfield and Chester, Massachusetts',
  url: LYNNFIELD_RUNNING_URL,
  hosts: ['www.lynnfieldma.gov', 'townofchester.net'],
  form: 'html',
  cadence: 'daily',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termYears', 'electionYears'],
  notes:
    'Tracks early municipal clerk notices for Lynnfield (April 13, 2027) and Chester (May 1, 2027). Strictly separates current officeholders (`incumbent_service`) from actual candidate filings (`candidate_filing`), preserves distinct partial vs full term openings, and records trailing `*` as paid_unspecified without inventing dollar amounts.',
};

const MAX_HTML_BYTES = 2_000_000;
const SEP = ' … ';
const BIDDEFORD_WARDS = [1, 2, 3, 4, 5, 6, 7] as const;

// ---------------------------------------------------------------------------
// Biddeford, Maine — 14 elected ward positions + Mayor + 9-member Council
// ---------------------------------------------------------------------------

export type BiddefordWardRole = 'Warden' | 'Ward Clerk';

export type WriteInSeatingEvidence = {
  readonly ward: number;
  readonly role: BiddefordWardRole;
  readonly candidateName: string;
  readonly kind:
    | 'write_in_acceptance'
    | 'oath'
    | 'appointment'
    | 'ballot_write_in_line'
    | 'blank_nomination_log';
  readonly evidenceDate: string | null;
};

/**
 * Guard: returns true ONLY when explicit named write-in acceptance, oath, or later appointment
 * is provided with a valid person name. Blank nomination logs and ballot write-in lines NEVER
 * seat a holder.
 */
export function requireWriteInAcceptance(
  evidence: WriteInSeatingEvidence | null | undefined,
): boolean {
  if (evidence === null || evidence === undefined) return false;
  if (
    evidence.kind !== 'write_in_acceptance' &&
    evidence.kind !== 'oath' &&
    evidence.kind !== 'appointment'
  ) {
    return false;
  }
  return holderName(evidence.candidateName) !== null;
}

export type BiddefordWardPosition = {
  readonly ward: number;
  readonly role: BiddefordWardRole;
  readonly seatLabel: string;
  readonly authorityKey: string;
  readonly holder: HolderName | null;
  readonly seatStatus: 'seated' | 'unseated_write_in';
  readonly seatedBy:
    'printed_ballot_winner' | 'write_in_acceptance' | 'oath' | 'appointment' | null;
  readonly oathDate: string | null;
};

export type BiddefordMayorInput = {
  readonly holderName: string;
  readonly swornOn: string;
  readonly termYears?: number;
};

export type BiddefordCouncilMemberInput = {
  readonly seat: string;
  readonly holderName: string;
  readonly replacedAfterResignation?: boolean;
  readonly resignationDate?: string | null;
  readonly oathDate?: string | null;
};

export type BiddefordCouncilSeatRecord = {
  readonly seat: string;
  readonly holder: HolderName;
  readonly replacedAfterResignation: boolean;
  readonly resignationDate: string | null;
  /** Never fabricated when only a later municipal directory supports service. */
  readonly oathDate: string | null;
};

export type BiddefordNoticeInput = {
  readonly municipality: string;
  readonly municipalityKind: 'city' | 'town';
  readonly charterCitation?: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  /** Printed candidate names on the nomination log or ballots (usually empty for wardens/clerks). */
  readonly printedWardCandidates?: readonly {
    readonly ward: number;
    readonly role: BiddefordWardRole;
    readonly candidateName: string | null;
    readonly writeInOnly?: boolean;
  }[];
  /** Explicit post-election write-in acceptance, oath, or appointment records. */
  readonly writeInEvidence?: readonly WriteInSeatingEvidence[];
  readonly mayor?: BiddefordMayorInput | null;
  readonly councilMembers?: readonly BiddefordCouncilMemberInput[];
};

export type BiddefordNoticeParseResult =
  | {
      readonly ok: false;
      readonly reason: 'town_not_elected_under_me_21a_501';
      readonly municipality: string;
      readonly extrapolateToTowns: false;
    }
  | {
      readonly ok: true;
      readonly municipality: string;
      readonly municipalityKind: 'city';
      readonly statuteCitation: '21-A M.R.S. § 501';
      readonly extrapolateToTowns: false;
      readonly electionDate: string;
      readonly wardPositions: readonly BiddefordWardPosition[];
      readonly seatedWardHoldersCount: number;
      readonly mayor: {
        readonly holder: HolderName;
        readonly termStart: string;
        readonly termYears: number;
      } | null;
      readonly councilMembers: readonly BiddefordCouncilSeatRecord[];
      readonly rows: readonly DirectoryRow[];
      readonly droppedContact: number;
    };

/**
 * Parses Biddeford's municipal election notice, sample ballots, closing nomination log, and
 * optional mayor/council directory records:
 * - Enforces Maine 21-A § 501 city-by-city rule (refuses extrapolation to towns).
 * - Models all 14 elected ward positions (Wards 1-7 Warden + Ward Clerk).
 * - Blank nomination logs and write-in lines produce ZERO seated holders unless explicit named
 *   write-in acceptance, oath, or later appointment passes `requireWriteInAcceptance`.
 * - Separates Mayor (2-year term, sworn Dec 2, 2025) and 9-member City Council (preserving Ward 4
 *   replacement from directory without fabricating an oath date).
 */
export function parseBiddefordWardElectionNotice(
  input: BiddefordNoticeInput,
): BiddefordNoticeParseResult {
  if (input.municipalityKind !== 'city') {
    return {
      ok: false,
      reason: 'town_not_elected_under_me_21a_501',
      municipality: words(input.municipality),
      extrapolateToTowns: false,
    };
  }

  const evidenceBySlot = new Map<string, WriteInSeatingEvidence>();
  for (const ev of input.writeInEvidence ?? []) {
    if (requireWriteInAcceptance(ev)) {
      evidenceBySlot.set(`${String(ev.ward)}:${ev.role}`, ev);
    }
  }

  const printedBySlot = new Map<string, HolderName>();
  for (const entry of input.printedWardCandidates ?? []) {
    if (entry.writeInOnly === true) continue;
    if (entry.candidateName === null || words(entry.candidateName) === '') continue;
    const parsed = holderName(entry.candidateName);
    if (parsed !== null) {
      printedBySlot.set(`${String(entry.ward)}:${entry.role}`, parsed);
    }
  }

  const wardPositions: BiddefordWardPosition[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const ward of BIDDEFORD_WARDS) {
    for (const role of ['Warden', 'Ward Clerk'] as const) {
      const slotKey = `${String(ward)}:${role}`;
      const seatLabel = `Ward ${String(ward)} ${role}`;
      const authorityKey = `me-biddeford|ward-${String(ward)}|${role === 'Warden' ? 'warden' : 'ward-clerk'}`;
      const ev = evidenceBySlot.get(slotKey);
      const printed = printedBySlot.get(slotKey);

      let holder: HolderName | null = null;
      let seatedBy: BiddefordWardPosition['seatedBy'] = null;
      let oathDate: string | null = null;

      if (ev !== undefined) {
        const parsed = holderName(ev.candidateName);
        if (parsed !== null) {
          holder = parsed;
          seatedBy =
            ev.kind === 'write_in_acceptance' || ev.kind === 'oath' || ev.kind === 'appointment'
              ? ev.kind
              : null;
          oathDate = ev.kind === 'oath' ? ev.evidenceDate : null;
        }
      } else if (printed !== undefined) {
        holder = printed;
        seatedBy = 'printed_ballot_winner';
      }

      const pos: BiddefordWardPosition = {
        ward,
        role,
        seatLabel,
        authorityKey,
        holder,
        seatStatus: holder !== null ? 'seated' : 'unseated_write_in',
        seatedBy,
        oathDate,
      };
      wardPositions.push(pos);

      rawRows.push(
        directoryRow({
          directory: ME_BIDDEFORD_WARDS.key,
          unit: {
            state: 'ME',
            kind: 'city',
            name: words(input.municipality),
            county: 'York',
          },
          officeTitle: role,
          bodyName: 'Biddeford Ward Election Officials',
          seat: `Ward ${String(ward)}`,
          holder,
          termStart: oathDate,
          selection: 'elected',
          sourceUrl: input.sourceUrl,
          quote: [
            words(input.municipality),
            seatLabel,
            input.electionDate,
            holder !== null ? holder.full : 'Write-in only (no seated holder)',
          ].join(SEP),
          readOn: input.readOn,
        }),
      );
    }
  }

  let mayorRecord: {
    readonly holder: HolderName;
    readonly termStart: string;
    readonly termYears: number;
  } | null = null;
  if (input.mayor !== undefined && input.mayor !== null) {
    const parsedMayor = holderName(input.mayor.holderName);
    if (parsedMayor !== null) {
      const termYears = input.mayor.termYears ?? 2;
      mayorRecord = {
        holder: parsedMayor,
        termStart: input.mayor.swornOn,
        termYears,
      };
      rawRows.push(
        directoryRow({
          directory: ME_BIDDEFORD_WARDS.key,
          unit: {
            state: 'ME',
            kind: 'city',
            name: words(input.municipality),
            county: 'York',
          },
          officeTitle: 'Mayor',
          bodyName: null,
          seat: 'Citywide',
          holder: parsedMayor,
          termStart: input.mayor.swornOn,
          termYears,
          selection: 'elected',
          sourceUrl: input.sourceUrl,
          quote: [
            words(input.municipality),
            'Mayor',
            parsedMayor.full,
            `Sworn ${input.mayor.swornOn}`,
            `${String(termYears)}-year term`,
          ].join(SEP),
          readOn: input.readOn,
        }),
      );
    }
  }

  const councilMembers: BiddefordCouncilSeatRecord[] = [];
  for (const member of input.councilMembers ?? []) {
    const parsed = holderName(member.holderName);
    if (parsed === null) continue;
    const seat = words(member.seat);
    // Preserve Ward 4 replacement from directory strictly without fabricating an oath date.
    const oathDate = member.oathDate ?? null;
    councilMembers.push({
      seat,
      holder: parsed,
      replacedAfterResignation: member.replacedAfterResignation === true,
      resignationDate: member.resignationDate ?? null,
      oathDate,
    });
    rawRows.push(
      directoryRow({
        directory: ME_BIDDEFORD_WARDS.key,
        unit: {
          state: 'ME',
          kind: 'city',
          name: words(input.municipality),
          county: 'York',
        },
        officeTitle: 'City Councilor',
        bodyName: 'Biddeford City Council',
        seat,
        holder: parsed,
        termStart: oathDate,
        bodySize: 9,
        selection: 'elected',
        sourceUrl: input.sourceUrl,
        quote: [
          words(input.municipality),
          'City Council',
          seat,
          parsed.full,
          ...(member.replacedAfterResignation ? ['Replacement following resignation'] : []),
        ].join(SEP),
        readOn: input.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    ok: true,
    municipality: words(input.municipality),
    municipalityKind: 'city',
    statuteCitation: '21-A M.R.S. § 501',
    extrapolateToTowns: false,
    electionDate: input.electionDate,
    wardPositions,
    seatedWardHoldersCount: wardPositions.filter((p) => p.holder !== null).length,
    mayor: mayorRecord,
    councilMembers,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// Massachusetts early clerk windows — Lynnfield & Chester 2027 notices
// ---------------------------------------------------------------------------

export type MaCompensationSignal = 'paid_unspecified' | 'unspecified';

export type MaClerkCalendar = {
  readonly electionDate: string | null;
  readonly papersOpenAt: string | null;
  readonly signaturesRequired: number | null;
  readonly submissionsDueAt: string | null;
  readonly objectionsWithdrawalsDueAt: string | null;
};

export type MaIncumbentServiceEntry = {
  readonly kind: 'incumbent_service';
  readonly candidacyStatus: 'unknown';
  readonly officeTitle: string;
  readonly termYears: number | null;
  readonly holder: HolderName;
  readonly needsBodyLevelReview: boolean;
  readonly compensationSignal: MaCompensationSignal;
  readonly compensationAmount: null;
};

export type MaCandidateFilingEntry = {
  readonly kind: 'candidate_filing';
  readonly officeTitle: string;
  readonly termYears: number | null;
  readonly candidate: HolderName;
  readonly filedDate: string | null;
  readonly filingEvent: 'papers_issued' | 'papers_returned' | 'certified';
};

export type MaClerkOpeningEntry = {
  readonly trackKey: string;
  readonly officeTitle: string;
  readonly openSeats: number;
  readonly termYears: number | null;
  readonly compensationSignal: MaCompensationSignal;
  readonly compensationAmount: null;
  readonly needsBodyLevelReview: boolean;
};

export type ParseMaEarlyClerkMeta = {
  readonly town: string;
  readonly county?: string | null;
  readonly cycleYear: number;
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type MaEarlyClerkParseResult = {
  readonly town: string;
  readonly cycleYear: number;
  readonly calendar: MaClerkCalendar;
  /** Current officeholders printed on a clerk notice — NEVER promoted to candidate filings. */
  readonly incumbentService: readonly MaIncumbentServiceEntry[];
  /** Explicit candidate filings only (empty unless explicit filing records are printed). */
  readonly candidateFilings: readonly MaCandidateFilingEntry[];
  /** Distinct seat openings keeping different term lengths (e.g. 2-yr vs 3-yr) separate. */
  readonly openings: readonly MaClerkOpeningEntry[];
  readonly totalOpenPositions: number;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

const MA_MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const BODY_LEVEL_REVIEW_RE = /\b(?:assessors?|library\s+trustees?|planning\s+board)\b/iu;

function parseMaDate(text: string, defaultYear: number): string | null {
  const m =
    /\b(january|jan\.?|february|feb\.?|march|mar\.?|april|apr\.?|may|june|jun\.?|july|jul\.?|august|aug\.?|september|sept?\.?|october|oct\.?|november|nov\.?|december|dec\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/iu.exec(
      text,
    );
  if (!m?.[1] || !m[2]) return null;
  const key = m[1].toLowerCase().replace(/\.$/u, '');
  const mm = MA_MONTHS[key];
  if (mm === undefined) return null;
  const yyyy = m[3] ?? String(defaultYear);
  const dd = m[2].padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function parseMaTime24(text: string): string | null {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(text);
  if (!m?.[1] || !m[3]) return null;
  let hh = Number(m[1]);
  const mm = m[2] ?? '00';
  const ampm = m[3].toLowerCase().replace(/\./gu, '');
  if (ampm === 'pm' && hh < 12) hh += 12;
  if (ampm === 'am' && hh === 12) hh = 0;
  return `${String(hh).padStart(2, '0')}:${mm}:00`;
}

function extractCalendarFromText(text: string, cycleYear: number): MaClerkCalendar {
  // Preserve "a.m." and "p.m." periods when scanning to the end of a sentence.
  const sentenceTail = '(?:[ap]\\.m\\.|[^.!?\\n])+';

  const electionSentence =
    new RegExp(
      `(?:annual\\s+town\\s+election|town\\s+election|election\\s+(?:date|will\\s+be\\s+held))${sentenceTail}`,
      'iu',
    ).exec(text)?.[0] ?? '';
  const electionDate = parseMaDate(electionSentence, cycleYear);

  const openSentence =
    new RegExp(
      `(?:nomination\\s+papers?\\s+(?:will\\s+be\\s+)?(?:available|open)|papers?\\s+available)${sentenceTail}`,
      'iu',
    ).exec(text)?.[0] ?? '';
  const openDay = parseMaDate(openSentence, cycleYear);
  const openTime = parseMaTime24(openSentence);
  const papersOpenAt =
    openDay !== null ? (openTime !== null ? `${openDay}T${openTime}` : openDay) : null;

  const sigMatch = /\b(\d{1,4})\s+(?:valid\s+|certified\s+)?signatures?\b/iu.exec(text);
  const signaturesRequired = sigMatch?.[1] ? Number(sigMatch[1]) : null;

  const submitSentence =
    new RegExp(
      `(?:submission|return|submit|papers?\\s+(?:are\\s+)?due|last\\s+day\\s+to\\s+(?:file|submit|return))${sentenceTail}`,
      'iu',
    ).exec(text)?.[0] ?? '';
  const submitDay = parseMaDate(submitSentence, cycleYear);
  const submitTime = parseMaTime24(submitSentence);
  const submissionsDueAt =
    submitDay !== null ? (submitTime !== null ? `${submitDay}T${submitTime}` : submitDay) : null;

  const objSentence =
    new RegExp(
      `(?:objections?\\s*(?:and|\\/|or)\\s*withdrawals?|withdrawals?\\s*(?:and|\\/|or)\\s*objections?)${sentenceTail}`,
      'iu',
    ).exec(text)?.[0] ?? '';
  const objDay = parseMaDate(objSentence, cycleYear);
  const objTime = parseMaTime24(objSentence);
  const objectionsWithdrawalsDueAt =
    objDay !== null ? (objTime !== null ? `${objDay}T${objTime}` : objDay) : null;

  return {
    electionDate,
    papersOpenAt,
    signaturesRequired,
    submissionsDueAt,
    objectionsWithdrawalsDueAt,
  };
}

function parseTermYears(raw: string): number | null {
  const m = /\b(\d)\s*[-\s]?year/iu.exec(raw);
  if (m?.[1]) return Number(m[1]);
  const wordMap: Readonly<Record<string, number>> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
  };
  const wm = /\b(one|two|three|four|five)\s*[-\s]?year/iu.exec(raw);
  if (wm?.[1]) return wordMap[wm[1].toLowerCase()] ?? null;
  return null;
}

function parseSeatCount(raw: string): number {
  const wordMap: Readonly<Record<string, number>> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
  };
  const leadNum = /^\s*(\d+)\s+(?!year\b)[A-Za-z]/iu.exec(raw);
  if (leadNum?.[1]) return Number(leadNum[1]);
  const leadWord = /^\s*(one|two|three|four|five)\s+(?!year\b)[A-Za-z]/iu.exec(raw);
  if (leadWord?.[1]) return wordMap[leadWord[1].toLowerCase()] ?? 1;
  const parens = /\((\d+)\s*(?:seats?|openings?|positions?|to\s+be\s+elected)\)/iu.exec(raw);
  if (parens?.[1]) return Number(parens[1]);
  const voteFor = /\bvote\s+for\s+(?:not\s+more\s+than\s+)?(\d+)\b/iu.exec(raw);
  if (voteFor?.[1]) return Number(voteFor[1]);
  const dashCount = /[-–—]\s*(\d+)\s+(?:seats?|openings?|positions?)\b/iu.exec(raw);
  if (dashCount?.[1]) return Number(dashCount[1]);
  return 1;
}

function cleanMaOfficeTitle(raw: string): {
  readonly officeTitle: string;
  readonly compensationSignal: MaCompensationSignal;
} {
  const hasAsterisk = /\*/u.test(raw);
  const cleaned = words(
    raw
      .replace(/\*+/gu, '')
      .replace(
        /^\s*(?:\d+|one|two|three|four|five)\s+(?=(?:seat|position|opening|member|select|board|assessor|library|planning|school|water|electric|moderator|constable|clerk|treasurer|trustee|commissioner|finance|housing|park|cemetery|tree|auditor))/iu,
        '',
      )
      .replace(/^\s*(?:seats?|positions?|openings?)\s+(?:on|for)\s+/iu, '')
      .replace(/\(\s*\d+\s*(?:seats?|openings?|positions?|to\s+be\s+elected)\s*\)/giu, '')
      .replace(
        /\(\s*(?:\d|one|two|three|four|five)[-\s]?year(?:\s+(?:term|unexpired\s+term))?\s*\)/giu,
        '',
      )
      .replace(
        /[-–—,:]\s*(?:\d|one|two|three|four|five)[-\s]?year(?:\s+(?:term|unexpired\s+term))?\b.*$/iu,
        '',
      )
      .replace(/[-–—]\s*\d+\s+(?:seats?|openings?|positions?)\b/giu, '')
      .replace(/\bvote\s+for\s+(?:not\s+more\s+than\s+)?\d+\b/giu, '')
      .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/gu, ''),
  );
  return {
    officeTitle: cleaned,
    compensationSignal: hasAsterisk ? 'paid_unspecified' : 'unspecified',
  };
}

function openingTrackKey(officeTitle: string, termYears: number | null): string {
  const slug = officeTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return `${slug}|${termYears !== null ? `${String(termYears)}yr` : 'unspecified'}`;
}

/**
 * Parses Massachusetts early municipal town-clerk notices (Lynnfield and Chester patterns):
 * - Strictly separates current officeholders (`kind: 'incumbent_service'`, `candidacyStatus: 'unknown'`)
 *   from explicit candidate filings (`kind: 'candidate_filing'`). Current officeholders NEVER enter
 *   `candidateFilings` without an explicit filing event.
 * - Preserves distinct term lengths (e.g. 2-year vs 3-year Water Commissioner in Chester) as
 *   separate openings rather than collapsing them.
 * - Parses trailing `*` markers as `compensationSignal: 'paid_unspecified'` with `compensationAmount: null`.
 */
export function parseMaEarlyClerkNotice(
  html: string,
  meta: ParseMaEarlyClerkMeta,
): MaEarlyClerkParseResult {
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const fullText = words($('body').text().replaceAll('\u00a0', ' '));
  const calendar = extractCalendarFromText(fullText, meta.cycleYear);

  const incumbentService: MaIncumbentServiceEntry[] = [];
  const candidateFilings: MaCandidateFilingEntry[] = [];
  const openingsMap = new Map<string, MaClerkOpeningEntry>();

  const upsertOpening = (
    officeTitle: string,
    termYears: number | null,
    openSeats: number,
    compensationSignal: MaCompensationSignal,
  ): void => {
    if (officeTitle === '') return;
    const key = openingTrackKey(officeTitle, termYears);
    const existing = openingsMap.get(key);
    if (existing !== undefined) {
      openingsMap.set(key, {
        ...existing,
        openSeats: existing.openSeats + openSeats,
        compensationSignal:
          existing.compensationSignal === 'paid_unspecified' ||
          compensationSignal === 'paid_unspecified'
            ? 'paid_unspecified'
            : 'unspecified',
      });
    } else {
      openingsMap.set(key, {
        trackKey: key,
        officeTitle,
        openSeats,
        termYears,
        compensationSignal,
        compensationAmount: null,
        needsBodyLevelReview: BODY_LEVEL_REVIEW_RE.test(officeTitle),
      });
    }
  };

  // 1. Parse tables (e.g. Lynnfield "Positions Up for Election" table with Current Holder / Incumbent column,
  //    or explicit "Candidate Filings" / "Nomination Papers Issued/Returned" tables).
  $('table').each((_, table) => {
    const rows = $(table).find('tr').toArray();
    if (rows.length === 0) return;

    const headerCells = $(rows[0])
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const hasHeader =
      $(rows[0]).find('th').length > 0 ||
      headerCells.some((h) =>
        /\b(?:office|position|term|incumbent|current|candidate|filed|papers)\b/iu.test(h),
      );

    const officeIdx = headerCells.findIndex((h) => /\b(?:office|position|board|title)\b/iu.test(h));
    const termIdx = headerCells.findIndex((h) => /\b(?:term|length|years?)\b/iu.test(h));
    const seatsIdx = headerCells.findIndex((h) =>
      /\b(?:seats?|openings?|vacancies|number)\b/iu.test(h),
    );
    const incumbentIdx = headerCells.findIndex((h) =>
      /\b(?:incumbent|current\s+(?:holder|member|official|officeholder)|held\s+by|currently\s+held)\b/iu.test(
        h,
      ),
    );
    const candidateIdx = headerCells.findIndex(
      (h) =>
        /\b(?:candidate|nominee|filed\s+by|applicant)\b/iu.test(h) &&
        !/incumbent|current/iu.test(h),
    );
    const filingDateIdx = headerCells.findIndex((h) =>
      /\b(?:filed|returned|issued|certified|date)\b/iu.test(h),
    );

    const dataRows = hasHeader ? rows.slice(1) : rows;
    for (const tr of dataRows) {
      const cells = $(tr)
        .find('td, th')
        .toArray()
        .map((c) => words($(c).text().replaceAll('\u00a0', ' ')));
      if (cells.length === 0 || cells.every((c) => c === '')) continue;

      const rawOfficeCell = cells[officeIdx >= 0 ? officeIdx : 0] ?? '';
      if (rawOfficeCell === '') continue;
      const termSource =
        termIdx >= 0 && cells[termIdx] ? `${rawOfficeCell} ${cells[termIdx]}` : rawOfficeCell;
      const termYears = parseTermYears(termSource);
      const { officeTitle, compensationSignal } = cleanMaOfficeTitle(rawOfficeCell);
      if (officeTitle === '') continue;

      if (candidateIdx >= 0) {
        // Explicit candidate filing table ONLY.
        const rawCand = cells[candidateIdx] ?? '';
        const cand = holderName(rawCand);
        if (cand !== null) {
          const filedRaw = filingDateIdx >= 0 ? (cells[filingDateIdx] ?? '') : '';
          const filedDate = parseMaDate(filedRaw, meta.cycleYear);
          const filingEvent: MaCandidateFilingEntry['filingEvent'] = /certif/iu.test(
            headerCells.join(' '),
          )
            ? 'certified'
            : /return/iu.test(headerCells.join(' '))
              ? 'papers_returned'
              : 'papers_issued';
          candidateFilings.push({
            kind: 'candidate_filing',
            officeTitle,
            termYears,
            candidate: cand,
            filedDate,
            filingEvent,
          });
        }
        continue;
      }

      if (incumbentIdx >= 0) {
        const rawIncumbent = cells[incumbentIdx] ?? '';
        const names = rawIncumbent
          .split(/[,;\n]|(?:\s+and\s+)/iu)
          .map((n) => words(n))
          .filter((n) => n !== '');
        let added = 0;
        for (const nameStr of names) {
          const holder = holderName(nameStr);
          if (holder !== null) {
            incumbentService.push({
              kind: 'incumbent_service',
              candidacyStatus: 'unknown',
              officeTitle,
              termYears,
              holder,
              needsBodyLevelReview: BODY_LEVEL_REVIEW_RE.test(officeTitle),
              compensationSignal,
              compensationAmount: null,
            });
            added += 1;
          }
        }
        const seatCount =
          seatsIdx >= 0 && /^\d+$/u.test(cells[seatsIdx] ?? '')
            ? Number(cells[seatsIdx])
            : Math.max(added, parseSeatCount(rawOfficeCell));
        upsertOpening(officeTitle, termYears, seatCount, compensationSignal);
        continue;
      }

      const seatCount =
        seatsIdx >= 0 && /^\d+$/u.test(cells[seatsIdx] ?? '')
          ? Number(cells[seatsIdx])
          : parseSeatCount(rawOfficeCell);
      upsertOpening(officeTitle, termYears, seatCount, compensationSignal);
    }
  });

  // 2. Parse bulleted / listed office openings outside tables (e.g. Chester notice or Lynnfield list).
  let currentSection: 'openings' | 'incumbents' | 'filings' = 'openings';
  $('h1, h2, h3, h4, li').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if ($(el).closest('table').length > 0) return;
    if (tag === 'li' && $(el).find('li').length > 0) return;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') return;

    if (/^h[1-4]$/u.test(tag)) {
      if (
        /\b(?:candidate\s+filings?|papers?\s+(?:issued|returned)|certified\s+candidates?)\b/iu.test(
          text,
        )
      ) {
        currentSection = 'filings';
      } else if (
        /\b(?:current\s+(?:officeholders?|holders?|incumbents?)|incumbents?)\b/iu.test(text)
      ) {
        currentSection = 'incumbents';
      } else {
        currentSection = 'openings';
      }
      return;
    }

    // Ignore calendar/footnote bullets like "* Indicates paid position" or "50 valid signatures required".
    if (/^\*\s*(?:indicates?|denotes?|paid)/iu.test(text)) return;
    if (
      /\b(?:signatures?\s+required|papers?\s+(?:will\s+be\s+)?available|objections?\s+and\s+withdrawals?|nomination\s+papers?\s+due)\b/iu.test(
        text,
      )
    ) {
      return;
    }

    // Check inline "Office (3-year term) — Current Holder: Name" or "Office: Name (incumbent)".
    const incumbentMatch =
      /^(.+?)\s*(?:[-–—:]\s*(?:current(?:ly)?\s+(?:held\s+by|officeholder|incumbent)|incumbent)\s*[:–—-]?\s*)(.+)$/iu.exec(
        text,
      );
    if (incumbentMatch?.[1] && incumbentMatch[2]) {
      const termYears = parseTermYears(incumbentMatch[1]);
      const { officeTitle, compensationSignal } = cleanMaOfficeTitle(incumbentMatch[1]);
      const holder = holderName(incumbentMatch[2]);
      if (officeTitle !== '' && holder !== null) {
        incumbentService.push({
          kind: 'incumbent_service',
          candidacyStatus: 'unknown',
          officeTitle,
          termYears,
          holder,
          needsBodyLevelReview: BODY_LEVEL_REVIEW_RE.test(officeTitle),
          compensationSignal,
          compensationAmount: null,
        });
        upsertOpening(officeTitle, termYears, 1, compensationSignal);
      }
      return;
    }

    if (currentSection === 'filings') {
      const parts = text.split(/\s*[:–—-]\s*/u);
      if (parts.length >= 2 && parts[0] && parts[1]) {
        const termYears = parseTermYears(parts[0]);
        const { officeTitle } = cleanMaOfficeTitle(parts[0]);
        const cand = holderName(parts[1]);
        if (officeTitle !== '' && cand !== null) {
          candidateFilings.push({
            kind: 'candidate_filing',
            officeTitle,
            termYears,
            candidate: cand,
            filedDate: parseMaDate(text, meta.cycleYear),
            filingEvent: 'papers_returned',
          });
        }
      }
      return;
    }

    // Standard opening list item (e.g. "Water Commissioner* - 2-year term", "2 Library Trustees - 3-year term").
    const termYears = parseTermYears(text);
    const openSeats = parseSeatCount(text);
    const { officeTitle, compensationSignal } = cleanMaOfficeTitle(text);
    if (
      officeTitle !== '' &&
      /\b(?:select|board|assessor|library|planning|school|water|electric|moderator|constable|clerk|treasurer|trustee|commissioner|finance|housing|park|cemetery|tree|auditor|health)\b/iu.test(
        officeTitle,
      )
    ) {
      upsertOpening(officeTitle, termYears, openSeats, compensationSignal);
    }
  });

  const openings = [...openingsMap.values()];
  const totalOpenPositions = openings.reduce((sum, item) => sum + item.openSeats, 0);

  const rawRows: DirectoryRow[] = [];
  for (const inc of incumbentService) {
    rawRows.push(
      directoryRow({
        directory: MA_EARLY_CLERK_WINDOWS.key,
        unit: {
          state: 'MA',
          kind: 'town',
          name: words(meta.town),
          county: meta.county ?? null,
        },
        officeTitle: inc.officeTitle,
        holder: inc.holder,
        termYears: inc.termYears,
        electionYears: [meta.cycleYear],
        sourceUrl: meta.sourceUrl,
        quote: [
          words(meta.town),
          inc.officeTitle,
          `Current holder: ${inc.holder.full}`,
          'Candidacy unknown',
        ].join(SEP),
        readOn: meta.readOn,
      }),
    );
  }
  for (const opening of openings) {
    const hasIncumbentForOpening = incumbentService.some(
      (inc) =>
        inc.officeTitle.toLowerCase() === opening.officeTitle.toLowerCase() &&
        inc.termYears === opening.termYears,
    );
    if (hasIncumbentForOpening) continue;
    rawRows.push(
      directoryRow({
        directory: MA_EARLY_CLERK_WINDOWS.key,
        unit: {
          state: 'MA',
          kind: 'town',
          name: words(meta.town),
          county: meta.county ?? null,
        },
        officeTitle: opening.officeTitle,
        holder: null,
        termYears: opening.termYears,
        electionYears: [meta.cycleYear],
        seatsByYear: { [String(meta.cycleYear)]: opening.openSeats },
        sourceUrl: meta.sourceUrl,
        quote: [
          words(meta.town),
          opening.officeTitle,
          `${String(opening.openSeats)} opening(s)`,
          ...(opening.termYears !== null ? [`${String(opening.termYears)}-year term`] : []),
          ...(opening.compensationSignal === 'paid_unspecified'
            ? ['Paid (amount unspecified)']
            : []),
        ].join(SEP),
        readOn: meta.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    town: words(meta.town),
    cycleYear: meta.cycleYear,
    calendar,
    incumbentService,
    candidateFilings,
    openings,
    totalOpenPositions,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// Live directory readers
// ---------------------------------------------------------------------------

async function fetchTransientHtml(
  ctx: RunContext,
  directory: string,
  state: string,
  url: string,
  allowedHost: string,
): Promise<
  { readonly kind: 'html'; readonly html: string; readonly finalUrl: string } | DirectoryRead
> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state,
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === allowedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return {
    kind: 'html',
    html: new TextDecoder().decode(Buffer.concat(parts)),
    finalUrl: result.finalUrl,
  };
}

function parseBiddefordDirectoryHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
): BiddefordNoticeParseResult {
  const $ = load(html);
  $('script, style, nav, footer').remove();

  let mayor: BiddefordMayorInput | null = null;
  const councilMembers: BiddefordCouncilMemberInput[] = [];
  const writeInEvidence: WriteInSeatingEvidence[] = [];

  $('tr, li').each((_, el) => {
    if (el.tagName.toLowerCase() === 'li' && $(el).find('li').length > 0) return;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') return;

    const mayorMatch =
      /\bmayor\b\s*[:–—-]?\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/iu.exec(text);
    if (mayorMatch?.[1] && mayor === null) {
      const sworn = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text)?.[1] ?? '2025-12-02';
      mayor = { holderName: mayorMatch[1], swornOn: sworn, termYears: 2 };
      return;
    }

    const councilMatch =
      /\b(?:city\s+council(?:or)?|councilor)\s*(?:[-–—,:]\s*)?(Ward\s+[1-7]|At[-\s]?Large(?:\s+\d)?)\s*[:–—-]\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/iu.exec(
        text,
      );
    if (councilMatch?.[1] && councilMatch[2]) {
      councilMembers.push({
        seat: words(councilMatch[1]),
        holderName: words(councilMatch[2]),
        replacedAfterResignation: /\breplacement|resign/iu.test(text),
        oathDate: null,
      });
      return;
    }

    const wardEvidenceMatch =
      /\bWard\s+([1-7])\s+(Warden|Ward\s+Clerk)\s*[:–—-]\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\s*\((accepted|oath|appointed)\)/iu.exec(
        text,
      );
    if (
      wardEvidenceMatch?.[1] &&
      wardEvidenceMatch[2] &&
      wardEvidenceMatch[3] &&
      wardEvidenceMatch[4]
    ) {
      const kindWord = wardEvidenceMatch[4].toLowerCase();
      writeInEvidence.push({
        ward: Number(wardEvidenceMatch[1]),
        role: /clerk/iu.test(wardEvidenceMatch[2]) ? 'Ward Clerk' : 'Warden',
        candidateName: words(wardEvidenceMatch[3]),
        kind:
          kindWord === 'oath'
            ? 'oath'
            : kindWord === 'appointed'
              ? 'appointment'
              : 'write_in_acceptance',
        evidenceDate: /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text)?.[1] ?? null,
      });
    }
  });

  return parseBiddefordWardElectionNotice({
    municipality: 'Biddeford',
    municipalityKind: 'city',
    electionDate: '2025-11-04',
    sourceUrl,
    readOn,
    writeInEvidence,
    mayor,
    councilMembers,
  });
}

/**
 * Live reader for Biddeford, Maine elected wardens, ward clerks, mayor, and city council.
 */
export async function readMeBiddefordWards(
  ctx: RunContext,
  options?: {
    readonly url?: string;
    readonly allowedHost?: string;
  },
): Promise<DirectoryRead> {
  const directory = ME_BIDDEFORD_WARDS.key;
  const url = options?.url ?? BIDDEFORD_DIRECTORY_URL;
  const allowedHost = options?.allowedHost ?? 'www.biddefordmaine.org';

  const fetched = await fetchTransientHtml(ctx, directory, 'ME', url, allowedHost);
  if (fetched.kind !== 'html') return fetched;

  const parsed = parseBiddefordDirectoryHtml(fetched.html, fetched.finalUrl, ctx.today);
  if (!parsed.ok) {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }

  const safeRows = parsed.rows.filter((r) => !rowCarriesContact(r));
  const cleaned = cleanRows(safeRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, parsed.droppedContact + cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export type MaEarlyClerkSourceConfig = {
  readonly town: string;
  readonly county: string;
  readonly cycleYear: number;
  readonly url: string;
  readonly allowedHost: string;
};

export const MA_EARLY_CLERK_CONFIGS: readonly MaEarlyClerkSourceConfig[] = [
  {
    town: 'Lynnfield',
    county: 'Essex',
    cycleYear: 2027,
    url: LYNNFIELD_RUNNING_URL,
    allowedHost: 'www.lynnfieldma.gov',
  },
  {
    town: 'Chester',
    county: 'Hampden',
    cycleYear: 2027,
    url: CHESTER_ELECTIONS_URL,
    allowedHost: 'townofchester.net',
  },
] as const;

/**
 * Live reader for Massachusetts early municipal clerk filing windows (Lynnfield & Chester).
 */
export async function readMaEarlyClerkWindows(
  ctx: RunContext,
  options?: {
    readonly configs?: readonly MaEarlyClerkSourceConfig[];
  },
): Promise<DirectoryRead> {
  const directory = MA_EARLY_CLERK_WINDOWS.key;
  const configs = options?.configs ?? MA_EARLY_CLERK_CONFIGS;

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const cfg of configs) {
    const fetched = await fetchTransientHtml(ctx, directory, 'MA', cfg.url, cfg.allowedHost);
    if (fetched.kind !== 'html') {
      if (fetched.kind === 'refused') refused.push(cfg.url);
      else failed.push(cfg.url);
      continue;
    }
    documents += 1;
    const parsed = parseMaEarlyClerkNotice(fetched.html, {
      town: cfg.town,
      county: cfg.county,
      cycleYear: cfg.cycleYear,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? LYNNFIELD_RUNNING_URL, status: 403 };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? LYNNFIELD_RUNNING_URL };
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
