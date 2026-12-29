// Municipal and county officials verified live on each government's own official website, using
// the CivicPatch CC0 open-data archive strictly as a lead index.
//
// Core verification rules:
// 1. Archive leads are NEVER published directly: every emitted holder must be proven on the
//    government's own official web page beside a matching office title in the same block.
// 2. Term-end dates/years are attached ONLY when the official page itself prints the term end
//    beside the verified holder's name (never from CivicPatch alone without page proof).
// 3. Single-person contact/profile URLs are kept ONLY when used by exact 1 person in the
//    jurisdiction and NOT on a social network or aggregator, attached once the name is proven.
// 4. Every official page is streamed strictly in memory (`transientStream: true`) through the
//    fetcher respecting `robots.txt` and denied hosts; all contact PII (emails, phones, street
//    addresses, PO boxes) is stripped at parse time and verified with `cleanRows`.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CIVICPATCH_ACTIVE_STATES,
  CIVICPATCH_SOURCE_URL,
  canonicalUrlKey,
  isSocialOrDisallowedContactUrl,
  loadCivicPatchLeads,
} from '../civicpatch.ts';
import type { CivicPatchLead, LoadCivicPatchOptions } from '../civicpatch.ts';
import { parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, officialUrl, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['civicpatch', 'civicpatch-verified-towns'] as const;

const CIVICPATCH_VERIFIED_PREFIX = 'civicpatch-verified-';
const MAX_OFFICIAL_PAGE_BYTES = 5_000_000;
const MIN_PAGE_ALPHA_CHARS = 60;
const MIN_TERM_END_YEAR = 2020;
const MAX_TERM_END_YEAR = 2038;
const IsoDateSchema = z.iso.date();

/** Returns the directory reader key for a state's verified official-website reader. */
export function civicPatchVerifiedKey(state: string): string {
  return `${CIVICPATCH_VERIFIED_PREFIX}${state.toLowerCase()}`;
}

/** Returns a `[directoryKey, readerFn]` tuple ready for `pipeline/stages/local/readers/<st>.ts`. */
export function civicPatchVerifiedReader(
  state: string,
): readonly [string, (ctx: RunContext) => Promise<DirectoryRead>] {
  const st = state.toUpperCase();
  return [civicPatchVerifiedKey(st), (ctx: RunContext) => readCivicPatchVerifiedState(ctx, st)];
}

/** True when `directoryKey` belongs to the CivicPatch-lead official-website verifier family. */
export function isCivicPatchVerifiedDirectory(directoryKey: string): boolean {
  return /^civicpatch-verified-[a-z]{2}$/u.test(directoryKey);
}

/** Descriptor for one state's official-website verifier backed by CivicPatch CC0 leads. */
export function civicPatchVerifiedSource(state: string): DirectorySource {
  const st = state.toUpperCase();
  return {
    key: civicPatchVerifiedKey(st),
    state: st,
    name: `${st} Municipal Official Websites (Verified via CivicPatch Leads)`,
    publisher: 'U.S. Municipalities and Counties',
    url: CIVICPATCH_SOURCE_URL,
    hosts: [],
    form: 'html',
    cadence: 'weekly',
    terms: {
      decision: 'allow',
      url: null,
      sentence:
        'Public official roster pages published on municipal and county websites, streamed in memory through the fetcher respecting robots.txt and denied hosts.',
      readOn: '2026-12-27',
    },
    fields: [
      'officeTitle',
      'bodyName',
      'seat',
      'holder',
      'role',
      'termEnd',
      'unitSite',
      'bodyPage',
      'personWebsite',
    ],
    notes:
      'Uses the CC0 CivicPatch open-data archive strictly as a lead list, fetches each official municipal/county page in memory (transientStream: true), and publishes only holders proven beside a matching office title on the official page, along with printed term ends and single-person non-social contact URLs.',
  };
}

export const CIVICPATCH_VERIFIED_SOURCES: Readonly<Record<string, DirectorySource>> =
  Object.fromEntries(CIVICPATCH_ACTIVE_STATES.map((st) => [st, civicPatchVerifiedSource(st)]));

// ---------------------------------------------------------------------------------------------
// Text normalization, contact redaction, and block-level official-page verification

const SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
  'v',
  'vi',
  'dr',
  'hon',
  'mr',
  'ms',
  'mrs',
  'rev',
]);

const TITLE_CUE_RE =
  /\b(?:mayor|council(?:or|lor|member|man|woman|person)?|alder(?:man|woman|person|men)?|trustee|commissioner|select(?:board|man|woman|person|men)?|supervisor|clerk|treasurer|president|board|chair(?:man|woman|person)?|member|moderator|assessor|sheriff|collector|warden|burgess)\b/iu;

const PAST_OR_NON_SITTING_RE =
  /\b(?:former|in\s+memory|in\s+memoriam|memoriam|past\s+(?:mayor|council(?:or|lor|member)?|alder(?:man|woman|person|men)?|trustee|commissioner|select(?:board|man|woman|person|men)?|supervisor|clerk|treasurer|president|board|member|official)|minutes|candidate|challenger|nominee|defeated|deceased|resigned|retired|emeritus|vacant)\b/iu;

