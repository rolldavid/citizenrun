// Static JSON roster extractor for WebsiteBuilder (`wzukusers`) municipal pages (CR-43).
//
// Strictly data-only:
// - Discovers ONLY explicit `<script src>` references to GCS `storage.googleapis.com/wzukusers/...`
//   present on the municipal HTML page (NEVER enumerates object stores or executes JS).
// - Parses static JSON payloads / simple single-assignment JSON literals via `JSON.parse` ONLY;
//   rejects any executable or non-JSON JavaScript payload.
// - Recursively walks `structures` and `childElements` to extract:
//   1. `elementProperties.formattedText` role blocks (mayor, vice mayor, council, recorder,
//      combined Recorder / Treasurer, out-of-order wards, prose bio-placeholder sentences), and
//   2. `itemFields` labelled `Name` / `Job title` mapped into `dataInfo.currentData`, preserving
//      `recordKey` for traceability and NEVER collapsing repeated `sortIndex` values as duplicates.
// - Drops descriptions, bios, images, and private contact fields in memory; quarantines on
//   unexpected schema changes.
import { load } from 'cheerio';
import { SOURCE_URL_MAX, looksPersonal, parseSafeUrl } from '@citizenrun/shared';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import { extractHtmlText } from '../../text-html.ts';
import { termFromText } from './terms.ts';
import type { WrittenTerm } from './terms.ts';

const MAX_PAYLOAD_BYTES = 4_000_000;
const MAX_WALK_DEPTH = 32;
const MAX_WALK_NODES = 4_000;

export type WebsiteBuilderRole = 'member' | 'mayor' | 'executive';

export type WebsiteBuilderRosterMember = {
  readonly name: string;
  readonly title: string | null;
  readonly role: WebsiteBuilderRole;
  readonly seat: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly recordKey: string | null;
  readonly sortIndex: number | null;
  readonly sourceKind: 'formatted_text' | 'item_fields';
  readonly quote: string;
};

export type WebsiteBuilderQuarantineReason =
  | 'payload_too_large'
  | 'executable_or_non_json'
  | 'invalid_json'
  | 'unexpected_schema'
  | 'no_roster_blocks';

export type WebsiteBuilderRosterResult = {
  readonly ok: boolean;
  readonly quarantined: boolean;
  readonly reason: WebsiteBuilderQuarantineReason | null;
  readonly members: readonly WebsiteBuilderRosterMember[];
  readonly droppedFields: number;
};

export type WebsiteBuilderFoundMember = {
  readonly family: 'websitebuilder';
  readonly nameText: string;
  readonly titleText: string | null;
  readonly seatText: string | null;
  readonly term: WrittenTerm | null;
  readonly memberPage: null;
  readonly quote: string;
  readonly termQuote: string | null;
};

const WZUK_HOST = 'storage.googleapis.com';
const WZUK_PATH_RE = /^\/wzukusers\/.+$/i;

/**
 * Extracts explicit `<script src>` URLs pointing to GCS `wzukusers` static assets referenced on a
 * municipal HTML page. Never enumerates buckets or executes scripts.
 */
export function extractWebsiteBuilderScriptUrls(html: string, pageUrl?: string): readonly string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];

  $('script[src]').each((_, el) => {
    const rawSrc = $(el).attr('src')?.trim();
    if (!rawSrc) return;
    const normalized = rawSrc.startsWith('//') ? `https:${rawSrc}` : rawSrc;
    let parsed: URL;
    try {
      parsed = pageUrl ? new URL(normalized, pageUrl) : new URL(normalized);
    } catch {
      return;
    }
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return;
    if (parsed.hostname.toLowerCase() !== WZUK_HOST) return;
    if (!WZUK_PATH_RE.test(parsed.pathname)) return;
    const safe = parseSafeUrl(parsed.href, SOURCE_URL_MAX)?.url ?? null;
    if (safe === null || seen.has(safe)) return;
    seen.add(safe);
    out.push(safe);
  });

  return out;
}

