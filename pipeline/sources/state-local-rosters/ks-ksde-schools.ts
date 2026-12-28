// Kansas Unified School District (USD) Board of Education members from the Kansas State
// Department of Education (KSDE) Budget-at-a-Glance Profile PDFs published under K.S.A. 72-1167(j):
//   - District index: https://datacentral.ksde.gov/scripts/services/dataService.svc/orgsByYear?progYear=2027
//   - District PDF:   https://www.ksde.gov/Portals/0/School%20Finance/budget/Budget_at_a_Glance/26-27_Summary/Profile{NNN}-2027.pdf
//
// Each district PDF prints a `Board Members` section followed by `Key Staff`. Fort Leavenworth
// (USD 207) has an appointed board under K.S.A. 72-1210(a) and is excluded. Many profiles print
// home street addresses, cities, phones, and personal emails beside board member names; all
// contact fields are stripped immediately in memory during PDF parsing so zero PII ever touches
// rows, quotes, unread notes, or logs, and every output row passes `cleanRows`.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ks-ksde-school-boards'] as const;

export const KS_KSDE_YEAR = '2027';
export const KS_KSDE_ORGS_URL = `https://datacentral.ksde.gov/scripts/services/dataService.svc/orgsByYear?progYear=${KS_KSDE_YEAR}`;

/** Builds the KSDE 2026-27 Budget-at-a-Glance Profile PDF URL for a 3-digit USD number. */
export function ksdeProfileUrl(usdNumber: string, progYear: string = KS_KSDE_YEAR): string {
  const digits = usdNumber.replace(/\D/gu, '').slice(-3).padStart(3, '0');
  const prevShort = String((Number(progYear) - 1) % 100).padStart(2, '0');
  const curShort = String(Number(progYear) % 100).padStart(2, '0');
  return `https://www.ksde.gov/Portals/0/School%20Finance/budget/Budget_at_a_Glance/${prevShort}-${curShort}_Summary/Profile${digits}-${progYear}.pdf`;
}

/** USD 207 (Fort Leavenworth) has an appointed board under K.S.A. 72-1210(a) and is excluded. */
export const KS_KSDE_EXCLUDED_USDS: ReadonlySet<string> = new Set(['207']);