const UNRELATED_COMMITTEE_RULES: readonly {
  readonly label: string;
  readonly pattern: RegExp;
}[] = [
  { label: 'planning', pattern: /\bplanning\s+(?:board|commission|committee)\b/iu },
  { label: 'zoning', pattern: /\bzoning\s+(?:board|commission|committee|appeals)\b/iu },
  { label: 'historic', pattern: /\bhistoric(?:al)?\s+(?:board|commission|committee|district)\b/iu },
  { label: 'library', pattern: /\blibrary\s+(?:board|commission|committee|trustees?)\b/iu },
  {
    label: 'parks',
    pattern: /\bparks?\s+(?:and\s+recreation\s+)?(?:board|commission|committee)\b/iu,
  },
  { label: 'recreation', pattern: /\brecreation\s+(?:board|commission|committee)\b/iu },
  { label: 'conservation', pattern: /\bconservation\s+(?:board|commission|committee)\b/iu },
  { label: 'housing', pattern: /\bhousing\s+(?:authority|board|commission|committee)\b/iu },
  { label: 'cemetery', pattern: /\bcemetery\s+(?:board|commission|committee|trustees?)\b/iu },
  { label: 'advisory', pattern: /\badvisory\s+(?:board|commission|committee)\b/iu },
  { label: 'audit', pattern: /\baudit\s+committee\b/iu },
  { label: 'ethics', pattern: /\bethics\s+(?:board|commission|committee)\b/iu },
  { label: 'arts', pattern: /\barts\s+(?:board|commission|committee)\b/iu },
  { label: 'beautification', pattern: /\bbeautification\s+(?:board|commission|committee)\b/iu },
  {
    label: 'economic',
    pattern: /\beconomic\s+development\s+(?:board|commission|committee|authority)\b/iu,
  },
];

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE =
  /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\b\d{3})[-.\s.]\d{3}[-.\s.]\d{4}\b(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;
const STREET_ADDRESS_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Drive|Dr\.?|Lane|Ln\.?|Boulevard|Blvd\.?|Court|Ct\.?|Circle|Cir\.?|Way|Place|Pl\.?|Terrace|Ter\.?|Parkway|Pkwy\.?|Highway|Hwy\.?|Turnpike|Tpke\.?|Trail|Trl\.?)\b/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu;

const MONTH_MAP: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const MONTH_NAME_GROUP =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const TERM_START_BEFORE_RE =
  /\b(?:since|elected(?:\s+in)?|appointed(?:\s+in)?|sworn(?:\s+in)?|from|started|began|took\s+office|copyright|©|updated|revised|posted|as\s+of)\s*[:.]?\s*$/iu;

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'caption', 'legend']);

type PageBlock = {
  readonly rawText: string;
  readonly foldedText: string;
  readonly headingFolded: string;
};