const SIMPLE_ASSIGNMENT_PREFIX_RE =
  /^\s*(?:(?:var|let|const)\s+)?[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[\s*["'][A-Za-z0-9_$-]+["']\s*\])*\s*=\s*/u;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parses a static WebsiteBuilder JSON payload or simple variable assignment (`var x = {...};`)
 * strictly via `JSON.parse`. Rejects executable JS constructs and validates top-level WebsiteBuilder
 * schema (`structures`, `childElements`, or `dataInfo`).
 */
export function parseWebsiteBuilderJsonPayload(
  raw: string,
):
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly reason: WebsiteBuilderQuarantineReason } {
  if (Buffer.byteLength(raw, 'utf8') > MAX_PAYLOAD_BYTES) {
    return { ok: false, reason: 'payload_too_large' };
  }
  let body = raw.trim();
  if (body === '') return { ok: false, reason: 'invalid_json' };

  if (!body.startsWith('{')) {
    const prefix = SIMPLE_ASSIGNMENT_PREFIX_RE.exec(body);
    if (prefix === null) {
      return { ok: false, reason: 'executable_or_non_json' };
    }
    body = body.slice(prefix[0].length).trim();
    if (body.endsWith(';')) {
      body = body.slice(0, -1).trim();
    }
  }

  if (!body.startsWith('{') || !body.endsWith('}')) {
    return { ok: false, reason: 'executable_or_non_json' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // Any JS function, IIFE, trailing statements, or non-JSON expression fails `JSON.parse`.
    return {
      ok: false,
      reason: /\b(?:function|eval|new|return|import|require|window|document)\b|=>/u.test(raw)
        ? 'executable_or_non_json'
        : 'invalid_json',
    };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: 'unexpected_schema' };
  }

  const hasKnownRoot =
    Array.isArray(parsed['structures']) ||
    Array.isArray(parsed['childElements']) ||
    isPlainObject(parsed['dataInfo']) ||
    isPlainObject(parsed['elementProperties']);
  if (!hasKnownRoot) {
    return { ok: false, reason: 'unexpected_schema' };
  }

  return { ok: true, data: parsed };
}

const DROPPED_FIELD_KEY_RE =
  /^(?:description|desc|bio|biography|summary|about|image|img|photo|picture|avatar|thumbnail|icon|src|url|href|email|e-?mail|mail|phone|tel|telephone|cell|mobile|fax|address|street|mailing|home_?address|city|state|zip|postal)$/iu;

const DROPPED_FIELD_LABEL_RE =
  /\b(?:description|bio(?:graphy)?|summary|about|image|photo|picture|avatar|e-?mail|phone|tel(?:ephone)?|cell|mobile|fax|address|street|mailing|contact|website|social)\b/iu;

const STAFF_REJECT_RE =
  /\b(?:superintendent|attorney|solicitor|city\s+manager|town\s+manager|administrator|engineer|police\s+chief|fire\s+chief|public\s+works|maintenance|water\s+operator|sewer\s+operator|inspector|planner|zoning|assessor|clerk\s+of\s+court|municipal\s+judge|staff|employee|receptionist|secretary\s+to|deputy\s+clerk|assistant\s+clerk|former|past|retired|vacant|vacancy|tbd|tba)\b/iu;

const COMBINED_RECORDER_TREASURER_RE =
  /\b(?:(?:city|town|village|municipal)\s+)?recorder\s*(?:[/&-]|and)\s*treasurer\b|\b(?:(?:city|town|village|municipal)\s+)?treasurer\s*(?:[/&-]|and)\s*recorder\b/iu;

const VICE_MAYOR_OR_COUNCIL_VP_RE =
  /\b(?:vice[- ]?mayor|deputy[- ]?mayor|mayor\s+pro[- ]?tem(?:pore)?|council\s+vice[- ]?president|vice[- ]?president\s+of\s+(?:the\s+)?council)\b/iu;

const MAYOR_ROLE_RE =
  /^(?:the\s+)?(?:hon(?:orable)?\.?\s+)?(?:(?:city|town|village|municipal)\s+)?mayor(?!\s*[-–—]?\s*pro[- ]?tem\b)(?:\s*(?:,|[-–—/]|of\b|\().*)?$/iu;

const MUNICIPAL_ROLE_RE =
  /\b(?:mayor|vice[- ]?mayor|deputy[- ]?mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|city\s+council|town\s+council|common\s+council|alder(?:man|woman|person)|(?:town|city|municipal)?\s*recorder(?:\s*(?:[/&-]|and)\s*treasurer)?|ward\s+[1-9]\d*|district\s+[1-9]\d*|at[- ]large)\b/iu;

const SEAT_WARD_RE =
  /\b(ward|district|dist\.?|seat|position|pos\.?)\s*(?:no\.?|number|#|[:–—-])?\s*(\d{1,2}[A-Z]?|[A-Z])\b/iu;
const ORDINAL_WARD_RE =
  /\b(1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(ward|district)\b/iu;
const ORDINAL_MAP: Readonly<Record<string, string>> = Object.freeze({
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
  '10th': '10',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
});

const STREET_ADDRESS_SUFFIX_RE =
  /(?:,\s*|\s+[-–—|]\s+|\s+)(?:p\.?\s*o\.?\s*box\s+\d+.*|\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+\b(?:st\.?|street|rd\.?|road|ave\.?|avenue|blvd\.?|boulevard|dr\.?|drive|ln\.?|lane|way|ct\.?|court|pl\.?|place|cir\.?|circle|hwy\.?|highway|rt\.?|route|trl\.?|trail|pike|pkwy\.?|parkway|ter\.?|terrace)\b.*)$/iu;

const CITY_STATE_ZIP_SUFFIX_RE =
  /(?:,\s*|\s+[-–—|]\s+)[A-Z][A-Za-z .'-]{1,30},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?.*$/u;

const PHONE_OR_EMAIL_SUFFIX_RE =
  /(?:,\s*|\s+[-–—|]\s+|\s+)(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*|\S+@\S+.*)$/u;

/** Strips trailing street addresses, PO boxes, phones, and emails cleanly without truncating surnames. */
export function stripWebsiteBuilderAddressSuffix(raw: string): string {
  let out = words(raw);
  for (let i = 0; i < 3; i += 1) {
    const next = words(
      out
        .replace(PHONE_OR_EMAIL_SUFFIX_RE, '')
        .replace(STREET_ADDRESS_SUFFIX_RE, '')
        .replace(CITY_STATE_ZIP_SUFFIX_RE, '')
        .replace(/[,;:\-–—\s]+$/u, ''),
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

function extractPrintedSeat(text: string | null): string | null {
  if (text === null) return null;
  const direct = SEAT_WARD_RE.exec(text);
  if (direct?.[1] !== undefined && direct[2] !== undefined) {
    const rawKind = direct[1].toLowerCase().replace(/\.$/, '');
    const kind =
      rawKind === 'dist'
        ? 'District'
        : rawKind === 'pos'
          ? 'Position'
          : rawKind.charAt(0).toUpperCase() + rawKind.slice(1);
    return `${kind} ${direct[2]}`;
  }
  const ord = ORDINAL_WARD_RE.exec(text);
  if (ord?.[1] !== undefined && ord[2] !== undefined) {
    const n = ORDINAL_MAP[ord[1].toLowerCase()];
    const kind = ord[2].charAt(0).toUpperCase() + ord[2].slice(1).toLowerCase();
    if (n !== undefined) return `${kind} ${n}`;
  }
  if (/\bat[- ]large\b/iu.test(text)) return 'At Large';
  return null;
}

function classifyWebsiteBuilderTitle(rawTitle: string | null): {
  readonly title: string;
  readonly role: WebsiteBuilderRole;
  readonly seat: string | null;
} | null {
  if (rawTitle === null) return null;
  const cleaned = words(rawTitle)
    .replace(/^[:\-–—•·\s]+|[:\-–—•·\s]+$/gu, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned)) return null;

  const isCombinedRecorderTreasurer = COMBINED_RECORDER_TREASURER_RE.test(cleaned);
  if (!isCombinedRecorderTreasurer && STAFF_REJECT_RE.test(cleaned)) {
    return null;
  }

  const seat = extractPrintedSeat(cleaned);
  if (isCombinedRecorderTreasurer) {
    return { title: 'Recorder / Treasurer', role: 'member', seat };
  }
  if (VICE_MAYOR_OR_COUNCIL_VP_RE.test(cleaned)) {
    return { title: cleaned, role: 'member', seat };
  }
  if (MAYOR_ROLE_RE.test(cleaned)) {
    return { title: cleaned, role: 'mayor', seat };
  }
  if (MUNICIPAL_ROLE_RE.test(cleaned) || seat !== null) {
    return { title: cleaned, role: 'member', seat };
  }
  return null;
}

const BIO_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  // "Councilman Avery Quill - Bio coming soon." / "Council Member Blake Marrow: Biography coming soon."
  /^(?<role>(?:(?:ward\s+\d+|district\s+\d+|at[- ]large)\s+)?(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*(?:[/&-]|and)\s*treasurer)?)(?:\s*,?\s*(?:ward\s+\d+|district\s+\d+|at[- ]large))?)\s+(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})(?:\s*[-–—:,]\s*|\s+)(?:bio(?:graphy)?\s+(?:coming\s+soon|to\s+be\s+added|pending|placeholder|unavailable)|more\s+info(?:rmation)?\s+coming\s+soon).*$/iu,
  // "More information about Council Member Avery Quill coming soon." / "Bio for Mayor Casey Vale coming soon."
  /^(?:bio(?:graphy)?\s+for|more\s+info(?:rmation)?\s+(?:about|for|on))\s+(?<role>(?:(?:ward\s+\d+|district\s+\d+|at[- ]large)\s+)?(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*(?:[/&-]|and)\s*treasurer)?)(?:\s*,?\s*(?:ward\s+\d+|district\s+\d+|at[- ]large))?)\s+(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\b.*$/iu,
  // "Avery Quill serves as Council Member (Ward 2). Bio coming soon." / "Avery Quill is a Councilman..."
  /^(?<name>[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+(?:is\s+(?:the\s+|a\s+|an\s+|our\s+)?|serves?\s+as\s+(?:the\s+|a\s+|our\s+)?)(?<role>(?:vice[- ]?mayor|mayor|council\s+vice[- ]?president|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|(?:town\s+|city\s+)?recorder(?:\s*(?:[/&-]|and)\s*treasurer)?)(?:\s+(?:for\s+|of\s+)?(?:ward\s+\d+|district\s+\d+|at[- ]large)|\s*\((?:ward\s+\d+|district\s+\d+|at[- ]large)\))?)(?:\.|,|;|\s+[-–—]|\s+and\b|\s+bio\b|$).*$/iu,
];

function cleanCandidatePersonName(raw: string): string | null {
  const stripped = stripWebsiteBuilderAddressSuffix(raw)
    .replace(/^(?:the\s+)?(?:hon(?:orable)?\.?|dr\.?|mr\.?|mrs\.?|ms\.?|miss)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .trim();
  if (stripped === '' || looksPersonal(stripped) || STAFF_REJECT_RE.test(stripped)) return null;
  if (
    /\b(?:council|mayor|recorder|treasurer|ward|district|bio|coming|soon|placeholder)\b/iu.test(
      stripped,
    )
  ) {
    return null;
  }
  const parsed = holderName(stripped);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed.full;
}

function htmlToCleanLines(html: string): string[] {
  const $ = load(`<div>${html}</div>`);
  $('script, style, noscript, img, svg, a[href^="mailto:"], a[href^="tel:"]').remove();
  const text = extractHtmlText(`<main><div>${$('div').first().html() ?? ''}</div></main>`);
  return text
    .split('\n')
    .map(words)
    .filter((line) => line !== '');
}

function extractMembersFromFormattedText(
  html: string,
  out: WebsiteBuilderRosterMember[],
  seen: Set<string>,
): void {
  const lines = htmlToCleanLines(html);
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const line = stripWebsiteBuilderAddressSuffix(rawLine);
    if (line === '') continue;

    // 1. Prose bio-placeholder sentences (Flatwoods pattern).
    let matchedProse = false;
    for (const pattern of BIO_PLACEHOLDER_PATTERNS) {
      const m = pattern.exec(line);
      if (m?.groups?.['name'] && m.groups['role']) {
        const name = cleanCandidatePersonName(m.groups['name']);
        const classified = classifyWebsiteBuilderTitle(m.groups['role']);
        if (name !== null && classified !== null) {
          const quote = words(`${classified.title} ${name}`);
          const dedupKey = `${name.toLowerCase()}|${classified.seat ?? ''}|${classified.title.toLowerCase()}`;
          if (!looksPersonal(quote) && !seen.has(dedupKey)) {
            seen.add(dedupKey);
            out.push({
              name,
              title: classified.title,
              role: classified.role,
              seat: classified.seat,
              termStart: null,
              termEnd: null,
              recordKey: null,
              sortIndex: null,
              sourceKind: 'formatted_text',
              quote,
            });
          }
          matchedProse = true;
          break;
        }
      }
    }
    if (matchedProse) continue;

    // 2. Single-line delimited `Role: Name` / `Role - Name` / `Name, Role` / `Name - Role`.
    const term = termFromText(line);
    const noTerm = words(
      line.replace(/\s*\(?\s*(?:term(?:\s+expires?)?|expires?)\s*:?[^)]*\)?\s*$/iu, ''),
    );
    const sep = /^(.+?)(?:\s*:\s*|\s+[-–—|]\s+|\s*,\s+)(.+)$/u.exec(noTerm);
    if (sep?.[1] && sep[2]) {
      const left = words(sep[1]);
      const right = words(sep[2]);
      const leftClass = classifyWebsiteBuilderTitle(left);
      const rightName = cleanCandidatePersonName(right);
      if (leftClass !== null && rightName !== null) {
        const quote = words(`${left} ${rightName}`);
        const dedupKey = `${rightName.toLowerCase()}|${leftClass.seat ?? ''}|${leftClass.title.toLowerCase()}`;
        if (!looksPersonal(quote) && !seen.has(dedupKey)) {
          seen.add(dedupKey);
          out.push({
            name: rightName,
            title: leftClass.title,
            role: leftClass.role,
            seat: leftClass.seat,
            termStart: term?.start ?? null,
            termEnd: term?.end ?? null,
            recordKey: null,
            sortIndex: null,
            sourceKind: 'formatted_text',
            quote,
          });
        }
        continue;
      }
      const leftName = cleanCandidatePersonName(left);
      const rightClass = classifyWebsiteBuilderTitle(right);
      if (leftName !== null && rightClass !== null) {
        const quote = words(`${leftName} ${right}`);
        const dedupKey = `${leftName.toLowerCase()}|${rightClass.seat ?? ''}|${rightClass.title.toLowerCase()}`;
        if (!looksPersonal(quote) && !seen.has(dedupKey)) {
          seen.add(dedupKey);
          out.push({
            name: leftName,
            title: rightClass.title,
            role: rightClass.role,
            seat: rightClass.seat,
            termStart: term?.start ?? null,
            termEnd: term?.end ?? null,
            recordKey: null,
            sortIndex: null,
            sourceKind: 'formatted_text',
            quote,
          });
        }
        continue;
      }
    }

    // 3. Inline prefix without punctuation (`Mayor Avery Quill`, `Vice Mayor Blake Marrow`,
    //    `Recorder / Treasurer Casey Vale`, `Ward 5 Council Member Jordan Reed`).
    const inlinePrefix =
      /^((?:(?:ward\s+\d+|district\s+\d+|at[- ]large)\s+)?(?:vice[- ]?mayor|deputy[- ]?mayor|mayor|council\s+vice[- ]?president|(?:city\s+|town\s+)?recorder\s*(?:[/&-]|and)\s*treasurer|(?:city\s+|town\s+)?recorder|council[- ]?(?:member|man|woman|person|lor|or)|councilmember)(?:\s+(?:ward\s+\d+|district\s+\d+|at[- ]large))?)\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})$/iu.exec(
        noTerm,
      );
    if (inlinePrefix?.[1] && inlinePrefix[2]) {
      const cls = classifyWebsiteBuilderTitle(inlinePrefix[1]);
      const name = cleanCandidatePersonName(inlinePrefix[2]);
      if (cls !== null && name !== null) {
        const quote = words(`${inlinePrefix[1]} ${name}`);
        const dedupKey = `${name.toLowerCase()}|${cls.seat ?? ''}|${cls.title.toLowerCase()}`;
        if (!looksPersonal(quote) && !seen.has(dedupKey)) {
          seen.add(dedupKey);
          out.push({
            name,
            title: cls.title,
            role: cls.role,
            seat: cls.seat,
            termStart: term?.start ?? null,
            termEnd: term?.end ?? null,
            recordKey: null,
            sortIndex: null,
            sourceKind: 'formatted_text',
            quote,
          });
        }
        continue;
      }
    }

    // 4. Stacked two-line blocks: Role line followed by Name line, OR Name line followed by Role line.
    if (i + 1 < lines.length) {
      const nextLine = stripWebsiteBuilderAddressSuffix(lines[i + 1] ?? '');
      const roleHere = classifyWebsiteBuilderTitle(noTerm);
      const nameNext = cleanCandidatePersonName(nextLine);
      if (roleHere !== null && nameNext !== null) {
        const nextTerm = termFromText(lines[i + 2] ?? '');
        const quote = words(`${noTerm} ${nameNext}`);
        const dedupKey = `${nameNext.toLowerCase()}|${roleHere.seat ?? ''}|${roleHere.title.toLowerCase()}`;
        if (!looksPersonal(quote) && !seen.has(dedupKey)) {
          seen.add(dedupKey);
          out.push({
            name: nameNext,
            title: roleHere.title,
            role: roleHere.role,
            seat: roleHere.seat,
            termStart: nextTerm?.start ?? term?.start ?? null,
            termEnd: nextTerm?.end ?? term?.end ?? null,
            recordKey: null,
            sortIndex: null,
            sourceKind: 'formatted_text',
            quote,
          });
        }
        i += 1;
        continue;
      }
      const nameHere = cleanCandidatePersonName(noTerm);
      const roleNext = classifyWebsiteBuilderTitle(nextLine);
      if (nameHere !== null && roleNext !== null) {
        const nextTerm = termFromText(lines[i + 2] ?? '') ?? termFromText(nextLine);
        const quote = words(`${nameHere} ${nextLine}`);
        const dedupKey = `${nameHere.toLowerCase()}|${roleNext.seat ?? ''}|${roleNext.title.toLowerCase()}`;
        if (!looksPersonal(quote) && !seen.has(dedupKey)) {
          seen.add(dedupKey);
          out.push({
            name: nameHere,
            title: roleNext.title,
            role: roleNext.role,
            seat: roleNext.seat,
            termStart: nextTerm?.start ?? null,
            termEnd: nextTerm?.end ?? null,
            recordKey: null,
            sortIndex: null,
            sourceKind: 'formatted_text',
            quote,
          });
        }
        i += 1;
      }
    }
  }
}

type FieldMapping = {
  readonly nameKeys: readonly string[];
  readonly titleKeys: readonly string[];
  readonly seatKeys: readonly string[];
  readonly termKeys: readonly string[];
  readonly droppedCount: number;
};

function resolveItemFieldMapping(itemFields: readonly unknown[]): FieldMapping | null {
  const nameKeys: string[] = [];
  const titleKeys: string[] = [];
  const seatKeys: string[] = [];
  const termKeys: string[] = [];
  let droppedCount = 0;

  for (const field of itemFields) {
    if (!isPlainObject(field)) return null;
    const id =
      typeof field['id'] === 'string'
        ? field['id']
        : typeof field['key'] === 'string'
          ? field['key']
          : typeof field['fieldKey'] === 'string'
            ? field['fieldKey']
            : typeof field['fieldId'] === 'string'
              ? field['fieldId']
              : null;
    const labelRaw =
      typeof field['label'] === 'string'
        ? field['label']
        : typeof field['name'] === 'string'
          ? field['name']
          : typeof field['title'] === 'string'
            ? field['title']
            : '';
    if (id === null) return null;
    const label = words(labelRaw);
    if (DROPPED_FIELD_LABEL_RE.test(label) || DROPPED_FIELD_KEY_RE.test(id)) {
      droppedCount += 1;
      continue;
    }
    if (/^(?:full\s+)?name$/iu.test(label)) {
      nameKeys.push(id);
    } else if (/^(?:job\s+title|title|role|position|office)$/iu.test(label)) {
      titleKeys.push(id);
    } else if (/^(?:ward|district|seat|precinct|area)$/iu.test(label)) {
      seatKeys.push(id);
    } else if (/^term(?:\s+(?:end|expires?|dates?))?$/iu.test(label)) {
      termKeys.push(id);
    } else {
      droppedCount += 1;
    }
  }

  return { nameKeys, titleKeys, seatKeys, termKeys, droppedCount };
}

function readStringField(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && words(val) !== '') {
      return words(val);
    }
    if (isPlainObject(val) && typeof val['value'] === 'string' && words(val['value']) !== '') {
      return words(val['value']);
    }
  }
  return null;
}

function extractSortIndex(record: Record<string, unknown>): number | null {
  for (const key of ['sortIndex', 'sort_index', 'order', 'index'] as const) {
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
  }
  return null;
}

/**
 * Extracts governing-body members from a static WebsiteBuilder JSON payload (or JS object literal
 * assignment). Preserves `recordKey`, never collapses repeated `sortIndex` values as duplicates,
 * drops descriptions/images/private contacts in memory, and quarantines on unexpected schema.
 */
export function extractWebsiteBuilderRoster(
  payload: string | Record<string, unknown>,
): WebsiteBuilderRosterResult {
  let root: Record<string, unknown>;
  if (typeof payload === 'string') {
    const parsed = parseWebsiteBuilderJsonPayload(payload);
    if (!parsed.ok) {
      return {
        ok: false,
        quarantined: true,
        reason: parsed.reason,
        members: [],
        droppedFields: 0,
      };
    }
    root = parsed.data;
  } else if (isPlainObject(payload)) {
    root = payload;
  } else {
    return {
      ok: false,
      quarantined: true,
      reason: 'unexpected_schema',
      members: [],
      droppedFields: 0,
    };
  }

  const members: WebsiteBuilderRosterMember[] = [];
  const seenFormatted = new Set<string>();
  const seenRecordKeys = new Set<string>();
  let droppedFields = 0;
  const state = { schemaQuarantined: false };
  let visited = 0;

  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_WALK_DEPTH || visited >= MAX_WALK_NODES || state.schemaQuarantined) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (!isPlainObject(node)) return;
    visited += 1;

    // Count & ignore dropped private/media fields at this node.
    for (const key of Object.keys(node)) {
      if (DROPPED_FIELD_KEY_RE.test(key)) {
        droppedFields += 1;
      }
    }

    // 1. `elementProperties.formattedText` role blocks.
    const props = isPlainObject(node['elementProperties']) ? node['elementProperties'] : null;
    if (props !== null && typeof props['formattedText'] === 'string') {
      extractMembersFromFormattedText(props['formattedText'], members, seenFormatted);
    }

    // 2. `itemFields` + `dataInfo.currentData` (may live directly on node or inside elementProperties).
    const rawItemFields =
      node['itemFields'] !== undefined ? node['itemFields'] : props?.['itemFields'];
    const rawDataInfo = node['dataInfo'] !== undefined ? node['dataInfo'] : props?.['dataInfo'];
    if (rawItemFields !== undefined || rawDataInfo !== undefined) {
      if (rawItemFields !== undefined && !Array.isArray(rawItemFields)) {
        state.schemaQuarantined = true;
        return;
      }
      if (rawDataInfo !== undefined && !isPlainObject(rawDataInfo)) {
        state.schemaQuarantined = true;
        return;
      }
      if (Array.isArray(rawItemFields) && isPlainObject(rawDataInfo)) {
        const currentData = rawDataInfo['currentData'];
        if (
          currentData !== undefined &&
          !Array.isArray(currentData) &&
          !isPlainObject(currentData)
        ) {
          state.schemaQuarantined = true;
          return;
        }
        const mapping = resolveItemFieldMapping(rawItemFields);
        if (mapping === null) {
          state.schemaQuarantined = true;
          return;
        }
        droppedFields += mapping.droppedCount;
        if (
          mapping.nameKeys.length > 0 &&
          mapping.titleKeys.length > 0 &&
          currentData !== undefined
        ) {
          const entries: readonly (readonly [string, Record<string, unknown>])[] = Array.isArray(
            currentData,
          )
            ? currentData
                .map((rec, idx) => {
                  if (!isPlainObject(rec)) return null;
                  const rk =
                    typeof rec['recordKey'] === 'string'
                      ? rec['recordKey']
                      : typeof rec['id'] === 'string'
                        ? rec['id']
                        : typeof rec['key'] === 'string'
                          ? rec['key']
                          : `row_${String(idx)}`;
                  return [rk, rec] as const;
                })
                .filter((pair): pair is readonly [string, Record<string, unknown>] => pair !== null)
            : Object.entries(currentData)
                .filter(([, rec]) => isPlainObject(rec))
                .map(([rk, rec]) => [rk, rec as Record<string, unknown>] as const);

          for (const [recordKey, rec] of entries) {
            // Drop any private/description/image fields on the record in memory.
            for (const k of Object.keys(rec)) {
              if (DROPPED_FIELD_KEY_RE.test(k)) droppedFields += 1;
            }
            const rawName = readStringField(rec, mapping.nameKeys);
            const rawTitle = readStringField(rec, mapping.titleKeys);
            const rawSeat = readStringField(rec, mapping.seatKeys);
            const rawTerm = readStringField(rec, mapping.termKeys);
            if (rawName === null || rawTitle === null) continue;

            const name = cleanCandidatePersonName(rawName);
            const classified = classifyWebsiteBuilderTitle(rawTitle);
            if (name === null || classified === null) continue;

            // Preserve printed ward/seat label without reindexing by array position or sortIndex.
            const seat = extractPrintedSeat(rawSeat) ?? classified.seat;
            const term = rawTerm !== null ? termFromText(rawTerm) : termFromText(rawTitle);
            const sortIndex = extractSortIndex(rec);
            const quote = words([name, classified.title, seat].filter(Boolean).join(' '));
            if (looksPersonal(quote)) continue;

            // Deduplicate ONLY by recordKey (never collapsing distinct records that share sortIndex!).
            if (seenRecordKeys.has(recordKey)) continue;
            seenRecordKeys.add(recordKey);

            members.push({
              name,
              title: classified.title,
              role: classified.role,
              seat,
              termStart: term?.start ?? null,
              termEnd: term?.end ?? null,
              recordKey,
              sortIndex,
              sourceKind: 'item_fields',
              quote,
            });
          }
        }
      }
    }

    // Recurse into WebsiteBuilder layout containers (`structures`, `childElements`, `children`, `pages`).
    for (const childKey of [
      'structures',
      'childElements',
      'children',
      'elements',
      'pages',
    ] as const) {
      if (node[childKey] !== undefined) {
        walk(node[childKey], depth + 1);
      }
    }
  };

  walk(root, 0);

  if (state.schemaQuarantined) {
    return {
      ok: false,
      quarantined: true,
      reason: 'unexpected_schema',
      members: [],
      droppedFields,
    };
  }

  if (members.length === 0) {
    return {
      ok: false,
      quarantined: false,
      reason: 'no_roster_blocks',
      members: [],
      droppedFields,
    };
  }

  return {
    ok: true,
    quarantined: false,
    reason: null,
    members,
    droppedFields,
  };
}

