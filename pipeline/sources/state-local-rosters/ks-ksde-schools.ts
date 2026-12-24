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
  /^(?:USD\s+\d+\s+)?(?:Board\s+(?:of\s+Education\s+)?Members|Board\s+of\s+Education|School\s+Board(?:\s+Members)?)\s*:?\s*$/iu;

const BOARD_END_RE =
  /^(?:Key\s+Staff|Administration|Superintendent|District\s+(?:Office|Contact|Administration|Staff|Information)|Schools|Buildings?|Enrollment|Budget\s+(?:Summary|Profile|at\s+a\s+Glance)|Mill\s+Levy|Assessed\s+Valuation|General\s+Fund|Table\s+of\s+Contents)\b/iu;

const STAFF_OR_SKIP_RE =
  /\b(?:superintendent|assistant\s+superintendent|clerk\s+of\s+the\s+board|board\s+clerk|deputy\s+clerk|district\s+clerk|district\s+treasurer|business\s+manager|finance\s+director|principal|attorney|counsel|secretary|administrative\s+assistant|vacan\w*|unfilled|open|tbd|tba|pending|none|n\/a|unknown|interim|acting|former|resigned)\b/iu;

const CONTACT_LINE_RE =
  /(?:@|https?:\/\/|www\.|\bP\.?\s*O\.?\s*Box\b|\bBox\s+\d+\b|\bRR\s*\d|\bR\.?R\.?\s*\d|\bRoute\s+\d|\bHwy\.?\s+\d|\bKS\s+\d{5}\b|\bKansas\s+\d{5}\b|\(\d{3}\)\s*\d{3}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|^\d{1,6}\s+[A-Za-z])/iu;

const INLINE_CONTACT_CUT_RE =
  /\s*(?:,?\s*\d{1,6}\s+[A-Za-z0-9.'# -]+(?:\b(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Blvd|Cir|Circle|Way|Pl|Place|Trl|Trail|Ter|Terrace|Pkwy|Hwy|Highway|N|S|E|W)\b\.?)|,?\s*P\.?\s*O\.?\s*Box\b|,?\s*RR\s*\d|,?\s*Box\s+\d+|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|\(\d{3}\)\s*\d{3}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|https?:\/\/\S+).*$/iu;

const ROLE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:Board\s+)?Vice[- ]?President\b/iu, 'Vice President'],
  [/\b(?:Board\s+)?President\b/iu, 'President'],
  [/\b(?:Board\s+)?Chair(?:person|man|woman)?\b/iu, 'Chair'],
  [/\bVice[- ]?Chair(?:person|man|woman)?\b/iu, 'Vice Chair'],
];

const SEAT_RE =
  /\b(At[- ]Large|Position\s+[0-9A-Za-z]+|Sub[- ]?District\s+[0-9A-Za-z]+|District\s+[0-9A-Za-z]+|Member\s+District\s+[0-9A-Za-z]+|Seat\s+[0-9A-Za-z]+|Area\s+[0-9A-Za-z]+)\b/iu;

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

/**
 * Extracts text lines belonging to the `Board Members` column/section on a PDF page, isolating
 * side-by-side `Key Staff` or contact columns when they share the same y-range.
 */
export function extractKsdeBoardSectionLines(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  let inSection = false;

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

      // If a row prints Name on the left and Address/Phone/Email in a far-right column, keep only
      // the non-contact cells by checking each item group separated by wide horizontal gaps.
      const segments: string[] = [];
      let currentSeg: PdfItem[] = [];
      for (const item of line.items) {
        const prev = currentSeg.at(-1);
        if (prev !== undefined && item.x - (prev.x + prev.width) > 35) {
          segments.push(words(currentSeg.map((i) => i.str).join(' ')));
          currentSeg = [item];
        } else {
          currentSeg.push(item);
        }
      }
      if (currentSeg.length > 0) {
        segments.push(words(currentSeg.map((i) => i.str).join(' ')));
      }

      const safeSegments = segments.filter(
        (seg) => seg !== '' && !CONTACT_LINE_RE.test(seg) && !looksPersonal(seg),
      );
      if (safeSegments.length > 0) {
        lines.push(words(safeSegments.join(' ')));
      }
    }

    if (lines.length > 0 && !inSection) break;
  }

  return lines;
}

function parseMemberLine(rawLine: string): {
  readonly name: string;
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  if (CONTACT_LINE_RE.test(rawLine)) return null;

  let text = words(rawLine.replace(INLINE_CONTACT_CUT_RE, ''));
  if (text === '' || looksPersonal(text) || STAFF_OR_SKIP_RE.test(text)) return null;

  let role: string | null = null;
  for (const [pattern, canonical] of ROLE_PATTERNS) {
    if (pattern.test(text)) {
      role = canonical;
      text = words(text.replace(pattern, ' '));
      break;
    }
  }

  let seat: string | null = null;
  const seatMatch = SEAT_RE.exec(text);
  if (seatMatch?.[1]) {
    seat = words(seatMatch[1]).replace(/\bAt-Large\b/iu, 'At-Large');
    text = words(text.replace(SEAT_RE, ' '));
  }

  // Strip generic board labels, bullets, punctuation separators, and honorifics.
  text = words(
    text
      .replace(/\b(?:Board\s+Member|Member|Trustee|BOE|USD\s+\d+)\b/giu, ' ')
      .replace(/^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu, '')
      .replace(/^[\u2022\u25CF\u25E6*\-–—:,;|/()[\]]+|[\u2022\u25CF\u25E6*\-–—:,;|/()[\]]+$/gu, '')
      .replace(/\s*[-–—:|/]\s*$/u, '')
      .replace(/^\s*[-–—:|/]\s*/u, ''),
  );

  // Drop trailing ", City" or ", City, KS" if a town name remained on the line.
  const commaParts = text.split(',').map((part) => words(part));
  if (
    commaParts.length >= 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    text = commaParts[0];
  }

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
      `USD ${district.usdNumber} ${district.name}`,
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
