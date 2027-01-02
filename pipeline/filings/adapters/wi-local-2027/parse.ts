// Coordinate- and column-aware parser for Wisconsin 2027 municipal candidate logs (Neenah,
// Eau Claire, and companion local clerks).
//
// Privacy and accuracy invariants:
// 1. Private/contact columns (street address, phone, email) are dropped in memory BEFORE row
//    classification; raw lines are never logged and personal contact strings never leave parse.
// 2. Punctuation and suffixes in candidate names (e.g. `Jr.`, `Sr.`, `III`, `O'Connor-Reed`,
//    `St. Clair`) are preserved intact.
// 3. Declaration of Candidacy dates (`filed_on`) and Nomination Papers dates/action kinds are
//    preserved separately even when both dates match.
// 4. Notification of Noncandidacy rows read their printed district strictly from their own row
//    (never borrowing the last declaration's district and never nulling out a printed district)
//    and emit typed noncandidacy notice events that never remove incumbents or infer withdrawals.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { looksPersonal } from '@citizenrun/shared';

export const WI_LOCAL_2027_ELECTION_DATE = '2027-04-06';

/** One positioned text run extracted from a PDF page (coordinates in PDF points). */
export type PdfTextItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
  readonly page: number;
};

export type WiLocalActionKind =
  | 'campaign_registration'
  | 'nomination_papers'
  | 'declaration_of_candidacy'
  | 'notification_of_noncandidacy';

export type WiLocalActionEvent = {
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly officeText: string;
  readonly districtText: string | null;
  readonly candidateName: string;
  readonly actionKind: Exclude<WiLocalActionKind, 'notification_of_noncandidacy'>;
  readonly actionDate: string;
  readonly sourceUrl: string;
};

/**
 * Typed Notification of Noncandidacy (Form EL-163) notice event, kept strictly separate from
 * candidate filing rows so notice-only snapshots are never silently dropped and sitting incumbents
 * are never removed or marked withdrawn from a noncandidacy notice alone.
 */
export type WiLocalNoncandidacyNoticeEvent = {
  readonly kind: 'notification_of_noncandidacy';
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly officeText: string;
  readonly districtText: string | null;
  readonly incumbentName: string;
  readonly filedOn: string | null;
  readonly electionDate: string;
  readonly amendmentUrl: string;
  readonly removesIncumbent: false;
  readonly infersOpenSeat: false;
  readonly infersWithdrawal: false;
};

export type WiLocalDeclarationRecord = {
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly officeText: string;
  readonly districtText: string | null;
  readonly candidateName: string;
  readonly registrationDate: string | null;
  readonly nominationPapersDate: string | null;
  readonly declarationDate: string | null;
  /** Prioritized filing date: declaration date first, then nomination papers, then registration. */
  readonly filedOn: string | null;
  readonly actions: readonly WiLocalActionEvent[];
  readonly sourceUrl: string;
};

export type WiLocalClerkParseResult = {
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly sourceUrl: string;
  /** True when the document matched a recognized clerk sheet layout (even if 0 entries filed). */
  readonly recognizedLayout: boolean;
  readonly declarations: readonly WiLocalDeclarationRecord[];
  readonly noncandidacyNotices: readonly WiLocalNoncandidacyNoticeEvent[];
  readonly actions: readonly WiLocalActionEvent[];
  readonly strippedPiiColumns: number;
  readonly errors: number;
};

const ROW_BASELINE_TOLERANCE_PTS = 1.7;
const EXACT_ANCHOR_TOLERANCE_PTS = 4.0;
const DATE_COLUMN_FALLBACK_MAX_DELTA_PTS = 44;

