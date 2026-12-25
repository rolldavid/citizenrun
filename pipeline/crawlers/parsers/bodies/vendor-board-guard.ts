// Quality guards for vendor-hosted school-board and municipal governing-body pages, plus a
// structured MuniBit `/api/public/mwjsPeople` (`mwjsMemberData`) parser that strips all personal
// contact fields (phone, email, street address) before returning member rows.
import { looksPersonal } from '@citizenrun/shared';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';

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

export type MuniBitMember = {
  readonly name: HolderName;
  readonly itemText: string | null;
  readonly ward: string | null;
  readonly photoUrl: string | null;
};

const WARD_RE =
  /\b((?:Ward|District|Seat|Position|Precinct)\s*(?:#|No\.?\s*)?[0-9A-Za-z]+|At[- ]Large)\b/iu;

const INLINE_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;

function stripContactText(raw: string): string {
  return words(raw.replace(INLINE_EMAIL_RE, ' ').replace(INLINE_PHONE_RE, ' '));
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

/**
 * Parses MuniBit `/api/public/mwjsPeople` payloads (either raw JSON or HTML/JS embedding
 * `mwjsMemberData = [...]`), keeping ONLY name, item text/ward, and photo URL while dropping
 * phone numbers, email addresses, and street addresses immediately.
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

  const list: unknown[] = Array.isArray(parsed)
    ? (parsed as unknown[])
    : parsed !== null && typeof parsed === 'object'
      ? Object.values(parsed as Record<string, unknown>).flatMap((v): unknown[] =>
          Array.isArray(v) ? (v as unknown[]) : [v],
        )
      : [];

  const out: MuniBitMember[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawName =
      typeof obj['name'] === 'string'
        ? obj['name']
        : typeof obj['fullName'] === 'string'
          ? obj['fullName']
          : [obj['firstName'], obj['lastName']]
              .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
              .join(' ');
    const cleanName = stripContactText(rawName);
    if (cleanName === '' || looksPersonal(cleanName)) continue;
    const holder = holderName(cleanName);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const rawItemText =
      typeof obj['itemText'] === 'string'
        ? obj['itemText']
        : typeof obj['title'] === 'string'
          ? obj['title']
          : typeof obj['position'] === 'string'
            ? obj['position']
            : '';
    const cleanedItem = stripContactText(rawItemText.replace(/<[^>]+>/g, ' '));
    const safeItemText = cleanedItem !== '' && !looksPersonal(cleanedItem) ? cleanedItem : null;
    const ward = safeItemText !== null ? (WARD_RE.exec(safeItemText)?.[1] ?? null) : null;
    const photoUrl = safePhotoUrl(obj['photo'] ?? obj['image'] ?? obj['photoUrl'], baseOrigin);

    const key = `${holder.full.toLowerCase()}|${(ward ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({ name: holder, itemText: safeItemText, ward, photoUrl });
  }
  return out;
}