export const KS_KSDE_SCHOOL_BOARDS: DirectorySource = {
  key: 'ks-ksde-school-boards',
  state: 'KS',
  name: 'Kansas State Department of Education Budget-at-a-Glance School Board Profiles',
  publisher: 'Kansas State Department of Education',
  url: KS_KSDE_ORGS_URL,
  hosts: ['datacentral.ksde.gov', 'www.ksde.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://datacentral.ksde.gov/budget.aspx',
    sentence:
      'Budget profiles published online by the Kansas State Department of Education under K.S.A. 72-1167(j) with no restriction on public reuse.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Reads the KSDE annual district index and each Unified School District Budget-at-a-Glance Profile PDF (excluding USD 207 Fort Leavenworth), keeping boards with 5 to 7 clean member names between Board Members and Key Staff while stripping all home addresses, phones, and emails in memory.',
};

const MAX_INDEX_BYTES = 2_000_000;
const MAX_PDF_BYTES = 10_000_000;
const SAME_LINE_PT = 3.5;
const COLUMN_SPLIT_GAP = 170;
const MIN_BOARD_MEMBERS = 5;
const MAX_BOARD_MEMBERS = 7;

const IsoDateSchema = z.iso.date();

const BOARD_START_RE =
  /^(?:USD\s+#?\d+\s+)?(?:Board\s+(?:of\s+Education\s+)?Members|Board\s+of\s+Education|School\s+Board(?:\s+Members)?)\s*:?\s*$/iu;

const BOARD_END_RE =
  /^(?:Key\s+(?:Administrative\s+)?Staff|Other\s+Key\s+(?:Staff|Contacts)|Staff\s*:?$|USD\s+#?\d+\s+Leadership\b|Building\s+and\s+Department\s+Contacts\b|Prepared\s+by\s*:?$|Administration\b|Superintendent\b|District\s+(?:Office(?:\s+(?:Budget\s+)?Staff)?|Contact|Administration|Staff|Information)(?:\s*:|\s*$)|Schools\b|Buildings?\b|Enrollment\b|Budget\s+(?:Summary|Profile|at\s+a\s+Glance)\b|Mill\s+Levy\b|Assessed\s+Valuation\b|General\s+Fund\b|Table\s+of\s+Contents\b|Accomplishments\b|The\s+District['’]s\s+Accomplishments\b)/iu;

const STAFF_OR_SKIP_RE =
  /\b(?:superintendent|assistant\s+superintendent|clerk|treasurer|business\s+manager|finance\s+director|principal|attorney|counsel|secretary|administrative\s+assistant|vacan\w*|unfilled|open|tbd|tba|pending|none|n\/a|unknown|interim|acting|former|resigned)\b/iu;

const TABLE_HEADER_RE =
  /^(?:position|pos\.?|district|dist\.?|seat|area|name|board\s+members?|members?|role|title|address|phone(?:\s+number)?|email|e-mail|term(?:\s+expir\w*)?)(?:[\s,/|:-]+(?:position|pos\.?|district|dist\.?|seat|area|name|board\s+members?|members?|role|title|address|phone(?:\s+number)?|email|e-mail|term(?:\s+expir\w*)?))+$/iu;

const CONTACT_LINE_RE =
  /(?:@|https?:\/\/|www\.|\bP\.?\s*O\.?\s*Box\b|\bBox\s+\d+\b|\bRR\s*\d|\bR\.?R\.?\s*\d|\bRoute\s+\d|\bHwy\.?\s+\d|\bKS\.?\s+\d{5}\b|\bKansas\s+\d{5}\b|,\s*(?:KS\.?|Kansas)(?:\b|$)|\b\d{5}(?:-\d{4})?\b|\(\d{3}\)\s*\d{3}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|^\d{3}-\d{4}$|^\d{1,6}\s*[A-Za-z]|^(?:e-?mail|phone|ph\.?#?|cell|fax|address|mailing\s+address)\s*:?\s*$|^e-?mail\s+|\b[a-z0-9-]+\.(?:org|edu|gov|com|net|us)\b)/iu;

const ROLE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:Board\s+of\s+Education|Board|BOE)\s+Vice\s*[-–—]?\s*President\b/iu, 'Vice President'],
  [/\b(?:Board\s+of\s+Education|Board|BOE)\s+President\b/iu, 'President'],
  [/\bVice\s*[-–—]?\s*President\b/iu, 'Vice President'],
  [
    /\b(?:Vice\s*[-–—]?\s*Pres\.?|V\.?\s*Pres\.?|V\.?\s*P\.?)(?=\s|$|[),;:\-–—])/iu,
    'Vice President',
  ],
  [/\bPresident\b/iu, 'President'],
  [/\bVice\s*[-–—]?\s*Chair(?:person|man|woman)?\b/iu, 'Vice Chair'],
  [/\b(?:Board\s+)?Chair(?:person|man|woman)?\b/iu, 'Chair'],
  [/\(\s*VP\s*\)/iu, 'Vice President'],
  [/\(\s*P\s*\)/iu, 'President'],
];

const SEAT_RE =
  /\b(Member[- ]?At[- ]Large|At[- ]Large|(?:North(?:east|west)?|South(?:east|west)?|East|West)\s+Area|Position\s+#?[0-9A-Za-z]+|Pos\.?\s*#?[0-9A-Za-z]+|Sub[- ]?District\s+#?[0-9A-Za-z]+|Member\s+District\s+#?[0-9A-Za-z]+|District\s+#?[0-9A-Za-z]+|Seat\s+#?[0-9A-Za-z]+|Area\s+#?[0-9A-Za-z]+)\b/iu;

const BOARD_LABEL_RE =
  /\b(?:Board\s+of\s+Education\s+Members?|Board\s+of\s+Education|Board\s+Members?|Members?|Trustee|BOE|USD\s+#?\d+)\b/giu;

const EDGE_PUNCT_RE =
  /^[\u2022\u25CF\u25E6\uF075*\-–—~:=,;|/()[\]]+|[\u2022\u25CF\u25E6\uF075*\-–—~:=,;|/()[\]]+$/gu;

function stripInlineContact(raw: string): string {
  let s = raw;
  // Strip parenthesized email or phone before cutting trailing contact fields.
  s = s.replace(/\(\s*[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]*(?:\.[A-Za-z]{2,})?\s*\)/gu, ' ');
  s = s.replace(/\(\s*(?:\(\d{3}\)\s*|\d{3}[-.\s]?)\d{3}[-.\s]?\d{4}\s*\)/gu, ' ');
  // Cut trailing email (with optional `Email:` label or split lowercase local-part before `@`).
  s = s.replace(
    /(?:[,;:\-–—/|•\uF075~.\u2026\s]+)?\be-?mail\s*:?\s*(?:[A-Za-z0-9._%+-]+\s*)?@.*$/iu,
    '',
  );
  s = s.replace(
    /(?:[,;:\-–—/|•\uF075~.\u2026\s]+)?(?:\b[a-z][a-z0-9._%+-]*\s+@[A-Za-z0-9.-]*|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]*).*$/u,
    '',
  );
  // Cut trailing phone (with optional `Ph.`, `PH#`, `Phone:`, `Cell:`, `C:` prefix).
  s = s.replace(
    /(?:[,;:\-–—/|•\uF075~.\u2026\s]+)?(?:(?:ph\.?#?|phone|cell|tel\.?|[CHW]:)\s*:?\s*)?(?:\(\d{3}\)\s*\d{3}[-.\s]*\d{4}|\b\d{3}[-.\s]+\d{3}[-.\s]+\d{4}\b).*$/iu,
    '',
  );
  // Cut trailing URL, PO Box, rural route, or street address.
  s = s.replace(/(?:[,;:\-–—/|•\uF075~.\u2026\s]+)?(?:https?:\/\/|www\.)\S+.*$/iu, '');
  s = s.replace(
    /(?:[,;:\-–—/|•\uF075~.\u2026\s]+)?(?:\bP\.?\s*O\.?\s*Box\b|\bBox\s+\d+\b|\bR\.?R\.?\s*\d|\bRoute\s+\d).*$/iu,
    '',
  );
  s = s.replace(/(?:\.{3,}|\u2026+)\s*\d{1,6}\s+.*$/u, '');
  s = s.replace(
    /(?:[,;:\-–—/|•\uF075~.\u2026\s]+)\d{1,6}\s+[A-Za-z0-9.'#, -]+(?:\b(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Cir|Circle|Way|Pl|Place|Trl|Trail|Ter|Terrace|Pkwy|Hwy|Highway|Pass|Loop)\b\.?|,\s*(?:KS\.?|Kansas)\b|\b\d{5}\b).*$/iu,
    '',
  );
  // Cut trailing term-expiration metadata or date ranges.
  s = s.replace(/(?:[,;:\-–—/|•\s]+)?\b(?:Term\s+Exp(?:ires?|\.?)|Expires?|Exp\.?)\b.*$/iu, '');
  s = s.replace(
    /(?:[,;:\-–—/|•\s]+)?\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}.*$/iu,
    '',
  );
  return words(s);
}

function isRoleOrSeatOnly(seg: string): boolean {
  let s = seg;
  for (const [pattern] of ROLE_PATTERNS) s = s.replace(pattern, ' ');
  for (let i = 0; i < 3; i += 1) s = s.replace(SEAT_RE, ' ');
  s = s.replace(BOARD_LABEL_RE, ' ');
  return words(s.replace(/[\u2022\u25CF\u25E6\uF075*\-–—~:=,;|/()[\].\u2026]+/gu, ' ')) === '';
}

export type KsdeDistrict = {
  readonly orgNo: string;
  readonly usdNumber: string;
  readonly name: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .replace(/^USD\s*#?\s*\d{3}\s*[-:]?\s*/iu, '')
    .replace(/\s+USD\s*#?\s*\d{3}$/iu, '')
    .replace(/\s+Unified\s+School\s+District(?:\s+#?\d{3})?$/iu, '')
    .trim();
}

/**
 * Parses the KSDE `orgsByYear` WCF JSON payload into normalized Unified School District entries,
 * excluding USD 207 (Fort Leavenworth, appointed board).
 */
export function parseKsdeOrgIndex(rawBody: string): KsdeDistrict[] | null {
  let outer: unknown;
  try {
    outer = JSON.parse(rawBody);
  } catch {
    return null;
  }

  let list: unknown = outer;
  if (outer !== null && typeof outer === 'object' && !Array.isArray(outer) && 'd' in outer) {
    const inner = (outer as { readonly d: unknown }).d;
    if (typeof inner === 'string') {
      try {
        list = JSON.parse(inner);
      } catch {
        return null;
      }
    } else {
      list = inner;
    }
  }

  if (!Array.isArray(list)) return null;

  const seen = new Set<string>();
  const districts: KsdeDistrict[] = [];

  const strField = (v: unknown): string =>
    typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawOrgNo = strField(rec['orgNo'] ?? rec['OrgNo'] ?? rec['org_no']).trim();
    const rawOrgName = strField(
      rec['orgName'] ?? rec['OrgName'] ?? rec['org_name'] ?? rec['name'],
    ).trim();

    const numMatch = /^(?:D0?|USD\s*)?(\d{3})$/iu.exec(rawOrgNo);
    const usdNumber = numMatch?.[1] ?? null;
    if (usdNumber === null) continue;
    if (KS_KSDE_EXCLUDED_USDS.has(usdNumber) || seen.has(usdNumber)) continue;

    const cleanName = normalizeDistrictName(rawOrgName);
    if (cleanName === '' || looksPersonal(cleanName)) continue;

    seen.add(usdNumber);
    districts.push({
      orgNo: rawOrgNo.toUpperCase(),
      usdNumber,
      name: cleanName,
    });
  }

  if (districts.length === 0) return null;
  districts.sort((a, b) => byteOrder(a.usdNumber, b.usdNumber));
  return districts;
}

type PdfLine = {
  readonly y: number;
  readonly minX: number;
  readonly items: readonly PdfItem[];
  readonly text: string;
};

function groupPdfLines(items: readonly PdfItem[]): PdfLine[] {
  const sorted = [...items]
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const line = groups.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (line === undefined) groups.push([item]);
    else line.push(item);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    return {
      y: g[0]?.y ?? 0,
      minX: g[0]?.x ?? 0,
      items: g,
      text: words(g.map((it) => it.str).join(' ')),
    };
  });
}

type PdfSegment = {
  readonly text: string;
  readonly startX: number;
  readonly endX: number;
};

/**
 * Extracts text lines belonging to the `Board Members` column/section on a PDF page, isolating
 * side-by-side `Key Staff` or contact columns when they share the same y-range. Strips inline
 * contact fields before testing each cell so names sharing a cell with an email, phone, or street
 * address are preserved while contact-only cells still drop. Returns an empty list when the
 * section uses a multi-column grid of names so grids are held for review rather than joined.
 */
export function extractKsdeBoardSectionLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  let inSection = false;
  let multiColNameRows = 0;

  for (const page of pages) {
    if (page.length === 0) continue;

    const boardHdr = page.find((it) => BOARD_START_RE.test(words(it.str)));
    const staffHdr = page.find(
      (it) =>
        /^Key\s+Staff\s*:?$/iu.test(words(it.str)) &&
        boardHdr !== undefined &&
        it.x >= boardHdr.x + COLUMN_SPLIT_GAP,
    );

    const filtered =
      boardHdr !== undefined && staffHdr !== undefined
        ? page.filter((it) => it.x < staffHdr.x - 10)
        : page;

    for (const line of groupPdfLines(filtered)) {
      if (BOARD_START_RE.test(line.text)) {
        inSection = true;
        continue;
      }
      if (!inSection) continue;
      if (BOARD_END_RE.test(line.text)) {
        inSection = false;
        break;
      }

      // Split wide horizontal gaps into cells, cut inline contact from each cell before testing
      // for contact/PII, and drop contact-only cells.
      const segObjs: PdfSegment[] = [];
      let currentSeg: PdfItem[] = [];
      for (const item of line.items) {
        const prev = currentSeg.at(-1);
        if (prev !== undefined && item.x - (prev.x + prev.width) > 35) {
          segObjs.push({
            text: words(currentSeg.map((i) => i.str).join(' ')),
            startX: currentSeg[0]?.x ?? 0,
            endX: prev.x + prev.width,
          });
          currentSeg = [item];
        } else {
          currentSeg.push(item);
        }
      }
      if (currentSeg.length > 0) {
        const last = currentSeg.at(-1);
        segObjs.push({
          text: words(currentSeg.map((i) => i.str).join(' ')),
          startX: currentSeg[0]?.x ?? 0,
          endX: last !== undefined ? last.x + last.width : 0,
        });
      }

      const safeSegs: PdfSegment[] = [];
      for (const segObj of segObjs) {
        const stripped = stripInlineContact(segObj.text);
        if (stripped === '' || CONTACT_LINE_RE.test(stripped) || looksPersonal(stripped)) {
          continue;
        }
        safeSegs.push({ ...segObj, text: stripped });
      }
      if (safeSegs.length === 0) continue;

      // Hold multi-column name grids (2+ distinct cells on one row that each parse as a name)
      // rather than joining separate people into one name.
      const nameSegs = safeSegs.filter((s) => parseMemberLine(s.text) !== null);
      if (nameSegs.length >= 2) {
        multiColNameRows += 1;
        continue;
      }

      // If an earlier cell already parses as a complete name and a far-right column (> 100pt gap)
      // carries neither a role nor a seat label (e.g. a bare town name), drop the far-right cell.
      const kept: string[] = [];
      let foundNameEndX: number | null = null;
      for (const seg of safeSegs) {
        if (
          foundNameEndX !== null &&
          seg.startX - foundNameEndX > 100 &&
          !isRoleOrSeatOnly(seg.text)
        ) {
          continue;
        }
        kept.push(seg.text);
        if (foundNameEndX === null && parseMemberLine(seg.text) !== null) {
          foundNameEndX = seg.endX;
        }
      }
      if (kept.length > 0) {
        lines.push(words(kept.join(' ')));
      }
    }

    if (lines.length > 0 && !inSection) break;
  }

  if (multiColNameRows > 0) return [];
  return lines;
}

function parseMemberLine(rawLine: string): {
  readonly name: string;
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  let text = stripInlineContact(rawLine);
  if (text === '' || CONTACT_LINE_RE.test(text) || looksPersonal(text)) return null;
  if (TABLE_HEADER_RE.test(text) || STAFF_OR_SKIP_RE.test(text)) return null;

  let role: string | null = null;
  for (const [pattern, canonical] of ROLE_PATTERNS) {
    if (pattern.test(text)) {
      role = canonical;
      text = words(text.replace(pattern, ' '));
      break;
    }
  }

  let seat: string | null = null;
  for (let i = 0; i < 3; i += 1) {
    const seatMatch = SEAT_RE.exec(text);
    if (!seatMatch?.[1]) break;
    const foundSeat = words(seatMatch[1]).replace(/\bAt-Large\b/iu, 'At-Large');
    if (seat === null) seat = foundSeat;
    text = words(text.replace(SEAT_RE, ' '));
  }

  // Strip generic board labels, empty parens/brackets, and dot-leaders; tidy blanks BEFORE
  // trimming closing commas and punctuation so `Name, Member` keeps `Name`.
  text = words(
    text
      .replace(BOARD_LABEL_RE, ' ')
      .replace(/\(\s*\)|\[\s*\]/gu, ' ')
      .replace(/\.{2,}|\u2026+/gu, ' '),
  );
  text = words(text.replace(EDGE_PUNCT_RE, ''));
  text = words(
    text.replace(/^(?:(?:Hon|Dr|Rev|Mr|Mrs|Ms)\.\s*|(?:Hon|Honorable|Dr|Rev|Mr|Mrs|Ms)\s+)/iu, ''),
  );
  text = words(text.replace(EDGE_PUNCT_RE, ''));

  // Drop trailing ", City" or ", Delegate/Rep" if extra comma-separated metadata remained.
  const commaParts = text
    .split(',')
    .map((part) => words(part))
    .filter((part) => part !== '');
  if (
    commaParts.length >= 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    text = commaParts[0];
  }

  text = words(text.replace(/[,;:\-–—~=|/()[\]]+$/gu, ''));

  if (text === '' || /\d|@/u.test(text) || looksPersonal(text) || STAFF_OR_SKIP_RE.test(text)) {
    return null;
  }

  const parsed = holderName(text);
  if (parsed === null || hasUnsafeComma(text, parsed)) return null;
  return { name: parsed.full, role, seat };
}

export type ParsedKsdeDistrict = {
  readonly rows: readonly DirectoryRow[];
  readonly reviewNote: string | null;
};

/**
 * Parses one KSDE Budget-at-a-Glance Profile PDF's positioned items into `DirectoryRow` records.
 * Retains the board only when 5 to 7 clean distinct member names are found; otherwise returns an
 * empty row list and a PII-free review note.
 */
export function parseKsdeProfileBoard(
  pages: readonly (readonly PdfItem[])[],
  district: KsdeDistrict,
  source: { readonly sourceUrl: string; readonly readOn: string },
): ParsedKsdeDistrict {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { rows: [], reviewNote: null };
  }
  if (KS_KSDE_EXCLUDED_USDS.has(district.usdNumber)) {
    return { rows: [], reviewNote: null };
  }

  const sectionLines = extractKsdeBoardSectionLines(pages);
  const members: {
    readonly name: string;
    readonly role: string | null;
    readonly seat: string | null;
  }[] = [];
  const seenKeys = new Set<string>();

  for (const line of sectionLines) {
    const parsed = parseMemberLine(line);
    if (parsed === null) continue;
    const holder = holderName(parsed.name);
    const key = holder ? nameKey(holder.first, holder.last) : null;
    if (!holder || !key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    members.push(parsed);
  }

  if (members.length < MIN_BOARD_MEMBERS || members.length > MAX_BOARD_MEMBERS) {
    return {
      rows: [],
      reviewNote: `USD ${district.usdNumber} (${district.name}): ${String(members.length)} board members parsed (expected 5-7)`,
    };
  }

  const unitName = `${district.name} Unified School District ${district.usdNumber}`;
  const rows: DirectoryRow[] = [];
  for (const member of members) {
    const holder = holderName(member.name);
    if (holder === null) continue;
    const quoteParts = [
      unitName,
      'Board Members',
      holder.full,
      ...(member.role ? [member.role] : []),
      ...(member.seat ? [member.seat] : []),
    ];
    rows.push(
      directoryRow({
        directory: KS_KSDE_SCHOOL_BOARDS.key,
        unit: {
          state: 'KS',
          name: unitName,
          kind: 'school_district',
          county: null,
        },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        seat: member.seat,
        holder,
        role: member.role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  return { rows, reviewNote: null };
}

/**
 * Reads the KSDE district index and fetches each USD Budget-at-a-Glance Profile PDF, parsing
 * school board members while dropping all personal contact fields immediately in memory.
 */
export async function readKansasKsdeSchoolBoards(
  ctx: RunContext,
  opts?: {
    readonly indexUrl?: string;
    readonly progYear?: string;
    readonly readPdf?: PdfItemsReader;
    readonly maxDistricts?: number;
  },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? KS_KSDE_ORGS_URL;
  const progYear = opts?.progYear ?? KS_KSDE_YEAR;
  const readPdf = opts?.readPdf ?? pdfItems;

  const indexRes = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_INDEX_BYTES,
    state: 'KS',
  });
  if (indexRes.kind !== 'ok') return readFailure(KS_KSDE_SCHOOL_BOARDS.key, indexRes);

  const districts = parseKsdeOrgIndex(Buffer.from(indexRes.bytes).toString('utf8'));
  if (districts === null) {
    return { kind: 'format', directory: KS_KSDE_SCHOOL_BOARDS.key, url: indexUrl };
  }

  const targetDistricts =
    opts?.maxDistricts !== undefined ? districts.slice(0, opts.maxDistricts) : districts;

  const allRows: DirectoryRow[] = [];
  const reviewNotes: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const district of targetDistricts) {
    const pdfUrl = ksdeProfileUrl(district.usdNumber, progYear);
    const fetched = await ctx.fetcher.fetch({
      url: pdfUrl,
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'KS',
      transientStream: true,
    });

    if (fetched.kind === 'not_modified') {
      failed.push(pdfUrl);
      continue;
    }
    if (fetched.kind !== 'ok') {
      const failure: FetchFailure = failureOf(pdfUrl, fetched);
      if (failure.kind === 'refused') refused.push(pdfUrl);
      else if (failure.kind === 'deferred') break;
      else failed.push(pdfUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      failed.push(pdfUrl);
      continue;
    }

    let pages: readonly (readonly PdfItem[])[];
    try {
      pages = await readPdf(bytes);
    } catch {
      failed.push(pdfUrl);
      continue;
    }

    documents += 1;
    const parsed = parseKsdeProfileBoard(pages, district, {
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    if (parsed.reviewNote !== null) {
      reviewNotes.push(parsed.reviewNote);
    }
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: KS_KSDE_SCHOOL_BOARDS.key, url: indexUrl };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(reviewNotes);

  return {
    kind: 'ok',
    directory: KS_KSDE_SCHOOL_BOARDS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