const DEFAULT_NEENAH_ANCHORS = Object.freeze({
  name: 20.5,
  registration: 531,
  nominationPapers: 615,
  declaration: 703,
});

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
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
});

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/u;
const STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Blvd|Boulevard|Cir(?:cle)?|Trl|Trail|Pkwy|Parkway|Hwy|Highway)\b/iu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/iu;
const CITY_STATE_ZIP_RE = /\b[A-Za-z .'-]+,\s*WI\s+\d{5}(?:-\d{4})?\b/iu;

const HEADER_SKIP_NAME_RE =
  /^(?:candidate|candidates|name|candidate\s+name|incumbent|incumbents|office|district|aldermanic\s+district|registration|nomination|papers|nomination\s+papers|declaration|declaration\s+of\s+candidacy|noncandidacy|non-candidacy|notification\s+of\s+non[-\s]?candidacy|date|date\s+filed|filed|address|phone|email|spring\s+election|page\s+\d+|updated|as\s+of|city\s+of\s+\w+|none|no\s+candidates?\s+filed|no\s+filings?)$/iu;

const NONCANDIDACY_SECTION_RE =
  /\b(?:notification\s+of\s+non[-\s]?candidacy|notice\s+of\s+non[-\s]?candidacy|non[-\s]?candidacy\s+(?:notices?|filings?|filed|section)|incumbents?\s+(?:who\s+have\s+)?filed\s+(?:a\s+)?(?:notification\s+of\s+)?non[-\s]?candidacy|form\s+el-?163)\b/iu;

const DECLARATION_SECTION_RE =
  /\b(?:declaration\s+of\s+candidacy|candidates?\s+filed|candidate\s+listing|spring\s+election\s+candidate)\b/iu;

const OFFICE_HEADING_RE =
  /\b(alderperson|alderman|alderwoman|common\s+council|city\s+council(?:\s+member)?|city\s+councilor|councilor|council\s+member|mayor|municipal\s+judge|circuit\s+court\s+judge|court\s+of\s+appeals\s+judge|county\s+executive|county\s+supervisor|village\s+president|village\s+trustee|town\s+board\s+chair(?:person)?|town\s+supervisor|school\s+board(?:\s+member)?)\b/iu;

const STOP_SECTION_HEADING_RE =
  /\b(?:former\s+candidates?|past\s+elections?|prior\s+elections?|previous\s+elections?|archived?\s+(?:elections?|candidates?)|historical\s+(?:elections?|candidates?))\b/iu;

const UPDATED_OR_AS_OF_RE = /\b(?:updated|as\s+of|revised|posted|last\s+modified|printed)\b/iu;

function isPriorElectionHeading(headingText: string, targetYear: number): boolean {
  const clean = headingText.replace(/\s+/gu, ' ').trim();
  if (clean === '') return false;
  if (STOP_SECTION_HEADING_RE.test(clean)) return true;
  if (UPDATED_OR_AS_OF_RE.test(clean)) return false;
  const years = [...clean.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (years.length === 0) return false;
  // If the heading also mentions the target year (e.g. "2026-2027"), keep parsing.
  if (years.some((y) => y >= targetYear)) return false;
  // Only stop when the heading explicitly marks a prior election year (e.g. "2026 Spring Election", "2026 Candidates", "April 2026").
  if (
    years.some((y) => y < targetYear) &&
    (/\b(?:election|spring|candidate|candidates|ballot|april|february|primary|general|filing|filings|race|races|committee)\b/iu.test(
      clean,
    ) ||
      /^20\d{2}\b/u.test(clean))
  ) {
    return true;
  }
  return false;
}

function isValidIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (m === null) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** Parses common US/Wisconsin date representations (`MM/DD/YYYY`, `M.D.YYYY`, `M-D-YYYY`, `Month D, YYYY`, ISO). */
export function parseWiUsDate(raw: string, defaultYear = 2026): string | null {
  const trimmed = raw.replace(/\s+/gu, ' ').trim();
  if (trimmed === '') return null;
  if (isValidIsoDate(trimmed)) return trimmed;

  const numeric = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/u.exec(trimmed);
  if (numeric !== null) {
    const month = String(Number(numeric[1])).padStart(2, '0');
    const day = String(Number(numeric[2])).padStart(2, '0');
    const rawYear = numeric[3] ?? '';
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const iso = `${year}-${month}-${day}`;
    return isValidIsoDate(iso) ? iso : null;
  }

  const namedFull =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/iu.exec(
      trimmed,
    );
  if (namedFull !== null) {
    const month = MONTH_MAP[(namedFull[1] ?? '').toLowerCase()];
    const day = String(Number(namedFull[2])).padStart(2, '0');
    const year =
      namedFull[3] !== undefined
        ? namedFull[3]
        : month === '11' || month === '12'
          ? String(defaultYear)
          : String(defaultYear + 1);
    if (month !== undefined) {
      const iso = `${year}-${month}-${day}`;
      return isValidIsoDate(iso) ? iso : null;
    }
  }
  return null;
}

/** True when a cell or text run looks like personal contact data (address, email, phone). */
function isContactCell(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return false;
  return (
    EMAIL_RE.test(trimmed) ||
    PHONE_RE.test(trimmed) ||
    STREET_RE.test(trimmed) ||
    PO_BOX_RE.test(trimmed) ||
    CITY_STATE_ZIP_RE.test(trimmed) ||
    looksPersonal(trimmed)
  );
}

/** Normalizes a district label while preserving exact printed district number. */
function normalizeDistrictLabel(raw: string): string | null {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return null;
  const branch = /^(?:branch|br\.?)\s*#?\s*(\d{1,2})$/iu.exec(cleaned);
  if (branch?.[1] !== undefined) {
    return `Branch ${branch[1]}`;
  }
  const named =
    /^(?:(?:aldermanic\s+|council\s+|supervisory\s+)?district|dist\.?|ward)\s*(?:no\.?\s*)?#?\s*(\d{1,2})$/iu.exec(
      cleaned,
    );
  if (named?.[1] !== undefined) {
    const prefix = /^ward\b/iu.test(cleaned) ? 'Ward' : 'District';
    return `${prefix} ${named[1]}`;
  }
  const ordinal = /^(\d{1,2})(?:st|nd|rd|th)\s+(?:aldermanic\s+|council\s+)?district$/iu.exec(
    cleaned,
  );
  if (ordinal?.[1] !== undefined) {
    return `District ${ordinal[1]}`;
  }
  const bareNum = /^(?:district\s*)?#?(\d{1,2})$/iu.exec(cleaned);
  if (bareNum?.[1] !== undefined) {
    return `District ${bareNum[1]}`;
  }
  if (/^at[-\s]?large$/iu.test(cleaned)) {
    return 'At-Large';
  }
  return null;
}

function extractDistrictFromHeading(text: string): string | null {
  const branch = /\bbranch\s*#?\s*(\d{1,2})\b/iu.exec(text);
  if (branch?.[1] !== undefined) {
    return `Branch ${branch[1]}`;
  }
  const m =
    /\b(?:(?:aldermanic\s+|council\s+|supervisory\s+)?district|dist\.?|ward)\s*(?:no\.?\s*)?#?\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+(?:aldermanic\s+|council\s+)?(?:district|councilor)\b/iu.exec(
      text,
    );
  if (m === null) {
    return /\bat[-\s]?large\b/iu.test(text) ? 'At-Large' : null;
  }
  const num = m[1] ?? m[2];
  if (num === undefined) return null;
  return /\bward\b/iu.test(m[0]) ? `Ward ${num}` : `District ${num}`;
}

function normalizeOfficeHeading(text: string): string | null {
  const m = OFFICE_HEADING_RE.exec(text);
  if (m?.[1] === undefined) return null;
  const lower = m[1].toLowerCase();
  if (/alder|common\s+council/u.test(lower)) return 'Alderperson';
  if (/city\s+council|councilor|council\s+member/u.test(lower)) return 'City Council Member';
  if (/mayor/u.test(lower)) return 'Mayor';
  if (/circuit\s+court\s+judge/u.test(lower)) return 'Circuit Court Judge';
  if (/court\s+of\s+appeals\s+judge/u.test(lower)) return 'Court of Appeals Judge';
  if (/municipal\s+judge/u.test(lower)) return 'Municipal Judge';
  if (/county\s+executive/u.test(lower)) return 'County Executive';
  if (/county\s+supervisor/u.test(lower)) return 'County Supervisor';
  if (/village\s+president/u.test(lower)) return 'Village President';
  if (/village\s+trustee/u.test(lower)) return 'Village Trustee';
  if (/town\s+board\s+chair/u.test(lower)) return 'Town Board Chairperson';
  if (/town\s+supervisor/u.test(lower)) return 'Town Board Supervisor';
  if (/school\s+board/u.test(lower)) return 'School Board Member';
  return m[1].trim();
}