/**
 * Adapter for `members.ts`: inspects inline static WebsiteBuilder JSON `<script>` blocks when
 * embedded directly in a municipal HTML page and emits grounded, contact-free members.
 */
export function readWebsiteBuilderFoundMembers(
  rawHtml: string,
  keys: TextKeys,
): WebsiteBuilderFoundMember[] {
  if (!/(?:structures|childElements|dataInfo|wzukusers)/u.test(rawHtml)) return [];
  const $ = load(rawHtml);
  const out: WebsiteBuilderFoundMember[] = [];
  $('script').each((_, el) => {
    if (out.length > 0) return;
    const text = $(el).text().trim();
    if (text === '' || (!text.includes('structures') && !text.includes('dataInfo'))) return;
    const parsed = extractWebsiteBuilderRoster(text);
    if (!parsed.ok) return;
    for (const m of parsed.members) {
      const candidateQuote = isQuoteGrounded(m.quote, keys)
        ? m.quote
        : isQuoteGrounded(m.name, keys)
          ? m.name
          : null;
      if (candidateQuote === null || looksPersonal(candidateQuote)) continue;
      out.push({
        family: 'websitebuilder',
        nameText: m.name,
        titleText: m.title,
        seatText: m.seat,
        term:
          m.termStart !== null || m.termEnd !== null
            ? { start: m.termStart, end: m.termEnd }
            : null,
        memberPage: null,
        quote: candidateQuote,
        termQuote:
          m.termEnd !== null && isQuoteGrounded(candidateQuote, keys) ? candidateQuote : null,
      });
    }
  });
  return out;
}
