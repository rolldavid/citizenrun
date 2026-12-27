// Quality guards for vendor-hosted school-board and municipal governing-body pages, plus a
// structured MuniBit `/api/public/mwjsPeople` (`mwjsMemberData`) parser that strips all personal
// contact fields (phone, email, street address) before returning member rows.
import { looksPersonal } from '@citizenrun/shared';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { termFromText, writtenDate } from './terms.ts';

export type BoardMemberCandidate = {
  readonly name: string;
  readonly title: string | null;
  readonly seat: string | null;
  readonly termEnd: string | null;
};

/**
 * Officer-year phrasing such as `"President 2026-2027"`, `"Chair (2026–2027)"`, or
 * `"commencing 2024"` describes an officer appointment year or term start, NOT a seat term-end.
 */
const OFFICER_YEAR_RANGE_RE =
  /\b(?:president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|secretary|treasurer|clerk|mayor\s+pro\s+tem(?:pore)?)\b[\s:,(–-]{0,6}(?:20\d{2})\s*[-–—/]\s*(?:20\d{2}|\d{2})\b/iu;

const COMMENCING_YEAR_RE =
  /\b(?:commencing|beginning|starting|effective|since)\s+(?:[A-Za-z]+\s+)?20\d{2}\b/iu;

/**
 * True when a date range or year phrase in a member line is an officer tenure year (e.g.
 * `"President 2026-2027"`) or a start phrase (`"commencing 2024"`) that must NOT be recorded as
 * the member's seat `termEnd`.
 */
export function isNonTermEndDatePhrase(text: string): boolean {
  const clean = words(text);
  return OFFICER_YEAR_RANGE_RE.test(clean) || COMMENCING_YEAR_RE.test(clean);
}

/**
 * Filters a list of extracted board-member candidates so unmarked names (having no title, seat,
 * or term printed beside them) are dropped unless the total candidate count exactly matches the
 * governing body's known board size.
 */
export function filterUnmarkedBoardCandidates<T extends BoardMemberCandidate>(
  candidates: readonly T[],
  knownBoardSize: number | null | undefined,
): {
  readonly kept: readonly T[];
  readonly droppedUnmarked: number;
} {
  if (candidates.length === 0) return { kept: [], droppedUnmarked: 0 };
  const exactSizeMatch =
    knownBoardSize !== null &&
    knownBoardSize !== undefined &&
    knownBoardSize > 0 &&
    candidates.length === knownBoardSize;
  if (exactSizeMatch) {
    return { kept: [...candidates], droppedUnmarked: 0 };
  }
  const kept: T[] = [];
  let droppedUnmarked = 0;
  for (const candidate of candidates) {
    const hasMarker =
      (candidate.title !== null && candidate.title.trim() !== '') ||
      (candidate.seat !== null && candidate.seat.trim() !== '') ||
      (candidate.termEnd !== null && candidate.termEnd.trim() !== '');
    if (hasMarker) {
      kept.push(candidate);
    } else {
      droppedUnmarked += 1;
    }
  }
  return { kept, droppedUnmarked };
}

function isDateBefore(termEnd: string, readOn: string): boolean {
  const cleanEnd = termEnd.trim();
  const cleanRead = readOn.trim();
  if (/^\d{4}$/.test(cleanEnd)) {
    return Number(cleanEnd) < Number(cleanRead.slice(0, 4));
  }
  if (/^\d{4}-\d{2}$/.test(cleanEnd)) {
    return cleanEnd < cleanRead.slice(0, 7);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
    return cleanEnd < cleanRead.slice(0, 10);
  }
  return false;
}

/**
 * True when a board page prints term-end dates for at least two members and EVERY printed term
 * has already expired prior to `readOn` — indicating a stale/unupdated board page that should be
 * held rather than published as current.
 */
export function isEntireBoardExpired(
  members: readonly { readonly termEnd: string | null }[],
  readOn: string,
): boolean {
  const dated = members.filter((m) => m.termEnd !== null && m.termEnd.trim() !== '');
  if (dated.length < 2) return false;
  return dated.every((m) => isDateBefore(m.termEnd ?? '', readOn));
}

export type MuniBitCategoryRole = {
  readonly category: string | null;
  readonly itemText: string | null;
};

export type MuniBitMember = {
  readonly name: HolderName;
  readonly itemText: string | null;
  readonly category: string | null;
  readonly categoryRoles: readonly MuniBitCategoryRole[];
  readonly ward: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly photoUrl: string | null;
};

const WARD_RE =
  /\b((?:Ward|District|Seat|Position|Precinct)\s*(?:#|No\.?\s*)?[0-9A-Za-z]+|At[- ]Large)\b/iu;

const INLINE_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;

const MUNIBIT_TITLE_PREFIX_RE =
  /^(?:(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Prof\.?|Mr\.?|Mrs\.?|Ms\.?|Miss|Mayor|Deputy\s+Mayor|Vice\s+Mayor|Supervisor|Town\s+Supervisor|Trustee|Council(?:person|member|man|woman))\s+)+/iu;
const MUNIBIT_CREDENTIAL_SUFFIX_RE =
  /(?:,?\s+(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|CPA|CFE|MBA|MPA|PE|P\.E\.|AICP|CMC|MMC))+$/iu;

const MUNIBIT_NON_PERSON_RE =
  /\b(?:vacan(?:t|cy)|open\s+(?:seat|spot|position)|unfilled|tbd|to\s+be\s+(?:announced|determined|elected|filled)|board\s+of\s+elections?|town\s+of\b|village\s+of\b|city\s+of\b|county\s+of\b|department\s+of\b|clerk(?:'s)?\s+office|town\s+hall|village\s+hall|city\s+hall|office\s+of\b|hotline)\b/iu;

const TO_PRESENT_RE = /(?:\b(?:to|through|thru)|[-–—])\s*present\b/iu;
const TRAILING_MONTH_YEAR_RE =
  /(?:-|–|—|:|\|)\s*((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{4})\s*$/iu;
const DOT_DATE_TO_PRESENT_RE =
  /\b(\d{1,2})\.(?:(\d{1,2})\.)?(\d{2}|\d{4})\s*(?:-|–|—|\bto\b)\s*present\b/iu;

function stripContactText(raw: string): string {
  return words(raw.replace(INLINE_EMAIL_RE, ' ').replace(INLINE_PHONE_RE, ' '));
}

function cleanMuniBitPersonName(raw: string): string {
  const stripped = stripContactText(raw.replace(/<[^>]+>/gu, ' '))
    .replace(MUNIBIT_TITLE_PREFIX_RE, '')
    .replace(MUNIBIT_CREDENTIAL_SUFFIX_RE, '');
  return words(stripped);
}

function parseMuniBitTerm(itemText: string | null): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  if (itemText === null || itemText.trim() === '') {
    return { termStart: null, termEnd: null };
  }
  const normalized = words(itemText.replace(/,(\d{4})\b/gu, ', $1'));
  if (isNonTermEndDatePhrase(normalized)) {
    return { termStart: null, termEnd: null };
  }
  if (TO_PRESENT_RE.test(normalized)) {
    const dotMatch = DOT_DATE_TO_PRESENT_RE.exec(normalized);
    if (dotMatch !== null) {
      const month = Number(dotMatch[1]);
      const day = dotMatch[2] === undefined ? null : Number(dotMatch[2]);
      const rawYear = dotMatch[3] ?? '';
      const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
      if (month >= 1 && month <= 12 && year >= 1950 && year <= 2100) {
        const mm = String(month).padStart(2, '0');
        const start =
          day !== null && day >= 1 && day <= 31
            ? `${String(year)}-${mm}-${String(day).padStart(2, '0')}`
            : `${String(year)}-${mm}`;
        return { termStart: start, termEnd: null };
      }
    }
    return { termStart: null, termEnd: null };
  }
  const parsed = termFromText(normalized);
  if (parsed !== null) {
    return { termStart: parsed.start, termEnd: parsed.end };
  }
  const trailingMonth = TRAILING_MONTH_YEAR_RE.exec(normalized);
  if (trailingMonth?.[1] !== undefined) {
    const end = writtenDate(trailingMonth[1]);
    if (end !== null) {
      return { termStart: null, termEnd: end };
    }
  }
  return { termStart: null, termEnd: null };
}

function safePhotoUrl(raw: unknown, baseOrigin?: string): string | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const parsed = baseOrigin ? new URL(raw.trim(), baseOrigin) : new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    parsed.protocol = 'https:';
    return parsed.href;
  } catch {
    return null;
  }
}

const MUNIBIT_SCRIPT_RE = /(?:https?:\/\/[^"'\s<>]+)?\/api\/public\/mwjsPeople(?:\?[^"'\s<>]*)?/giu;

/**
 * Extracts `/api/public/mwjsPeople?...` script URLs from a MuniBit board page's HTML, resolving
 * every URL onto the unit's own origin (never `app.membershipware.com`) and deduplicating
 * widgets by their `eb` query parameter while preferring URLs that carry `tn=`.
 */
export function extractMuniBitScriptUrls(html: string, pageUrl: string): readonly string[] {
  let origin: string;
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return [];
    origin = `https://${parsed.host}`;
  } catch {
    return [];
  }

  const byBlock = new Map<string, { url: string; hasTenant: boolean }>();
  const order: string[] = [];

  for (const match of html.matchAll(MUNIBIT_SCRIPT_RE)) {
    const raw = match[0].replace(/&amp;/giu, '&').trim();
    if (raw === '') continue;
    let parsed: URL;
    try {
      parsed = new URL(raw, origin);
    } catch {
      continue;
    }
    if (!parsed.pathname.toLowerCase().endsWith('/api/public/mwjspeople')) continue;
    const ownUrl = `${origin}${parsed.pathname}${parsed.search}`;
    const eb = parsed.searchParams.get('eb');
    const blockKey = eb !== null && eb !== '' ? `eb:${eb}` : ownUrl;
    const hasTenant = parsed.searchParams.has('tn');
    const existing = byBlock.get(blockKey);
    if (existing === undefined) {
      byBlock.set(blockKey, { url: ownUrl, hasTenant });
      order.push(blockKey);
    } else if (!existing.hasTenant && hasTenant) {
      byBlock.set(blockKey, { url: ownUrl, hasTenant });
    }
  }

  return order.map((key) => byBlock.get(key)?.url ?? '').filter((u) => u !== '');
}

function cleanItemTextValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripContactText(raw.replace(/<[^>]+>/gu, ' '));
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  return cleaned;
}

/**
 * Parses MuniBit `/api/public/mwjsPeople` payloads (either raw JSON or HTML/JS embedding
 * `mwjsMemberData = {...}` / `[...]`), reading live `people[].personName`,
 * `people[].cats[].ItemText` matched against `categories[].catId`, and `people[].personPhoto`
 * (plus legacy flat arrays) while dropping category headers, vacant placeholders, organizations,
 * phone numbers, email addresses, street addresses, and bios immediately.
 */
export function parseMuniBitMembers(
  rawPayload: string,
  baseOrigin?: string,
): readonly MuniBitMember[] {
  let jsonText = rawPayload.trim();
  const markerIdx = jsonText.indexOf('mwjsMemberData');
  if (markerIdx !== -1 && !jsonText.startsWith('[') && !jsonText.startsWith('{')) {
    const startBracket = jsonText.indexOf('[', markerIdx);
    const startBrace = jsonText.indexOf('{', markerIdx);
    const start =
      startBracket !== -1 && (startBrace === -1 || startBracket < startBrace)
        ? startBracket
        : startBrace;
    if (start === -1) return [];
    const open = jsonText[start];
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < jsonText.length; i += 1) {
      const ch = jsonText[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end === -1) return [];
    jsonText = jsonText.slice(start, end);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }

  const catById = new Map<string, string>();
  let list: unknown[];
  if (Array.isArray(parsed)) {
    list = parsed as unknown[];
  } else if (parsed !== null && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    if (Array.isArray(root['categories'])) {
      for (const cat of root['categories'] as unknown[]) {
        if (cat === null || typeof cat !== 'object') continue;
        const c = cat as Record<string, unknown>;
        const catId = typeof c['catId'] === 'string' ? c['catId'].trim() : '';
        const catName = typeof c['name'] === 'string' ? words(c['name']) : '';
        if (catId !== '' && catName !== '') {
          catById.set(catId, catName);
        }
      }
    }
    // Live MuniBit payloads store members under `people[]` and category headings under
    // `categories[]` (which use `name`). Never iterate `categories[]` as people.
    if (Array.isArray(root['people'])) {
      list = root['people'] as unknown[];
    } else if (Array.isArray(root['members'])) {
      list = root['members'] as unknown[];
    } else {
      list = [];
    }
  } else {
    return [];
  }

  const out: MuniBitMember[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawName =
      typeof obj['personName'] === 'string' && obj['personName'].trim() !== ''
        ? obj['personName']
        : [obj['personFirst'], obj['personLast']]
            .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
            .join(' ') ||
          (typeof obj['name'] === 'string'
            ? obj['name']
            : typeof obj['fullName'] === 'string'
              ? obj['fullName']
              : [obj['firstName'], obj['lastName']]
                  .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
                  .join(' '));
    const preClean = stripContactText(rawName.replace(/<[^>]+>/gu, ' '));
    if (preClean === '' || looksPersonal(preClean) || MUNIBIT_NON_PERSON_RE.test(preClean)) {
      continue;
    }
    const cleanName = cleanMuniBitPersonName(preClean);
    if (cleanName === '' || looksPersonal(cleanName) || MUNIBIT_NON_PERSON_RE.test(cleanName)) {
      continue;
    }
    const holder = holderName(cleanName);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const categoryRoles: MuniBitCategoryRole[] = [];
    const seenRoleKey = new Set<string>();
    const rawCats = Array.isArray(obj['cats']) ? (obj['cats'] as unknown[]) : [];
    if (rawCats.length > 0) {
      const matched: MuniBitCategoryRole[] = [];
      const fallback: MuniBitCategoryRole[] = [];
      for (const rawCat of rawCats) {
        if (rawCat === null || typeof rawCat !== 'object') continue;
        const c = rawCat as Record<string, unknown>;
        const eItemId = typeof c['eItemId'] === 'string' ? c['eItemId'].trim() : '';
        const itemText = cleanItemTextValue(c['ItemText'] ?? c['itemText']);
        const matchedCategory = eItemId !== '' ? (catById.get(eItemId) ?? null) : null;
        if (matchedCategory !== null) {
          const rk = `${matchedCategory.toLowerCase()}|${(itemText ?? '').toLowerCase()}`;
          if (!seenRoleKey.has(rk)) {
            seenRoleKey.add(rk);
            matched.push({ category: matchedCategory, itemText });
          }
        } else if (itemText !== null) {
          fallback.push({ category: null, itemText });
        }
      }
      if (matched.length > 0) {
        categoryRoles.push(...matched);
      } else if (catById.size === 0 && fallback.length > 0) {
        categoryRoles.push(...fallback);
      }
    }

    const legacyItemText = cleanItemTextValue(obj['itemText'] ?? obj['title'] ?? obj['position']);
    if (categoryRoles.length === 0 && legacyItemText !== null) {
      categoryRoles.push({ category: null, itemText: legacyItemText });
    }

    const primaryRole = categoryRoles.find((r) => r.itemText !== null) ?? categoryRoles[0] ?? null;
    const safeItemText = primaryRole?.itemText ?? null;
    const category = primaryRole?.category ?? null;
    const ward = safeItemText !== null ? (WARD_RE.exec(safeItemText)?.[1] ?? null) : null;
    const { termStart, termEnd } = parseMuniBitTerm(safeItemText);
    const photoUrl = safePhotoUrl(
      obj['personPhoto'] ?? obj['photo'] ?? obj['image'] ?? obj['photoUrl'],
      baseOrigin,
    );

    const key = `${holder.full.toLowerCase()}|${(category ?? '').toLowerCase()}|${(ward ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      name: holder,
      itemText: safeItemText,
      category,
      categoryRoles,
      ward,
      termStart,
      termEnd,
      photoUrl,
    });
  }
  return out;
}