/**
 * Cleans a candidate or incumbent name while preserving punctuation and suffixes
 * (`Jr.`, `Sr.`, `III`, hyphens, apostrophes, initials, `St.`). Drops personal contact data.
 */
function cleanPersonNamePreservingSuffix(raw: string): string | null {
  const trimmed = raw
    .replace(/\((?:incumbent|i|filed|noncandidacy)\)/giu, '')
    .replace(/\s+\*?incumbent\*?$/iu, '')
    .replace(/^[-•*–—\s]+|[–—:;*\s]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '' || trimmed.length < 4 || trimmed.length > 85) return null;
  if (HEADER_SKIP_NAME_RE.test(trimmed)) return null;
  if (isContactCell(trimmed)) return null;
  if (/\d/u.test(trimmed)) return null;
  // Require at least two name tokens (never accept surname-only).
  const tokens = trimmed.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 6) return null;
  const validToken =
    /^(?:[A-Z][A-Za-z'’.-]*,?|Jr\.?|Sr\.?|II|III|IV|V|de|del|della|der|di|du|da|la|le|van|von|st\.?|ter|ten)$/u;
  if (!tokens.every((tok) => validToken.test(tok))) return null;
  // Must have at least two substantive (non-suffix, non-single-initial) name tokens.
  const substantive = tokens.filter(
    (tok) => !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/u.test(tok) && tok.replace(/[.,]/gu, '').length >= 2,
  );
  if (substantive.length < 2) return null;
  return trimmed;
}

type VisualRow = {
  readonly page: number;
  readonly y: number;
  readonly items: readonly PdfTextItem[];
};

function clusterItemsIntoRows(items: readonly PdfTextItem[]): VisualRow[] {
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    const str = item.str.replace(/\s+/gu, ' ').trim();
    if (str === '') continue;
    const list = byPage.get(item.page) ?? [];
    list.push({ ...item, str });
    byPage.set(item.page, list);
  }

  const rows: VisualRow[] = [];
  const pages = [...byPage.keys()].sort((a, b) => a - b);
  for (const page of pages) {
    const pageItems = (byPage.get(page) ?? []).sort((a, b) => b.y - a.y || a.x - b.x);
    const pageRows: { y: number; items: PdfTextItem[] }[] = [];
    for (const item of pageItems) {
      const current = pageRows.at(-1);
      if (current !== undefined && Math.abs(current.y - item.y) < ROW_BASELINE_TOLERANCE_PTS) {
        current.items.push(item);
      } else {
        pageRows.push({ y: item.y, items: [item] });
      }
    }
    for (const row of pageRows) {
      row.items.sort((a, b) => a.x - b.x);
      rows.push({ page, y: row.y, items: row.items });
    }
  }
  return rows;
}

type ColumnKind =
  | 'name'
  | 'office'
  | 'district'
  | 'private'
  | 'registration'
  | 'nominationPapers'
  | 'declaration'
  | 'noncandidacyDate';

type ColumnAnchor = {
  readonly kind: ColumnKind;
  readonly x: number;
};

type ColumnLayout = {
  readonly nameX: number;
  readonly officeX: number | null;
  readonly districtX: number | null;
  readonly registrationX: number;
  readonly nominationPapersX: number;
  readonly declarationX: number;
  readonly privateRanges: readonly (readonly [number, number])[];
  readonly detectedFromHeaders: boolean;
  readonly headerRowIndices: ReadonlySet<number>;
};

function classifyHeaderToken(text: string): ColumnKind | null {
  const lower = text.toLowerCase().trim();
  if (
    /^(?:address|street|city|phone|telephone|email|e-mail|contact|home\s+address|mailing\s+address|zip)$/iu.test(
      lower,
    )
  ) {
    return 'private';
  }
  if (/\b(?:address|phone|telephone|email|e-mail)\b/iu.test(lower)) {
    return 'private';
  }
  if (/^(?:candidate(?:\s+name)?|name|incumbent(?:\s+name)?)$/iu.test(lower)) {
    return 'name';
  }
  if (/^(?:office|office\s+sought|position|seat)$/iu.test(lower)) {
    return 'office';
  }
  if (/^(?:district|dist\.?|aldermanic\s+dist(?:rict)?|ward|branch)$/iu.test(lower)) {
    return 'district';
  }
  if (/\b(?:registration|cf-?1|campaign\s+reg)\b/iu.test(lower)) {
    return 'registration';
  }
  if (/\b(?:nomination(?:\s+papers)?|papers)\b/iu.test(lower)) {
    return 'nominationPapers';
  }
  if (/\b(?:declaration(?:\s+of\s+candidacy)?|el-?162)\b/iu.test(lower)) {
    return 'declaration';
  }
  if (
    /\b(?:non[-\s]?candidacy|el-?163)\b/iu.test(lower) &&
    /\bdate|filed|received\b/iu.test(lower)
  ) {
    return 'noncandidacyDate';
  }
  return null;
}