/** Folds text to lowercase ASCII with hyphens replaced by spaces for name-on-page verification. */
export function foldForProof(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[-–—]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Splits a person's name into folded significant tokens, stripping nicknames and suffixes. */
export function proofNameWords(rawName: string): string[] {
  const withoutNick = foldForProof(rawName.replace(/['"(][^'")]{1,20}['")]/gu, ' '));
  return withoutNick
    .replace(/[^a-z ]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token !== '' && !SUFFIX_TOKENS.has(token));
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function redactContactFromSnippet(raw: string): string {
  return words(
    raw
      .replace(EMAIL_RE, ' ')
      .replace(PHONE_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(STREET_ADDRESS_RE, ' ')
      .replace(/\b(?:phone|tel|fax|email|e-mail|address)\s*[:.]?\s*(?=\||;|,|$)/giu, ' ')
      .replace(/[|;]+\s*[|;]+/gu, ' | ')
      .replace(/^[\s|;:,.-]+|[\s|;:,.-]+$/gu, ''),
  );
}

function validCalendarDate(year: number, month: number, day: number): string | null {
  if (year < MIN_TERM_END_YEAR || year > MAX_TERM_END_YEAR) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

/**
 * Extracts a term end (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) ONLY when printed beside the verified
 * holder's name on the official page. Checks the segment immediately after the name first so
 * multi-person blocks separated by `<br>`/`|` never cross-assign a neighbor's term end.
 */
export function extractPrintedTermEnd(
  rawBlockText: string,
  nameStart: number,
  nameEnd: number,
  candidateEndYear: number | null,
): string | null {
  const afterRaw = rawBlockText.slice(nameEnd, Math.min(rawBlockText.length, nameEnd + 220));
  const afterParts = afterRaw.split('|').map((s) => s.trim());
  const afterSegment = afterParts[0] ?? afterRaw;
  // If a card separates `Term Limit: 3 Year <br> Expires: 12/31/2029` across `<br>` lines, allow
  // following segments that begin with a term/expiration label (never another person's name).
  const continuationSegments = afterParts
    .slice(1, 3)
    .filter((seg) =>
      /^(?:term\b|expires?\b|exp\.?\b|through\b|thru\b|until\b|20[1-3]\d\b|\d{1,2}\/\d{1,2}\/20[2-3]\d)/iu.test(
        seg,
      ),
    );
  const beforeRaw = rawBlockText.slice(Math.max(0, nameStart - 60), nameStart);
  const beforeParts = beforeRaw.split('|');
  const beforeSegment = beforeParts.at(-1) ?? beforeRaw;
  const segments = [
    afterSegment,
    ...continuationSegments,
    beforeSegment,
    `${beforeSegment} ${afterSegment}`,
  ];
  const cuePrefix =
    '(?:term\\s+(?:ends?|expires?|exp\\.?|ending)|expires?|exp\\.?|through|thru|until|term\\s*[:.-])';

  const namedFullRe = new RegExp(
    `(?:${cuePrefix}|20[1-3]\\d\\s*[-–—]\\s*)\\s*[:.]?\\s*(${MONTH_NAME_GROUP})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20[2-3]\\d)\\b`,
    'iu',
  );
  const slashFullRe = new RegExp(
    `(?:${cuePrefix}|(?:\\d{1,2}\\/\\d{1,2}\\/)?20[1-3]\\d\\s*[-–—]\\s*)\\s*[:.]?\\s*(\\d{1,2})\\/(\\d{1,2})\\/(20[2-3]\\d)\\b`,
    'iu',
  );
  const isoFullRe = new RegExp(
    `(?:${cuePrefix}|20[1-3]\\d(?:-\\d{2}-\\d{2})?\\s*[-–—]\\s*)\\s*[:.]?\\s*(20[2-3]\\d)-(\\d{2})-(\\d{2})\\b`,
    'iu',
  );
  const monthYearRe = new RegExp(
    `(?:${cuePrefix}|20[1-3]\\d\\s*[-–—]\\s*)\\s*[:.]?\\s*(${MONTH_NAME_GROUP})\\.?,?\\s+(20[2-3]\\d)\\b`,
    'iu',
  );
  const explicitYearPatterns: readonly RegExp[] = [
    new RegExp(
      `\\b${cuePrefix}\\s*[:.]?\\s*(?:${MONTH_NAME_GROUP}\\.?\\s+(?:\\d{1,2},?\\s+)?)?(20[2-3]\\d)\\b`,
      'iu',
    ),
    /\b20[1-3]\d\s*[-–—]\s*(20[2-3]\d)\b/u,
    /\(\s*(20[2-3]\d)\s*\)/u,
  ];

  for (const snippet of segments) {
    if (snippet.trim() === '') continue;

    // 1. Explicit full date (Month DD, YYYY | MM/DD/YYYY | YYYY-MM-DD) in a term-end context.
    const namedFull = namedFullRe.exec(snippet);
    if (namedFull?.[1] && namedFull[2] && namedFull[3]) {
      const m = MONTH_MAP[namedFull[1].toLowerCase()];
      const iso = m
        ? validCalendarDate(
            Number.parseInt(namedFull[3], 10),
            Number.parseInt(m, 10),
            Number.parseInt(namedFull[2], 10),
          )
        : null;
      if (iso !== null) return iso;
    }

    const slashFull = slashFullRe.exec(snippet);
    if (slashFull?.[1] && slashFull[2] && slashFull[3]) {
      const iso = validCalendarDate(
        Number.parseInt(slashFull[3], 10),
        Number.parseInt(slashFull[1], 10),
        Number.parseInt(slashFull[2], 10),
      );
      if (iso !== null) return iso;
    }

    const isoFull = isoFullRe.exec(snippet);
    if (isoFull?.[1] && isoFull[2] && isoFull[3]) {
      const iso = validCalendarDate(
        Number.parseInt(isoFull[1], 10),
        Number.parseInt(isoFull[2], 10),
        Number.parseInt(isoFull[3], 10),
      );
      if (iso !== null) return iso;
    }

    // 2. Explicit month + year (Month YYYY | MM/YYYY) in a term-end context.
    const monthYear = monthYearRe.exec(snippet);
    if (monthYear?.[1] && monthYear[2]) {
      const m = MONTH_MAP[monthYear[1].toLowerCase()];
      const yr = Number.parseInt(monthYear[2], 10);
      if (m && yr >= MIN_TERM_END_YEAR && yr <= MAX_TERM_END_YEAR) {
        return `${String(yr)}-${m}`;
      }
    }

    // 3. Explicit term-end year patterns (`Term ends 2028`, `Expires 2028`, `2024-2028`, `(2028)`).
    for (const pat of explicitYearPatterns) {
      const m = pat.exec(snippet);
      const yrStr = m?.at(-1);
      if (yrStr !== undefined) {
        const idx = m?.index ?? 0;
        const before = snippet.slice(Math.max(0, idx - 28), idx);
        if (TERM_START_BEFORE_RE.test(before)) continue;
        const yr = Number.parseInt(yrStr, 10);
        if (yr >= MIN_TERM_END_YEAR && yr <= MAX_TERM_END_YEAR) {
          return String(yr);
        }
      }
    }

    // 4. Candidate lead end year standing beside the verified name on the official page (not after
    // a start-date or copyright cue).
    if (
      candidateEndYear !== null &&
      candidateEndYear >= MIN_TERM_END_YEAR &&
      candidateEndYear <= MAX_TERM_END_YEAR
    ) {
      const yrRe = new RegExp(`\\b${String(candidateEndYear)}\\b`, 'gu');
      for (const m of snippet.matchAll(yrRe)) {
        const before = snippet.slice(Math.max(0, m.index - 28), m.index);
        if (TERM_START_BEFORE_RE.test(before)) continue;
        const charBefore = m.index > 0 ? snippet.charAt(m.index - 1) : '';
        if (charBefore === '-' || charBefore === '.') continue;
        return String(candidateEndYear);
      }
    }
  }

  return null;
}

function isTermExpired(termEnd: string, readOn: string): boolean {
  if (/^\d{4}$/u.test(termEnd)) return termEnd < readOn.slice(0, 4);
  if (/^\d{4}-\d{2}$/u.test(termEnd)) return termEnd < readOn.slice(0, 7);
  return termEnd < readOn;
}

function extractPageBlocks(html: string): {
  readonly blocks: readonly PageBlock[];
  readonly fullRawText: string;
  readonly fullFoldedText: string;
  readonly alphaChars: number;
} {
  const $ = load(html);
  $('script, style, noscript, svg, template').remove();
  $('br').replaceWith(' | ');
  // Insert spaces after block and cell elements so Cheerio's `.text()` never concatenates
  // adjacent cells/tags (e.g. `<h3>Ann Example</h3><p>Trustee</p>` -> `Ann Example Trustee`).
  $('td, th, p, h1, h2, h3, h4, h5, h6, li, dt, dd, tr, article, section, div').after(' ');

  const fullRawText = words($.root().text());
  const fullFoldedText = foldForProof(fullRawText);
  const alphaChars = (fullRawText.match(/[A-Za-z]/gu) ?? []).length;

  const blocks: PageBlock[] = [];
  const seen = new Set<string>();
  let currentHeading = '';

  const pageTitle = words($('title, h1').first().text());
  if (pageTitle !== '') currentHeading = foldForProof(pageTitle);

  $('h1, h2, h3, h4, caption, legend, tr, li, article, dd, p, section, div').each((_idx, el) => {
    const tag = 'name' in el && typeof el.name === 'string' ? el.name.toLowerCase() : '';
    const $el = $(el);
    if (HEADING_TAGS.has(tag)) {
      const h = foldForProof(words($el.text()));
      if (h !== '' && h.length <= 200) {
        currentHeading = h;
      }
      return;
    }

    // Skip broad page-level wrapper divs/sections that contain many unrelated sections.
    if (tag === 'div' || tag === 'section') {
      const childBlockCount = $el.find('tr, li, article, p').length;
      if (childBlockCount >= 12) return;
      if ($el.text().length > 1600) return;
    }

    const rawText = words($el.text());
    if (rawText.length < 4 || rawText.length > 1600) return;
    const foldedText = foldForProof(rawText);
    if (foldedText === '') return;

    // Look for an explicit heading inside the same card/article/section if present.
    const innerHeading = foldForProof(words($el.find('h1, h2, h3, h4, caption').first().text()));
    const headingFolded =
      innerHeading !== '' && innerHeading.length <= 200 ? innerHeading : currentHeading;

    const dedupeKey = `${headingFolded}|${foldedText}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    blocks.push({ rawText, foldedText, headingFolded });
  });

  // Sort smaller, more focused blocks first so a member's own row/card wins over a parent wrapper.
  blocks.sort((a, b) => a.rawText.length - b.rawText.length);
  return { blocks, fullRawText, fullFoldedText, alphaChars };
}

function matchesUnrelatedCommittee(blockAndHeadingFolded: string, roleNameFolded: string): boolean {
  for (const rule of UNRELATED_COMMITTEE_RULES) {
    if (rule.pattern.test(blockAndHeadingFolded) && !roleNameFolded.includes(rule.label)) {
      return true;
    }
  }
  return false;
}

function hasRoleCompatibleTitle(
  blockFolded: string,
  headingFolded: string,
  lead: CivicPatchLead,
  matchStart: number,
  matchEnd: number,
): boolean {
  const roleFolded = foldForProof(lead.roleName);
  const roleId = lead.roleId ?? '';
  const combined = `${headingFolded} ${blockFolded}`;

  // Reject matches sitting inside an unrelated advisory/planning/zoning committee block or
  // section heading unless the candidate's own role names that same committee.
  if (matchesUnrelatedCommittee(blockFolded, roleFolded)) return false;
  if (matchesUnrelatedCommittee(headingFolded, roleFolded)) return false;

  // Mayor leads should not match someone labeled "Mayor Pro Tem" / "Vice Mayor" / "Deputy Mayor"
  // beside their name.
  const isStrictMayor =
    roleId === 'mayor' ||
    (/\bmayor\b/u.test(roleFolded) && !/\b(?:pro\s*tem|vice|deputy|assistant)\b/u.test(roleFolded));
  if (isStrictMayor) {
    const nearName = blockFolded.slice(
      Math.max(0, matchStart - 45),
      Math.min(blockFolded.length, matchEnd + 55),
    );
    if (/\b(?:mayor\s+pro\s*tem(?:pore)?|vice\s+mayor|deputy\s+mayor)\b/u.test(nearName)) {
      return false;
    }
    return /\bmayor\b/u.test(combined);
  }

  // Require an explicit office/governing-body title cue in the same block or its immediate heading.
  return TITLE_CUE_RE.test(blockFolded) || TITLE_CUE_RE.test(headingFolded);
}

function findNameMatchInText(
  foldedText: string,
  nameWords: readonly string[],
): { readonly start: number; readonly end: number; readonly sawPast: boolean } | null {
  const firstWord = nameWords[0];
  const lastWord = nameWords.at(-1);
  if (firstWord === undefined || lastWord === undefined) return null;
  const firstPrefix = firstWord.length >= 3 ? firstWord.slice(0, 3) : firstWord;
  const lastRe = new RegExp(`\\b${escapeRegExp(lastWord)}\\b`, 'gu');
  let sawPast = false;

  for (const m of foldedText.matchAll(lastRe)) {
    const start = m.index;
    const end = start + m[0].length;
    const nearRaw = foldedText.slice(
      Math.max(0, start - 50),
      Math.min(foldedText.length, end + 40),
    );
    const nearWords = nearRaw
      .replace(/[^a-z ]/gu, ' ')
      .split(/\s+/u)
      .filter(Boolean);
    const hasFirst = nearWords.some((w) =>
      firstWord.length >= 3 ? w.slice(0, 3) === firstPrefix : w === firstWord,
    );
    if (!hasFirst) continue;

    const beforeTight = foldedText.slice(Math.max(0, start - 45), start);
    const aroundTight = foldedText.slice(
      Math.max(0, start - 40),
      Math.min(foldedText.length, end + 30),
    );
    if (PAST_OR_NON_SITTING_RE.test(beforeTight) || PAST_OR_NON_SITTING_RE.test(aroundTight)) {
      sawPast = true;
      continue;
    }
    return { start, end, sawPast: false };
  }

  return sawPast ? { start: -1, end: -1, sawPast: true } : null;
}

function mapRoleToOffice(lead: CivicPatchLead): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} {
  const roleId = lead.roleId ?? '';
  const cleanedTitle = words(
    lead.roleName.replace(
      /,\s*(?:ward|district|precinct|seat|position|pos\.?|place|at[\s-]+large)\b.*$/iu,
      '',
    ),
  );
  const title = cleanedTitle !== '' ? cleanedTitle : lead.roleName;
  const lower = title.toLowerCase();

  if (roleId === 'mayor' || /^mayor$/u.test(lower)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null };
  }
  if (
    roleId === 'mayor-pro-tempore' ||
    roleId === 'vice-mayor' ||
    roleId === 'deputy-mayor' ||
    /\b(?:mayor\s+pro\s*tem|vice[\s-]+mayor|deputy\s+mayor)\b/iu.test(lower)
  ) {
    return {
      officeTitle: 'City Council',
      bodyName: 'City Council',
      role: titleCasePlace(title),
    };
  }
  if (/\bselect\s*board|selectm[ae]n|selectperson\b/iu.test(lower)) {
    const role = /\b(?:chair|vice|clerk|secretary)\b/iu.test(lower) ? titleCasePlace(title) : null;
    return { officeTitle: 'Select Board', bodyName: 'Select Board', role };
  }
  if (/\bvillage\s+president\b/iu.test(lower)) {
    return { officeTitle: 'Village President', bodyName: 'Village Council', role: 'President' };
  }
  if (
    /\b(?:city|town|village|borough)\s+council|\bcouncil(?:or|lor|member|man|woman|person)\b/iu.test(
      lower,
    )
  ) {
    const body =
      lead.unitKind === 'town'
        ? 'Town Council'
        : lead.unitKind === 'village'
          ? 'Village Council'
          : lead.unitKind === 'borough'
            ? 'Borough Council'
            : 'City Council';
    const role = /\b(?:president|chair|vice|pro\s*tem)\b/iu.test(lower)
      ? titleCasePlace(title)
      : null;
    return { officeTitle: body, bodyName: body, role };
  }
  if (/\balder(?:man|woman|person|men)\b/iu.test(lower)) {
    return { officeTitle: 'Board of Aldermen', bodyName: 'Board of Aldermen', role: null };
  }
  if (/\btrustee\b/iu.test(lower)) {
    const body =
      lead.unitKind === 'township'
        ? 'Township Board'
        : lead.unitKind === 'village'
          ? 'Village Board of Trustees'
          : 'Board of Trustees';
    return { officeTitle: body, bodyName: body, role: null };
  }
  if (/\bcounty\s+commission|commissioner\b/iu.test(lower)) {
    const body =
      lead.unitKind === 'county'
        ? 'Board of County Commissioners'
        : lead.unitKind === 'city'
          ? 'City Commission'
          : 'Board of Commissioners';
    const role = /\b(?:chair|vice|president)\b/iu.test(lower) ? titleCasePlace(title) : null;
    return { officeTitle: body, bodyName: body, role };
  }
  if (/\bsupervisor\b/iu.test(lower)) {
    if (lead.unitKind === 'county') {
      return { officeTitle: 'Board of Supervisors', bodyName: 'Board of Supervisors', role: null };
    }
    return {
      officeTitle: lead.unitKind === 'township' ? 'Township Supervisor' : 'Town Supervisor',
      bodyName: null,
      role: null,
    };
  }
  if (/\bclerk\b/iu.test(lower)) {
    return {
      officeTitle: titleCasePlace(title),
      bodyName: null,
      role: null,
    };
  }
  if (/\btreasurer\b/iu.test(lower)) {
    return {
      officeTitle: titleCasePlace(title),
      bodyName: null,
      role: null,
    };
  }

  const fallbackBody =
    lead.unitKind === 'county'
      ? 'Board of County Commissioners'
      : lead.unitKind === 'town'
        ? 'Town Council'
        : lead.unitKind === 'village'
          ? 'Village Council'
          : lead.unitKind === 'township'
            ? 'Township Board'
            : 'City Council';
  const isPresiding = /\b(?:chair|vice|president|member)\b/iu.test(lower);
  return {
    officeTitle: isPresiding ? fallbackBody : titleCasePlace(title),
    bodyName: isPresiding ? fallbackBody : null,
    role: /\b(?:chair|vice|president)\b/iu.test(lower) ? titleCasePlace(title) : null,
  };
}

function buildOfficialPageQuote(
  rawBlock: string,
  lastWord: string,
  holderFull: string,
): string | null {
  const cleaned = redactContactFromSnippet(rawBlock);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  const foldedCleaned = foldForProof(cleaned);
  if (!new RegExp(`\\b${escapeRegExp(lastWord)}\\b`, 'u').test(foldedCleaned)) {
    return null;
  }
  if (cleaned.length <= 280) return cleaned;
  const idx = foldedCleaned.indexOf(lastWord);
  const sliceStart = Math.max(0, idx - 90);
  const sliceEnd = Math.min(cleaned.length, sliceStart + 260);
  const trimmed = words(cleaned.slice(sliceStart, sliceEnd));
  if (trimmed === '' || looksPersonal(trimmed)) return null;
  return trimmed.includes(holderFull.split(' ').at(-1) ?? '') ? trimmed : cleaned.slice(0, 260);
}

export type VerifiedOfficialPageMatch = {
  readonly lead: CivicPatchLead;
  readonly row: DirectoryRow;
  readonly termEndVerified: boolean;
  readonly contactUrlAttached: boolean;
};

export type OfficialPageVerificationResult = {
  readonly verified: readonly VerifiedOfficialPageMatch[];
  readonly rejectedNotFound: number;
  readonly rejectedPast: number;
  readonly rejectedExpired: number;
  readonly rejectedInvalidName: number;
  readonly droppedContact: number;
  readonly scriptShell: boolean;
};

/**
 * Verifies a batch of CivicPatch leads against the live HTML of one official government web page.
 * Publishes ONLY leads whose name is proven beside a matching office title in the same block,
 * citing the official page URL and exact sanitized quote from that page, attaching `termEnd` ONLY
 * when printed beside the name on the official page, and attaching unique non-social contact URLs.
 */
export function verifyCivicPatchLeadsOnPage(
  html: string,
  leads: readonly CivicPatchLead[],
  opts: {
    readonly sourceUrl: string;
    readonly directoryKey: string;
    readonly readOn: string;
  },
): OfficialPageVerificationResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return {
      verified: [],
      rejectedNotFound: leads.length,
      rejectedPast: 0,
      rejectedExpired: 0,
      rejectedInvalidName: 0,
      droppedContact: 0,
      scriptShell: false,
    };
  }
  const safeSourceUrl = officialUrl(opts.sourceUrl);
  if (safeSourceUrl === null || isSocialOrDisallowedContactUrl(safeSourceUrl)) {
    return {
      verified: [],
      rejectedNotFound: leads.length,
      rejectedPast: 0,
      rejectedExpired: 0,
      rejectedInvalidName: 0,
      droppedContact: 0,
      scriptShell: false,
    };
  }

  const { blocks, fullRawText, fullFoldedText, alphaChars } = extractPageBlocks(html);
  if (alphaChars < MIN_PAGE_ALPHA_CHARS) {
    return {
      verified: [],
      rejectedNotFound: leads.length,
      rejectedPast: 0,
      rejectedExpired: 0,
      rejectedInvalidName: 0,
      droppedContact: 0,
      scriptShell: true,
    };
  }

  const verified: VerifiedOfficialPageMatch[] = [];
  let rejectedNotFound = 0;
  let rejectedPast = 0;
  let rejectedExpired = 0;
  let rejectedInvalidName = 0;
  let droppedContact = 0;

  for (const lead of leads) {
    const holder = parseRosterPerson(lead.personName);
    const nameWords = proofNameWords(lead.personName);
    const lastWord = nameWords.at(-1);
    if (holder === null || nameWords.length < 2 || lastWord === undefined) {
      rejectedInvalidName += 1;
      continue;
    }

    let matchedBlock: {
      readonly rawText: string;
      readonly start: number;
      readonly end: number;
    } | null = null;
    let sawPast = false;
    let explicitlyRejectedInOwnBlock = false;

    // 1. Prefer compact same-block structural match; if a small element (e.g. `<p>Name</p>`)
    // matches without a printed term end, check if its slightly larger enclosing card/row block
    // also matches cleanly and carries the printed term end.
    for (const block of blocks) {
      const hit = findNameMatchInText(block.foldedText, nameWords);
      if (hit === null) continue;
      if (hit.sawPast) {
        sawPast = true;
        continue;
      }
      if (
        !hasRoleCompatibleTitle(block.foldedText, block.headingFolded, lead, hit.start, hit.end)
      ) {
        // If a focused block explicitly rejected this person as an unrelated committee or
        // Mayor Pro Tem mismatch (and no compact valid block already matched), do not let a
        // broader wrapper override the rejection.
        if (matchedBlock === null && block.rawText.length <= 240) {
          const roleFolded = foldForProof(lead.roleName);
          const nearName = block.foldedText.slice(
            Math.max(0, hit.start - 45),
            Math.min(block.foldedText.length, hit.end + 55),
          );
          if (
            matchesUnrelatedCommittee(block.foldedText, roleFolded) ||
            matchesUnrelatedCommittee(block.headingFolded, roleFolded) ||
            /\b(?:mayor\s+pro\s*tem(?:pore)?|vice\s+mayor|deputy\s+mayor)\b/u.test(nearName)
          ) {
            explicitlyRejectedInOwnBlock = true;
          }
        }
        continue;
      }
      const candidate = { rawText: block.rawText, start: hit.start, end: hit.end };
      if (matchedBlock === null) {
        matchedBlock = candidate;
      }
      const hasTerm =
        extractPrintedTermEnd(
          candidate.rawText,
          candidate.start,
          candidate.end,
          lead.leadEndYear,
        ) !== null;
      if (hasTerm) {
        matchedBlock = candidate;
        break;
      }
    }

    if (explicitlyRejectedInOwnBlock) {
      matchedBlock = null;
    }

    // 2. Fallback to tight flattened-text window when a page splits names and titles across
    // sibling elements without an enclosing card container, still enforcing PAST and
    // unrelated-committee rejection.
    if (matchedBlock === null && !explicitlyRejectedInOwnBlock) {
      const hit = findNameMatchInText(fullFoldedText, nameWords);
      if (hit !== null) {
        if (hit.sawPast) {
          sawPast = true;
        } else {
          const sliceStart = Math.max(0, hit.start - 140);
          const sliceEnd = Math.min(fullFoldedText.length, hit.end + 140);
          const z = fullFoldedText.slice(sliceStart, sliceEnd);
          if (hasRoleCompatibleTitle(z, '', lead, hit.start - sliceStart, hit.end - sliceStart)) {
            const rawSliceStart = Math.max(0, hit.start - 120);
            const rawSliceEnd = Math.min(fullRawText.length, hit.end + 200);
            matchedBlock = {
              rawText: fullRawText.slice(rawSliceStart, rawSliceEnd),
              start: hit.start - rawSliceStart,
              end: hit.end - rawSliceStart,
            };
          }
        }
      }
    }

    if (matchedBlock === null) {
      if (sawPast) rejectedPast += 1;
      else rejectedNotFound += 1;
      continue;
    }

    const printedTermEnd = extractPrintedTermEnd(
      matchedBlock.rawText,
      matchedBlock.start,
      matchedBlock.end,
      lead.leadEndYear,
    );
    if (printedTermEnd !== null && isTermExpired(printedTermEnd, opts.readOn)) {
      rejectedExpired += 1;
      continue;
    }

    const quote = buildOfficialPageQuote(matchedBlock.rawText, lastWord, holder.full);
    if (quote === null) {
      droppedContact += 1;
      continue;
    }

    const { officeTitle, bodyName, role } = mapRoleToOffice(lead);
    const contactUrl =
      lead.uniqueContactUrl !== null && !isSocialOrDisallowedContactUrl(lead.uniqueContactUrl)
        ? officialUrl(lead.uniqueContactUrl)
        : null;

    const row = directoryRow({
      directory: opts.directoryKey,
      unit: {
        state: lead.state,
        name: lead.unitName,
        kind: lead.unitKind,
        county: null,
      },
      officeTitle,
      bodyName,
      seat: lead.seat,
      holder,
      role,
      termEnd: printedTermEnd,
      unitSite: lead.unitSite,
      bodyPage: safeSourceUrl,
      ...(contactUrl !== null ? { personWebsite: contactUrl } : {}),
      sourceUrl: safeSourceUrl,
      quote,
      readOn: opts.readOn,
    });

    const cleaned = cleanRows([row]);
    const cleanRow = cleaned.rows[0];
    if (cleanRow === undefined) {
      droppedContact += cleaned.droppedContact;
      continue;
    }

    verified.push({
      lead,
      row: cleanRow,
      termEndVerified: printedTermEnd !== null,
      contactUrlAttached: contactUrl !== null,
    });
  }

  return {
    verified,
    rejectedNotFound,
    rejectedPast,
    rejectedExpired,
    rejectedInvalidName,
    droppedContact,
    scriptShell: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Live official-page reader with transient in-memory streaming and diagnostics

export type CivicPatchVerificationDiagnostics = {
  readonly state: string;
  readonly leadsRead: number;
  readonly pagesAttempted: number;
  readonly pagesOk: number;
  readonly pagesRobotsOrRefused: number;
  readonly pagesFailed: number;
  readonly pagesScriptShell: number;
  readonly namesVerified: number;
  readonly termEndsVerified: number;
  readonly contactUrlsAttached: number;
  readonly rejectedNotFound: number;
  readonly rejectedPast: number;
  readonly rejectedExpired: number;
  readonly droppedContact: number;
};

export type ReadCivicPatchVerifiedOptions = {
  readonly leads?: readonly CivicPatchLead[];
  readonly loadOptions?: LoadCivicPatchOptions;
  readonly maxPages?: number;
  readonly onDiagnostics?: (diag: CivicPatchVerificationDiagnostics) => void;
};

/**
 * Reads CivicPatch CC0 leads for `state`, verifies each candidate live on the municipality's or
 * county's official website via in-memory streaming (`transientStream: true`, respecting
 * `robots.txt`), and returns a zero-PII `DirectoryRead` containing ONLY official-page-verified
 * holders.
 */
export async function readCivicPatchVerifiedState(
  ctx: RunContext,
  state: string,
  opts?: ReadCivicPatchVerifiedOptions,
): Promise<DirectoryRead> {
  const st = state.toUpperCase();
  const directoryKey = civicPatchVerifiedKey(st);

  let stateLeads: readonly CivicPatchLead[];
  if (opts?.leads !== undefined) {
    stateLeads = opts.leads;
  } else {
    try {
      const archive = await loadCivicPatchLeads(ctx, opts?.loadOptions);
      stateLeads = archive.leadsByState[st] ?? [];
    } catch {
      return { kind: 'fetch_error', directory: directoryKey, url: CIVICPATCH_SOURCE_URL };
    }
  }

  // Group leads by primary official page URL so each town page is fetched at most once.
  const leadsByUrl = new Map<string, { readonly url: string; readonly leads: CivicPatchLead[] }>();
  for (const lead of stateLeads) {
    const primaryUrl = lead.sourceUrls[0];
    if (primaryUrl === undefined) continue;
    const key = canonicalUrlKey(primaryUrl);
    if (key === null) continue;
    const group = leadsByUrl.get(key);
    if (group === undefined) {
      leadsByUrl.set(key, { url: primaryUrl, leads: [lead] });
    } else {
      group.leads.push(lead);
    }
  }

  const pageEntries = [...leadsByUrl.values()];
  const limit =
    opts?.maxPages !== undefined && opts.maxPages > 0
      ? Math.min(opts.maxPages, pageEntries.length)
      : pageEntries.length;

  const dedupedRows = new Map<string, VerifiedOfficialPageMatch>();
  const refused: string[] = [];
  const failed: string[] = [];
  let pagesAttempted = 0;
  let pagesOk = 0;
  let pagesRobotsOrRefused = 0;
  let pagesFailed = 0;
  let pagesScriptShell = 0;
  let rejectedNotFound = 0;
  let rejectedPast = 0;
  let rejectedExpired = 0;
  let droppedContact = 0;

  for (let i = 0; i < limit; i += 1) {
    const entry = pageEntries[i];
    if (entry === undefined) continue;
    pagesAttempted += 1;

    const answer = await readInMemory(
      ctx.fetcher,
      {
        url: entry.url,
        class: 'crawl',
        state: st,
        transientStream: true,
        maxBytes: MAX_OFFICIAL_PAGE_BYTES,
      },
      MAX_OFFICIAL_PAGE_BYTES,
    );

    if (answer.kind !== 'read') {
      const fail = failureOf(entry.url, answer);
      if (fail.kind === 'refused') {
        pagesRobotsOrRefused += 1;
        refused.push(entry.url);
      } else {
        pagesFailed += 1;
        failed.push(entry.url);
      }
      continue;
    }

    const ct = (answer.contentType ?? '').toLowerCase();
    if (ct !== '' && !ct.includes('html') && !ct.includes('text/plain') && !ct.includes('xhtml')) {
      pagesFailed += 1;
      failed.push(entry.url);
      continue;
    }

    pagesOk += 1;
    const html = Buffer.from(answer.bytes).toString('utf8');
    const result = verifyCivicPatchLeadsOnPage(html, entry.leads, {
      sourceUrl: answer.finalUrl || entry.url,
      directoryKey,
      readOn: ctx.today,
    });

    if (result.scriptShell) pagesScriptShell += 1;
    rejectedNotFound += result.rejectedNotFound;
    rejectedPast += result.rejectedPast;
    rejectedExpired += result.rejectedExpired;
    droppedContact += result.droppedContact;

    for (const match of result.verified) {
      const dedupeKey = [
        match.row.unit.name.toLowerCase(),
        (match.row.officeTitle ?? '').toLowerCase(),
        (match.row.seat ?? '').toLowerCase(),
        (match.row.holder?.full ?? '').toLowerCase(),
      ].join('|');
      const existing = dedupedRows.get(dedupeKey);
      if (
        existing === undefined ||
        (match.termEndVerified && !existing.termEndVerified) ||
        (match.contactUrlAttached && !existing.contactUrlAttached)
      ) {
        dedupedRows.set(dedupeKey, match);
      }
    }
  }

  const finalMatches = [...dedupedRows.values()];
  const cleaned = cleanRows(finalMatches.map((m) => m.row));
  const totalDroppedContact = droppedContact + cleaned.droppedContact;

  const diag: CivicPatchVerificationDiagnostics = {
    state: st,
    leadsRead: stateLeads.length,
    pagesAttempted,
    pagesOk,
    pagesRobotsOrRefused,
    pagesFailed,
    pagesScriptShell,
    namesVerified: cleaned.rows.length,
    termEndsVerified: cleaned.rows.filter((r) => r.termEnd !== null).length,
    contactUrlsAttached: cleaned.rows.filter((r) => r.personWebsite != null).length,
    rejectedNotFound,
    rejectedPast,
    rejectedExpired,
    droppedContact: totalDroppedContact,
  };
  opts?.onDiagnostics?.(diag);

  return {
    kind: 'ok',
    directory: directoryKey,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesOk, totalDroppedContact, rejectedNotFound),
    refused,
    failed,
    unreadLines: [],
  };
}