function detectColumnLayout(rows: readonly VisualRow[]): ColumnLayout {
  const anchors: ColumnAnchor[] = [];
  const headerRowIndices = new Set<number>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) continue;
    // Do not inspect rows inside the noncandidacy section for the main declarations header.
    const joined = row.items.map((it) => it.str).join(' ');
    if (NONCANDIDACY_SECTION_RE.test(joined)) break;

    const rowHits: ColumnAnchor[] = [];
    for (const item of row.items) {
      const kind = classifyHeaderToken(item.str);
      if (kind !== null) {
        rowHits.push({ kind, x: item.x });
      }
    }
    if (rowHits.length >= 2) {
      headerRowIndices.add(i);
      for (const hit of rowHits) {
        if (!anchors.some((a) => a.kind === hit.kind && Math.abs(a.x - hit.x) < 25)) {
          anchors.push(hit);
        }
      }
      // Also check immediately following stacked sub-header row (within 16 pts vertically)
      const next = rows[i + 1];
      if (next !== undefined && next.page === row.page && Math.abs(row.y - next.y) <= 18) {
        const nextHits: ColumnAnchor[] = [];
        for (const item of next.items) {
          const kind = classifyHeaderToken(item.str);
          if (kind !== null) nextHits.push({ kind, x: item.x });
        }
        if (nextHits.length >= 1 && next.items.every((it) => parseWiUsDate(it.str) === null)) {
          const nextJoined = next.items.map((it) => it.str).join(' ');
          if (!extractDistrictFromHeading(nextJoined)) {
            headerRowIndices.add(i + 1);
            for (const hit of nextHits) {
              if (!anchors.some((a) => a.kind === hit.kind && Math.abs(a.x - hit.x) < 25)) {
                anchors.push(hit);
              }
            }
          }
        }
      }
    }
  }

  const findX = (kind: ColumnKind): number | null =>
    anchors.find((a) => a.kind === kind)?.x ?? null;
  const nameX = findX('name') ?? DEFAULT_NEENAH_ANCHORS.name;
  const officeX = findX('office');
  const districtX = findX('district');
  const registrationX = findX('registration') ?? DEFAULT_NEENAH_ANCHORS.registration;
  const nominationPapersX = findX('nominationPapers') ?? DEFAULT_NEENAH_ANCHORS.nominationPapers;
  const declarationX = findX('declaration') ?? DEFAULT_NEENAH_ANCHORS.declaration;

  // Build private column x-ranges from detected private column anchors (sorted among all anchors).
  const allAnchors: ColumnAnchor[] = [...anchors];
  if (!allAnchors.some((a) => a.kind === 'name')) allAnchors.push({ kind: 'name', x: nameX });
  if (!allAnchors.some((a) => a.kind === 'registration')) {
    allAnchors.push({ kind: 'registration', x: registrationX });
  }
  allAnchors.sort((a, b) => a.x - b.x);

  const privateRanges: [number, number][] = [];
  for (let i = 0; i < allAnchors.length; i += 1) {
    const anchor = allAnchors[i];
    if (anchor === undefined || anchor.kind !== 'private') continue;
    const prev = allAnchors[i - 1];
    const next = allAnchors[i + 1];
    const left = prev !== undefined ? (prev.x + anchor.x) / 2 : Math.max(0, anchor.x - 20);
    const right = next !== undefined ? (anchor.x + next.x) / 2 : anchor.x + 140;
    privateRanges.push([left, right]);
  }

  // Even if no explicit Address/Phone/Email header appeared, when nameX (~20.5) and
  // registrationX (~531) are separated by a wide gap (>220 pts) with no district column between,
  // anything sitting in the middle contact band (roughly > nameX + 185 and < registrationX - 45)
  // is dropped before classification if it is contact-like or clearly outside the name band.
  return {
    nameX,
    officeX,
    districtX,
    registrationX,
    nominationPapersX,
    declarationX,
    privateRanges,
    detectedFromHeaders: anchors.length >= 2,
    headerRowIndices,
  };
}

function isInPrivateRange(x: number, ranges: readonly (readonly [number, number])[]): boolean {
  return ranges.some(([left, right]) => x >= left && x < right);
}

function classifyDateColumn(
  x: number,
  layout: ColumnLayout,
): 'registration' | 'nominationPapers' | 'declaration' | null {
  const cols: readonly (readonly ['registration' | 'nominationPapers' | 'declaration', number])[] =
    [
      ['registration', layout.registrationX],
      ['nominationPapers', layout.nominationPapersX],
      ['declaration', layout.declarationX],
    ];
  // Prefer exact 4-pt horizontal anchor match first (per rev133 geometry check).
  for (const [kind, anchorX] of cols) {
    if (Math.abs(x - anchorX) <= EXACT_ANCHOR_TOLERANCE_PTS) {
      return kind;
    }
  }
  // Otherwise pick the nearest date column within tolerance so scaled/shifted editions work too.
  let bestKind: 'registration' | 'nominationPapers' | 'declaration' | null = null;
  let bestDist = Infinity;
  for (const [kind, anchorX] of cols) {
    const dist = Math.abs(x - anchorX);
    if (dist < bestDist) {
      bestDist = dist;
      bestKind = kind;
    }
  }
  return bestDist <= DATE_COLUMN_FALLBACK_MAX_DELTA_PTS ? bestKind : null;
}

/** Extracts positioned text items (`{ str, x, y, width, height, page }`) from a PDF buffer via `unpdf`. */
export async function extractPdfTextItems(bytes: Uint8Array): Promise<readonly PdfTextItem[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  try {
    const out: PdfTextItem[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const str = item.str.replace(/\s+/gu, ' ').trim();
        if (str === '') continue;
        const transform = item.transform as readonly number[];
        const width = 'width' in item && typeof item.width === 'number' ? item.width : 0;
        const height =
          'height' in item && typeof item.height === 'number'
            ? item.height
            : Math.abs(transform[3] ?? 10);
        out.push({
          str,
          x: transform[4] ?? 0,
          y: transform[5] ?? 0,
          width,
          height,
          page: pageNum,
        });
      }
    }
    return out;
  } finally {
    const destroyable = pdf as { destroy?: () => Promise<unknown> };
    if (typeof destroyable.destroy === 'function') {
      try {
        await destroyable.destroy();
      } catch {
        // Ignore teardown errors from an already-failed PDF document.
      }
    }
  }
}

/**
 * Coordinate- and column-aware parser for Neenah-style municipal candidate listing PDFs.
 *
 * - Identifies column x-ranges from header anchors, falling back to Neenah's anchored geometry
 *   (`name ~ 20.5`, `registration ~ 531`, `nominationPapers ~ 615`, `declaration ~ 703`).
 * - Drops private/contact columns in memory BEFORE row classification.
 * - Preserves Declaration of Candidacy (`filed_on`) and Nomination Papers dates/action kinds
 *   separately even when both dates match.
 * - Parses the Notification of Noncandidacy section strictly from each row's own printed district
 *   (never borrowing the last declaration's district and never nulling out a printed district).
 */
export function parseNeenahCandidateLogItems(
  items: readonly PdfTextItem[],
  meta: {
    readonly clerk?: string;
    readonly jurisdictionName?: string;
    readonly sourceUrl: string;
    readonly electionDate?: string;
  },
): WiLocalClerkParseResult {
  const clerk = meta.clerk ?? 'neenah';
  const jurisdictionName = meta.jurisdictionName ?? 'City of Neenah';
  const electionDate = meta.electionDate ?? WI_LOCAL_2027_ELECTION_DATE;

  const rows = clusterItemsIntoRows(items);
  const layout = detectColumnLayout(rows);

  const allText = rows.map((r) => r.items.map((i) => i.str).join(' ')).join('\n');
  const recognizedLayout =
    layout.detectedFromHeaders ||
    DECLARATION_SECTION_RE.test(allText) ||
    NONCANDIDACY_SECTION_RE.test(allText) ||
    OFFICE_HEADING_RE.test(allText);

  const declarations: WiLocalDeclarationRecord[] = [];
  const noncandidacyNotices: WiLocalNoncandidacyNoticeEvent[] = [];
  const actions: WiLocalActionEvent[] = [];
  let strippedPiiColumns = 0;
  let errors = 0;

  let section: 'declarations' | 'noncandidacy' = 'declarations';
  let currentOffice = 'Alderperson';
  let currentDeclarationDistrict: string | null = null;
  let noncandOffice = 'Alderperson';
  let noncandNameMaxX = 150;
  let noncandDistrictRange: readonly [number, number] | null = null;

  const seenDecl = new Set<string>();
  const seenNoncand = new Set<string>();

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx += 1) {
    const row = rows[rowIdx];
    if (row === undefined) continue;
    if (layout.headerRowIndices.has(rowIdx)) continue;

    const fullLine = row.items
      .map((it) => it.str)
      .join(' ')
      .trim();
    if (fullLine === '') continue;

    // Detect transition into the Notification of Noncandidacy section.
    if (NONCANDIDACY_SECTION_RE.test(fullLine)) {
      section = 'noncandidacy';
      // CRITICAL: Clear declaration district immediately so a noncandidacy row can NEVER borrow
      // the last declaration's district!
      currentDeclarationDistrict = null;
      const explicitOffice = normalizeOfficeHeading(fullLine);
      if (explicitOffice !== null) noncandOffice = explicitOffice;
      continue;
    }

    if (section === 'noncandidacy') {
      // Check for a noncandidacy table header row (e.g. "Incumbent | District | Date Filed").
      const ncHeaders = row.items
        .map((it) => ({ kind: classifyHeaderToken(it.str), x: it.x, str: it.str }))
        .filter((h) => h.kind !== null || /^date(?:\s+filed)?$/iu.test(h.str));
      if (ncHeaders.length >= 2 && row.items.every((it) => parseWiUsDate(it.str) === null)) {
        const distHeader = ncHeaders.find((h) => h.kind === 'district');
        if (distHeader !== undefined) {
          noncandNameMaxX = Math.max(80, distHeader.x - 10);
          noncandDistrictRange = [distHeader.x - 15, distHeader.x + 95];
        }
        continue;
      }

      // Check for an office-only subheading inside noncandidacy section (without a date or name).
      const hasAnyDate = row.items.some((it) => parseWiUsDate(it.str) !== null);
      if (!hasAnyDate && OFFICE_HEADING_RE.test(fullLine) && row.items.length <= 2) {
        const off = normalizeOfficeHeading(fullLine);
        if (off !== null) noncandOffice = off;
        continue;
      }

      // Parse noncandidacy row:
      // 1. Read printed district strictly from THIS row (never borrow currentDeclarationDistrict!).
      // 2. Read date from THIS row.
      // 3. Drop private/contact items in memory before extracting incumbent name.
      let rowDistrict: string | null = null;
      let rowDate: string | null = null;
      let rowOffice = noncandOffice;
      const nameParts: string[] = [];

      for (const item of row.items) {
        // Check date first.
        const parsedDate = parseWiUsDate(item.str);
        if (parsedDate !== null && rowDate === null) {
          rowDate = parsedDate;
          continue;
        }
        // Check explicit district cell on this row (e.g. District 1 / Dist. 1 / bare "1" at x~158.2).
        const inDistRange =
          noncandDistrictRange !== null
            ? item.x >= noncandDistrictRange[0] && item.x <= noncandDistrictRange[1]
            : item.x >= noncandNameMaxX && item.x < layout.registrationX - 40;
        const parsedDistrict = normalizeDistrictLabel(item.str);
        if (
          parsedDistrict !== null &&
          (inDistRange || /^(?:aldermanic\s+)?(?:district|dist\.?|ward)/iu.test(item.str))
        ) {
          rowDistrict = parsedDistrict;
          continue;
        }
        // Check inline office label.
        if (OFFICE_HEADING_RE.test(item.str) && !cleanPersonNamePreservingSuffix(item.str)) {
          const off = normalizeOfficeHeading(item.str);
          if (off !== null) rowOffice = off;
          const inlineDist = extractDistrictFromHeading(item.str);
          if (inlineDist !== null && rowDistrict === null) rowDistrict = inlineDist;
          continue;
        }
        // Drop any contact/PII cell in memory before classification.
        if (isContactCell(item.str)) {
          strippedPiiColumns += 1;
          continue;
        }
        if (item.x < noncandNameMaxX + 20) {
          nameParts.push(item.str);
        } else {
          // Drop trailing non-district, non-date columns (such as address/notes).
          strippedPiiColumns += 1;
        }
      }

      const incumbentName = cleanPersonNamePreservingSuffix(nameParts.join(' '));
      if (incumbentName === null) {
        if (rowDate !== null) errors += 1;
        continue;
      }

      const ncKey = `${clerk}|${rowOffice.toLowerCase()}|${(rowDistrict ?? '').toLowerCase()}|${incumbentName.toLowerCase()}|${rowDate ?? ''}`;
      if (seenNoncand.has(ncKey)) continue;
      seenNoncand.add(ncKey);

      noncandidacyNotices.push({
        kind: 'notification_of_noncandidacy',
        clerk,
        jurisdictionName,
        officeText: rowOffice,
        districtText: rowDistrict,
        incumbentName,
        filedOn: rowDate,
        electionDate,
        amendmentUrl: meta.sourceUrl,
        removesIncumbent: false,
        infersOpenSeat: false,
        infersWithdrawal: false,
      });
      continue;
    }

    // --- Declarations section ---
    // Detect office / district section heading rows (rows with no date cells).
    const rowDates = row.items.filter((it) => parseWiUsDate(it.str) !== null);
    if (rowDates.length === 0) {
      const headingOffice = normalizeOfficeHeading(fullLine);
      const headingDistrict = extractDistrictFromHeading(fullLine);
      if (headingOffice !== null || headingDistrict !== null) {
        if (headingOffice !== null) currentOffice = headingOffice;
        if (headingDistrict !== null) {
          currentDeclarationDistrict = headingDistrict;
        } else if (headingOffice === 'Mayor' || headingOffice === 'County Executive') {
          currentDeclarationDistrict = null;
        }
        // If this row also has an explicit name column distinct from the office column (e.g.
        // Stevens Point / Manitowoc / Brown County PDFs where rows may omit dates), fall through.
        if (layout.officeX === null) continue;
      } else if (layout.officeX === null) {
        // Skip title/banner/footer lines.
        continue;
      }
    }

    // Drop private/contact columns in memory BEFORE classification!
    const nameTokens: string[] = [];
    let rowOffice: string | null = null;
    let rowDistrict: string | null = null;
    let registrationDate: string | null = null;
    let nominationPapersDate: string | null = null;
    let declarationDate: string | null = null;
    let fallbackDate: string | null = null;

    const firstDateAnchorX = Math.min(
      layout.registrationX,
      layout.nominationPapersX,
      layout.declarationX,
    );
    const rightNeighbors: number[] = [];
    for (const [left] of layout.privateRanges) {
      if (left > layout.nameX) rightNeighbors.push(left);
    }
    if (layout.officeX !== null && layout.officeX > layout.nameX) {
      rightNeighbors.push((layout.nameX + layout.officeX) / 2);
    }
    if (layout.districtX !== null && layout.districtX > layout.nameX) {
      rightNeighbors.push((layout.nameX + layout.districtX) / 2);
    }
    const nameLeftBound =
      layout.officeX !== null && layout.officeX < layout.nameX
        ? (layout.officeX + layout.nameX) / 2
        : layout.districtX !== null && layout.districtX < layout.nameX
          ? (layout.districtX + layout.nameX) / 2
          : 0;
    const nameRightBound =
      rightNeighbors.length > 0
        ? Math.min(...rightNeighbors)
        : Math.min(firstDateAnchorX - 45, layout.nameX + 185);

    for (const item of row.items) {
      // 1. Drop private column ranges immediately before any classification.
      if (isInPrivateRange(item.x, layout.privateRanges)) {
        strippedPiiColumns += 1;
        continue;
      }

      // 2. Check date columns by coordinate anchor.
      const parsedDate = parseWiUsDate(item.str);
      if (parsedDate !== null) {
        const col = classifyDateColumn(item.x, layout);
        if (col === 'registration') {
          registrationDate = parsedDate;
        } else if (col === 'nominationPapers') {
          nominationPapersDate = parsedDate;
        } else if (col === 'declaration') {
          declarationDate = parsedDate;
        } else if (fallbackDate === null) {
          fallbackDate = parsedDate;
        }
        continue;
      }

      // 3. Check explicit office column if present in the table header.
      if (
        layout.officeX !== null &&
        Math.abs(item.x - layout.officeX) <= 65 &&
        item.x < nameLeftBound + 1
      ) {
        const off = normalizeOfficeHeading(item.str);
        if (off !== null) rowOffice = off;
        const inlineDist = extractDistrictFromHeading(item.str);
        if (inlineDist !== null) rowDistrict = inlineDist;
        continue;
      }

      // 4. Check explicit district column if present in the table header.
      if (layout.districtX !== null && Math.abs(item.x - layout.districtX) <= 35) {
        const dist = normalizeDistrictLabel(item.str);
        if (dist !== null) {
          rowDistrict = dist;
          continue;
        }
      }

      // 5. Drop any contact-like cell anywhere on the row before name classification.
      if (isContactCell(item.str)) {
        strippedPiiColumns += 1;
        continue;
      }

      // 6. Keep only items in the candidate name column band.
      if (item.x >= nameLeftBound && item.x < nameRightBound) {
        nameTokens.push(item.str);
      } else {
        // Items sitting between the name band and the date columns are private/unpermitted columns.
        strippedPiiColumns += 1;
      }
    }

    const candidateName = cleanPersonNamePreservingSuffix(nameTokens.join(' '));
    if (candidateName === null) {
      if (rowDates.length > 0) errors += 1;
      continue;
    }

    const effectiveOffice = rowOffice ?? currentOffice;
    const districtText =
      rowDistrict ??
      (effectiveOffice === 'Mayor' || effectiveOffice === 'County Executive'
        ? null
        : currentDeclarationDistrict);
    const effectiveDecl = declarationDate ?? fallbackDate;
    const rowActions: WiLocalActionEvent[] = [];
    if (registrationDate !== null) {
      rowActions.push({
        clerk,
        jurisdictionName,
        officeText: effectiveOffice,
        districtText,
        candidateName,
        actionKind: 'campaign_registration',
        actionDate: registrationDate,
        sourceUrl: meta.sourceUrl,
      });
    }
    if (nominationPapersDate !== null) {
      rowActions.push({
        clerk,
        jurisdictionName,
        officeText: effectiveOffice,
        districtText,
        candidateName,
        actionKind: 'nomination_papers',
        actionDate: nominationPapersDate,
        sourceUrl: meta.sourceUrl,
      });
    }
    if (effectiveDecl !== null) {
      rowActions.push({
        clerk,
        jurisdictionName,
        officeText: effectiveOffice,
        districtText,
        candidateName,
        actionKind: 'declaration_of_candidacy',
        actionDate: effectiveDecl,
        sourceUrl: meta.sourceUrl,
      });
    }

    // Prioritize declaration date as filed_on for this form; fall back to papers/registration.
    const filedOn = effectiveDecl ?? nominationPapersDate ?? registrationDate;
    if (filedOn === null && layout.officeX === null) {
      errors += 1;
      continue;
    }

    const declKey = `${clerk}|${effectiveOffice.toLowerCase()}|${(districtText ?? '').toLowerCase()}|${candidateName.toLowerCase()}`;
    if (seenDecl.has(declKey)) continue;
    seenDecl.add(declKey);

    actions.push(...rowActions);
    declarations.push({
      clerk,
      jurisdictionName,
      officeText: effectiveOffice,
      districtText,
      candidateName,
      registrationDate,
      nominationPapersDate,
      declarationDate: effectiveDecl,
      filedOn,
      actions: rowActions,
      sourceUrl: meta.sourceUrl,
    });
  }

  return {
    clerk,
    jurisdictionName,
    sourceUrl: meta.sourceUrl,
    recognizedLayout,
    declarations,
    noncandidacyNotices,
    actions,
    strippedPiiColumns,
    errors,
  };
}

/**
 * Parses HTML candidate/noncandidacy tables and heading-grouped lists from companion Wisconsin
 * municipal clerk pages (e.g., Eau Claire, Superior, Green Bay) while:
 * - taking office and district context from preceding section headings;
 * - stopping cleanly at prior-year election headings (e.g. 2026) and `Former Candidates` sections;
 * - stripping private contact columns/strings in memory and keeping declarations and noncandidacy
 *   notices strictly separated.
 */
export function parseWiLocalClerkHtml(
  html: string,
  meta: {
    readonly clerk: string;
    readonly jurisdictionName: string;
    readonly sourceUrl: string;
    readonly electionDate?: string;
  },
): WiLocalClerkParseResult {
  const electionDate = meta.electionDate ?? WI_LOCAL_2027_ELECTION_DATE;
  const targetYear = Number(electionDate.slice(0, 4)) || 2027;
  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();

  const pageText = $.root().text();
  const recognizedLayout =
    /2027|spring\s+election|candidate|declaration\s+of\s+candidacy|non[-\s]?candidacy/iu.test(
      pageText,
    );

  const declarations: WiLocalDeclarationRecord[] = [];
  const noncandidacyNotices: WiLocalNoncandidacyNoticeEvent[] = [];
  const actions: WiLocalActionEvent[] = [];
  const seenDecl = new Set<string>();
  const seenNoncand = new Set<string>();
  let strippedPiiColumns = 0;
  let errors = 0;

  let currentOffice = 'City Council Member';
  let currentDistrict: string | null = null;
  let inNoncandSection = false;
  let sawOfficeHeading = false;

  const pushCandidate = (entry: {
    readonly personName: string;
    readonly officeText: string;
    readonly districtText: string | null;
    readonly isNoncand: boolean;
    readonly regDate: string | null;
    readonly papersDate: string | null;
    readonly declDate: string | null;
  }): void => {
    if (entry.isNoncand) {
      const ncKey = `${meta.clerk}|${entry.officeText.toLowerCase()}|${(entry.districtText ?? '').toLowerCase()}|${entry.personName.toLowerCase()}|${entry.declDate ?? ''}`;
      if (seenNoncand.has(ncKey)) return;
      seenNoncand.add(ncKey);
      noncandidacyNotices.push({
        kind: 'notification_of_noncandidacy',
        clerk: meta.clerk,
        jurisdictionName: meta.jurisdictionName,
        officeText: entry.officeText,
        districtText: entry.districtText,
        incumbentName: entry.personName,
        filedOn: entry.declDate,
        electionDate,
        amendmentUrl: meta.sourceUrl,
        removesIncumbent: false,
        infersOpenSeat: false,
        infersWithdrawal: false,
      });
      return;
    }

    const declKey = `${meta.clerk}|${entry.officeText.toLowerCase()}|${(entry.districtText ?? '').toLowerCase()}|${entry.personName.toLowerCase()}`;
    if (seenDecl.has(declKey)) return;
    seenDecl.add(declKey);

    const filedOn = entry.declDate ?? entry.papersDate ?? entry.regDate;
    const rowActions: WiLocalActionEvent[] = [];
    if (entry.regDate !== null) {
      rowActions.push({
        clerk: meta.clerk,
        jurisdictionName: meta.jurisdictionName,
        officeText: entry.officeText,
        districtText: entry.districtText,
        candidateName: entry.personName,
        actionKind: 'campaign_registration',
        actionDate: entry.regDate,
        sourceUrl: meta.sourceUrl,
      });
    }
    if (entry.papersDate !== null) {
      rowActions.push({
        clerk: meta.clerk,
        jurisdictionName: meta.jurisdictionName,
        officeText: entry.officeText,
        districtText: entry.districtText,
        candidateName: entry.personName,
        actionKind: 'nomination_papers',
        actionDate: entry.papersDate,
        sourceUrl: meta.sourceUrl,
      });
    }
    if (entry.declDate !== null) {
      rowActions.push({
        clerk: meta.clerk,
        jurisdictionName: meta.jurisdictionName,
        officeText: entry.officeText,
        districtText: entry.districtText,
        candidateName: entry.personName,
        actionKind: 'declaration_of_candidacy',
        actionDate: entry.declDate,
        sourceUrl: meta.sourceUrl,
      });
    }

    actions.push(...rowActions);
    declarations.push({
      clerk: meta.clerk,
      jurisdictionName: meta.jurisdictionName,
      officeText: entry.officeText,
      districtText: entry.districtText,
      candidateName: entry.personName,
      registrationDate: entry.regDate,
      nominationPapersDate: entry.papersDate,
      declarationDate: entry.declDate,
      filedOn,
      actions: rowActions,
      sourceUrl: meta.sourceUrl,
    });
  };

  // Walk headings, tables, and lists in document order so heading context stays exact and
  // prior-year / Former Candidates sections halt parsing cleanly.
  const nodes = $('h1, h2, h3, h4, h5, table, ul, ol').toArray();
  for (const el of nodes) {
    // Skip nested lists/headings inside a table (tables are processed as whole units).
    if ($(el).parents('table').length > 0) continue;

    const tag = el.tagName.toLowerCase();
    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5') {
      const text = $(el).text().replace(/\s+/gu, ' ').trim();
      if (text === '') continue;
      if (isPriorElectionHeading(text, targetYear)) {
        break;
      }
      if (NONCANDIDACY_SECTION_RE.test(text)) {
        inNoncandSection = true;
        const headingOffice = normalizeOfficeHeading(text);
        if (headingOffice !== null) {
          currentOffice = headingOffice;
          sawOfficeHeading = true;
        }
        const headingDist = extractDistrictFromHeading(text);
        currentDistrict = headingDist;
        continue;
      }
      if (DECLARATION_SECTION_RE.test(text)) {
        inNoncandSection = false;
      }
      const headingOffice = normalizeOfficeHeading(text);
      const headingDist = extractDistrictFromHeading(text);
      if (headingOffice !== null || headingDist !== null) {
        if (headingOffice !== null) {
          currentOffice = headingOffice;
          sawOfficeHeading = true;
          // Reset district when changing to a non-districted office or a new office without district.
          currentDistrict = headingDist;
        } else if (headingDist !== null) {
          currentDistrict = headingDist;
          sawOfficeHeading = true;
        }
      }
      continue;
    }

    if (tag === 'table') {
      const trs = $(el).find('tr').toArray();
      if (trs.length === 0) continue;

      const captionText = $(el).find('caption').text().replace(/\s+/gu, ' ').trim();
      if (captionText !== '' && isPriorElectionHeading(captionText, targetYear)) {
        break;
      }

      // Check immediate preceding paragraph/heading for stop guard or office/district context.
      const prevEl = $(el).prevAll('h1, h2, h3, h4, h5, p').first();
      const prevText = prevEl.text().replace(/\s+/gu, ' ').trim();
      if (prevText !== '' && isPriorElectionHeading(prevText, targetYear)) {
        break;
      }

      const firstRow = trs[0];
      if (firstRow === undefined) continue;
      const headerCells = $(firstRow)
        .find('th, td')
        .toArray()
        .map((cell) => $(cell).text().replace(/\s+/gu, ' ').trim());
      const hasTh = $(firstRow).find('th').length > 0;
      if (!hasTh && !headerCells.some((h) => classifyHeaderToken(h) !== null)) continue;

      const tableOffice =
        normalizeOfficeHeading(captionText) ?? normalizeOfficeHeading(prevText) ?? currentOffice;
      const tableDistrict =
        extractDistrictFromHeading(captionText) ??
        extractDistrictFromHeading(prevText) ??
        currentDistrict;
      const isNoncandTable =
        inNoncandSection ||
        NONCANDIDACY_SECTION_RE.test(captionText) ||
        NONCANDIDACY_SECTION_RE.test(prevText) ||
        headerCells.some((h) => /\bnon[-\s]?candidacy|el-?163\b/iu.test(h));

      const colKinds = headerCells.map((h) => {
        if (/\b(?:address|phone|telephone|email|e-mail|contact)\b/iu.test(h)) return 'private';
        if (/\b(?:candidate|name|incumbent)\b/iu.test(h)) return 'name';
        if (/\b(?:office|position|seat)\b/iu.test(h)) return 'office';
        if (/\b(?:district|dist\.?|ward|branch)\b/iu.test(h)) return 'district';
        if (/\b(?:registration|cf-?1)\b/iu.test(h)) return 'registration';
        if (/\b(?:nomination|papers)\b/iu.test(h)) return 'nominationPapers';
        if (/\b(?:declaration|el-?162)\b/iu.test(h)) return 'declaration';
        if (/\b(?:date|filed|received)\b/iu.test(h)) return 'date';
        return 'other';
      });

      for (const tr of trs.slice(1)) {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((cell) => $(cell).text().replace(/\s+/gu, ' ').trim());
        if (cells.length === 0) continue;

        let rawName = '';
        let rawOffice = tableOffice;
        let rawDistrict: string | null = tableDistrict;
        let regDate: string | null = null;
        let papersDate: string | null = null;
        let declDate: string | null = null;
        let genericDate: string | null = null;

        for (let idx = 0; idx < cells.length; idx += 1) {
          const val = cells[idx] ?? '';
          const kind = colKinds[idx] ?? 'other';
          if (kind === 'private') {
            if (val !== '') strippedPiiColumns += 1;
            continue;
          }
          if (isContactCell(val)) {
            strippedPiiColumns += 1;
            continue;
          }
          if (kind === 'name') {
            rawName = val;
          } else if (kind === 'office') {
            const off = normalizeOfficeHeading(val);
            if (off !== null) rawOffice = off;
            const inlineDist = extractDistrictFromHeading(val);
            if (inlineDist !== null) rawDistrict = inlineDist;
          } else if (kind === 'district') {
            rawDistrict = normalizeDistrictLabel(val);
          } else if (kind === 'registration') {
            regDate = parseWiUsDate(val);
          } else if (kind === 'nominationPapers') {
            papersDate = parseWiUsDate(val);
          } else if (kind === 'declaration') {
            declDate = parseWiUsDate(val);
          } else if (kind === 'date') {
            genericDate = parseWiUsDate(val);
          }
        }

        const personName = cleanPersonNamePreservingSuffix(rawName);
        if (personName === null) {
          if (declDate !== null || papersDate !== null || genericDate !== null) errors += 1;
          continue;
        }

        pushCandidate({
          personName,
          officeText: rawOffice,
          districtText: rawDistrict,
          isNoncand: isNoncandTable,
          regDate,
          papersDate,
          declDate: declDate ?? genericDate,
        });
      }
      continue;
    }

    // Structured bulleted/numbered lists under an explicit office/district heading (e.g. Green Bay).
    if ((tag === 'ul' || tag === 'ol') && sawOfficeHeading) {
      for (const li of $(el).children('li').toArray()) {
        const rawText = $(li).text().replace(/\s+/gu, ' ').trim();
        if (rawText === '') continue;
        if (isPriorElectionHeading(rawText, targetYear)) break;
        const inlineDate = parseWiUsDate(rawText);
        // Strip trailing date, parenthetical notes, or dash-separated contact/status details.
        const nameSegment =
          rawText
            .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b.*$/u, '')
            .split(/\s*(?:[-–—|]|,\s*\d)/u)[0]
            ?.trim() ?? '';
        if (isContactCell(rawText)) {
          strippedPiiColumns += 1;
        }
        const personName = cleanPersonNamePreservingSuffix(nameSegment);
        if (personName === null) continue;
        const isRowNoncand = inNoncandSection || NONCANDIDACY_SECTION_RE.test(rawText);
        pushCandidate({
          personName,
          officeText: currentOffice,
          districtText: currentDistrict,
          isNoncand: isRowNoncand,
          regDate: null,
          papersDate: null,
          declDate: inlineDate,
        });
      }
    }
  }

  return {
    clerk: meta.clerk,
    jurisdictionName: meta.jurisdictionName,
    sourceUrl: meta.sourceUrl,
    recognizedLayout,
    declarations,
    noncandidacyNotices,
    actions,
    strippedPiiColumns,
    errors,
  };
}

export * from './rules.ts';
