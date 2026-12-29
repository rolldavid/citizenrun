// Nevada Conservation Districts elected supervisors from the Nevada Department of Conservation
// and Natural Resources (DCNR) public annual report folder (`dcnrftp.ndep.nv.gov`).
//
// Under NRS 548.280, each of Nevada's 28 conservation districts is governed by five elected
// supervisors plus one or more appointed (county/city) supervisors. Each FY annual report PDF
// prints a page-1 board member table (or bulleted roster) with Name, Seat/Position, and Term.
//
// Reads only elected supervisor names, roles, and printed term dates; skips appointed, city,
// county, staff, resigned, and vacant rows so the five-seat elected office never overflows;
// never extends an ended term date; streams every file in memory (`transientStream: true`) and
// passes every emitted row through `cleanRows` so zero contact data is retained.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['nv-dcnr-conservation-reports'] as const;

export type NvConservationFolderSpec = {
  readonly fileId: string;
  readonly baseFile: string;
  readonly edition: string;
  readonly folderUrl: string;
};

export const NV_CONSERVATION_FY26_FOLDER: NvConservationFolderSpec = {
  fileId: '6ddv1sxy80keibqo5surba',
  baseFile: 'ALL%20CD%20reports%20FY26',
  edition: 'FY26',
  folderUrl:
    'https://dcnrftp.ndep.nv.gov/public/folder/6ddv1sxy80keibqo5surba/ALL%20CD%20reports%20FY26',
};

export const NV_CONSERVATION_REPORTS: DirectorySource = {
  key: 'nv-dcnr-conservation-reports',
  state: 'NV',
  name: 'Nevada Conservation Districts Annual Reports',
  publisher: 'Nevada Department of Conservation and Natural Resources',
  url: NV_CONSERVATION_FY26_FOLDER.folderUrl,
  hosts: ['dcnrftp.ndep.nv.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'Public state Cerberus FTP folder hosted by Nevada DCNR; robots.txt answered 404 and no terms restricting automated reading of public conservation district annual reports are published.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'termEnd', 'selection'],
  notes:
    'Reads page-1 elected board member tables from Nevada conservation district annual report PDFs hosted in the DCNR public folder. Skips appointed, city, county, staff, resigned, and vacant rows, caps each board at its five statutory elected seats (NRS 548.280), preserves printed end dates without extending expired terms, and streams PDFs in memory.',
};

const MAX_HTML_BYTES = 250_000;
const MAX_JSON_BYTES = 1_000_000;
const MAX_PDF_BYTES = 25_000_000;
const MAX_ELECTED_SEATS = 5;
const SAME_LINE_PT = 3.5;

const IsoDateSchema = z.iso.date();

const DirEntrySchema = z.object({
  name: z.string(),
  fname: z.string().optional(),
  type: z.string().optional(),
  size: z.number().optional(),
  time: z.string().optional(),
});

const DirListingSchema = z.object({
  aaData: z.array(DirEntrySchema),
});

/** Canonical Census unit names for Nevada's 28 conservation districts, keyed by file prefix / alias. */
const DISTRICT_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:bmcd|big\s+meadow)\b/iu, 'Big Meadow Conservation District'],
  [/\b(?:cvcd|carson\s+valley)\b/iu, 'Carson Valley Conservation District'],
  [/\b(?:clover(?:\s+valley|\s+vcd)?)\b/iu, 'Clover Valley Conservation District'],
  [/\b(?:dayton(?:\s+valley|\s+vcd)?)\b/iu, 'Dayton Valley Conservation District'],
  [/\b(?:duck\s+valley)\b/iu, 'Duck Valley Conservation District'],
  [/\b(?:esmeralda)\b/iu, 'Esmeralda Soil Conservation District'],
  [/\b(?:eureka)\b/iu, 'Eureka Conservation District'],
  [/\b(?:jiggs)\b/iu, 'Jiggs Conservation District'],
  [/\b(?:lahontan)\b/iu, 'Lahontan Conservation District'],
  [/\b(?:lamoille)\b/iu, 'Lamoille Conservation District'],
  [/\b(?:lander)\b/iu, 'Lander County Conservation District'],
  [/\b(?:lincoln)\b/iu, 'Lincoln County Conservation District'],
  [/\b(?:mason\s+valley)\b/iu, 'Mason Valley Conservation District'],
  [/\b(?:ntcd|nevada\s+tahoe)\b/iu, 'Nevada Tahoe Conservation District'],
  [/\b(?:neecd|ne\s+elko|northeast\s+elko)\b/iu, 'Northeast Elko Conservation District'],
  [/\b(?:owyhee)\b/iu, 'Owyhee Conservation District'],
  [/\b(?:pscd|paradise[- ]?sonoma)\b/iu, 'Paradise-Sonoma Conservation District'],
  [/\b(?:qrcd|quinn\s+river)\b/iu, 'Quinn River Conservation District'],
  [/\b(?:rvcd|ruby\s+valley)\b/iu, 'Ruby Valley Conservation District'],
  [/\b(?:smith(?:\s+valley|\s+vcd)?)\b/iu, 'Smith Valley Conservation District'],
  [
    /\b(?:cdsn|southern\s+nevada|conservation\s+district\s+of\s+southern\s+nevada)\b/iu,
    'Southern Nevada Conservation District',
  ],
  [/\b(?:snccd|southern\s+nye)\b/iu, 'Southern Nye County Conservation District'],
  [/\b(?:svcd|starr\s+valley)\b/iu, 'Starr Valley Conservation District'],
  [/\b(?:stillwater)\b/iu, 'Stillwater Conservation District'],
  [/\b(?:tcd|tonopah)\b/iu, 'Tonopah Conservation District'],
  [/\b(?:vya|vcd)\b/iu, 'Vya Conservation District'],
  [/\b(?:wscd|washoe[- ]?storey)\b/iu, 'Washoe-Storey Conservation District'],
  [/\b(?:wpcd|wpc\s+cd|white\s+pine)\b/iu, 'White Pine County Conservation District'],
];

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Last calendar day of `(year, month)` (`month` 1-12). */
function lastDayOfMonth(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, month, 0));
  return dt.toISOString().slice(0, 10);
}

/** Resolves a report filename or PDF title line to a canonical Nevada conservation district name. */
export function resolveNvConservationDistrict(text: string): string | null {
  const cleaned = words(text.replace(/[_-]+/gu, ' '));
  if (cleaned === '') return null;
  for (const [pattern, name] of DISTRICT_PATTERNS) {
    if (pattern.test(cleaned)) return name;
  }
  return null;
}

/** True when a folder entry is a conservation district annual report PDF (not a work plan/budget/grant). */
export function isAnnualReportFilename(name: string): boolean {
  if (!/\.pdf$/iu.test(name)) return false;
  const normalized = name.replace(/[_-]+/gu, ' ');
  if (/\b(?:work\s*plan|workplan|proposed|grant\s+funds)\b/iu.test(normalized)) return false;
  return /\b(?:annual|fiscal|financial)\b/iu.test(normalized) && /\brep[a-z]*t/iu.test(normalized);
}

/** Extracts the Cerberus FTP CSRF token from a public folder HTML document. */
export function extractCsrfToken(html: string): string | null {
  const m = /<meta\s+[^>]*name=["']csrftoken["'][^>]*content=["']([A-Za-z0-9_-]{8,128})["']/iu.exec(
    html,
  );
  if (m?.[1]) return m[1];
  const rev =
    /<meta\s+[^>]*content=["']([A-Za-z0-9_-]{8,128})["'][^>]*name=["']csrftoken["']/iu.exec(html);
  return rev?.[1] ?? null;
}

type TextLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
  readonly text: string;
};

/** Joins adjacent PDF text fragments on a line, collapsing intra-word kerning splits (`Amina A` + `nderson`). */
function joinFragments(items: readonly PdfItem[]): string {
  let acc = '';
  let prev: PdfItem | null = null;
  for (const item of items) {
    const piece = words(item.str);
    if (piece === '') continue;
    if (acc === '' || prev === null) {
      acc = piece;
      prev = item;
      continue;
    }
    const prevEnd = prev.x + (prev.width > 0 ? prev.width : prev.str.length * 5.5);
    const gap = item.x - prevEnd;
    const tightGap = prev.width > 0 ? gap < 2.5 : gap < 8;
    if (tightGap && /[A-Za-z]$/u.test(acc) && /^[a-z]/u.test(piece)) {
      acc += piece;
    } else {
      acc += ` ${piece}`;
    }
    prev = item;
  }
  return words(acc);
}

function groupLines(items: readonly PdfItem[]): TextLine[] {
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
    return { y: g[0]?.y ?? 0, items: g, text: joinFragments(g) };
  });
}

const SKIP_POSITION_RE =
  /\b(?:appointed|appointee|city|county|country|representative|rep\.?|staff|secretary|treasurer|clerk|coordinator|manager|administrator|bookkeeper|district\s+manager|employee|advisor|liaison|resigned|retired|former|vacant|vacancy|none|n\/a)\b/iu;

const SKIP_NAME_RE =
  /\b(?:vacant|vacancy|open|tbd|tba|unknown|unfilled|none|n\/a|no\s+city|no\s+county|city\s+appointee|county\s+appointee|resigned|position|positions|member|name|seat|term)\b/iu;

const ELECTED_POSITION_RE =
  /\b(?:chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|supervisor|elected)\b/iu;

function normalizeTwoDigitYear(raw: number): number {
  return raw < 100 ? 2000 + raw : raw;
}

/** Parses printed term start/end strings (`2022-2026`, `Jan 2022 - Dec 2026`, `term expires 12/31/30`). */
export function parseNvConservationTerm(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly vacancyAppointed: boolean;
} {
  const text = words(raw);
  const vacancyAppointed = /\bappointed\s+to\s+vacan|\bvacancy\b/iu.test(text);

  // Month Year - Month Year (e.g. `Jan 2022 – Dec 2026`)
  const monthRange =
    /\b([A-Za-z]{3,9})\.?\s+(20\d{2})\s*[-–—to]+\s*([A-Za-z]{3,9})\.?\s+(20\d{2})\b/iu.exec(text);
  if (monthRange?.[1] && monthRange[2] && monthRange[3] && monthRange[4]) {
    const sm = MONTHS[monthRange[1].toLowerCase()];
    const em = MONTHS[monthRange[3].toLowerCase()];
    if (sm !== undefined && em !== undefined) {
      const sy = Number(monthRange[2]);
      const ey = Number(monthRange[4]);
      return {
        termStart: `${String(sy)}-${String(sm).padStart(2, '0')}-01`,
        termEnd: lastDayOfMonth(ey, em),
        vacancyAppointed,
      };
    }
  }

  // MM/DD/YY or MM/DD/YYYY (e.g. `12/31/26`, `12/31/2028`, `term expires 12/31/30`)
  const slashDates = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/gu)];
  if (slashDates.length >= 1) {
    const toIso = (m: RegExpMatchArray): string | null => {
      const mm = Number(m[1]);
      const dd = Number(m[2]);
      const yy = normalizeTwoDigitYear(Number(m[3]));
      if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yy < 2015 || yy > 2040) return null;
      const iso = `${String(yy)}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    };
    const first = slashDates[0] ? toIso(slashDates[0]) : null;
    const lastMatch = slashDates.length >= 2 ? slashDates[slashDates.length - 1] : undefined;
    const last = lastMatch !== undefined ? toIso(lastMatch) : null;
    if (last !== null) {
      return { termStart: first, termEnd: last, vacancyAppointed };
    }
    if (first !== null) {
      return { termStart: null, termEnd: first, vacancyAppointed };
    }
  }

  // Year - Year (e.g. `2022-2026`, `2024 - 2028`)
  const yearRange = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (yearRange?.[1] && yearRange[2]) {
    const sy = Number(yearRange[1]);
    const ey = Number(yearRange[2]);
    if (ey >= sy && ey <= 2040) {
      return {
        termStart: `${String(sy)}-01-01`,
        termEnd: `${String(ey)}-12-31`,
        vacancyAppointed,
      };
    }
  }

  // Single 4-digit end year (e.g. `expires 2028` or `2028`)
  const singleYear = /\b(202\d|203\d)\b/u.exec(text);
  if (singleYear?.[1]) {
    return { termStart: null, termEnd: `${singleYear[1]}-12-31`, vacancyAppointed };
  }

  return { termStart: null, termEnd: null, vacancyAppointed };
}

function cleanSupervisorName(raw: string): string {
  return words(raw)
    .replace(/^[•●▪◦*-]\s*/u, '')
    .replace(/\s*\/\s*[^/]+$/u, '') // strip informal nickname after slash (`Doug Baker / Stretch`)
    .replace(/^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu, '')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();
}

function normalizeRole(rawPosition: string): string | null {
  const pos = words(rawPosition);
  if (/\bvice[- ]?chair/iu.test(pos)) return 'Vice Chair';
  if (/\bchair/iu.test(pos)) return 'Chair';
  return null;
}

function extractReportDate(lines: readonly TextLine[]): string | null {
  for (const line of lines.slice(0, 12)) {
    const mNamed = /\b(?:signed\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      line.text,
    );
    if (mNamed?.[1] && mNamed[2] && mNamed[3]) {
      const month = MONTHS[mNamed[1].toLowerCase()];
      const day = Number(mNamed[2]);
      const year = Number(mNamed[3]);
      if (month !== undefined && day >= 1 && day <= 31) {
        const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (IsoDateSchema.safeParse(iso).success) return iso;
      }
    }
    const mSlash = /^\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})\s*$/u.exec(line.text);
    if (mSlash?.[1] && mSlash[2] && mSlash[3]) {
      const iso = `${mSlash[3]}-${mSlash[1].padStart(2, '0')}-${mSlash[2].padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
  }
  return null;
}

type CandidateRow = {
  readonly rawName: string;
  readonly rawPosition: string;
  readonly rawTerm: string;
};

function extractTableCandidates(lines: readonly TextLine[]): CandidateRow[] {
  const headerIdx = lines.findIndex(
    (l) => /\b(?:Name|Member)\b/iu.test(l.text) && /\b(?:Seat|Position)\b/iu.test(l.text),
  );
  if (headerIdx < 0) return [];
  const hdr = lines[headerIdx];
  if (hdr === undefined) return [];
  const posTok = hdr.items.find((it) => /\b(?:Seat|Position)\b/iu.test(words(it.str)));
  const termTok = hdr.items.find((it) => /\b(?:Term|Seated)\b/iu.test(words(it.str)));
  if (!posTok) return [];

  const posX = posTok.x - 10;
  const termX = termTok ? termTok.x - 10 : posTok.x + 135;

  const out: CandidateRow[] = [];
  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (
      /\b(?:briefly\s+describe|mission|achievements|achieves|meetings|goals|outreach)\b/iu.test(
        line.text,
      )
    ) {
      break;
    }
    const nameItems = line.items.filter((it) => it.x < posX);
    const posItems = line.items.filter((it) => it.x >= posX && it.x < termX);
    const termItems = line.items.filter((it) => it.x >= termX);

    const rawName = joinFragments(nameItems);
    const rawPosition = joinFragments(posItems);
    const rawTerm = joinFragments(termItems);

    if (rawName === '' && rawPosition === '') continue;
    out.push({ rawName, rawPosition, rawTerm });
  }
  return out;
}

function extractBulletCandidates(lines: readonly TextLine[]): CandidateRow[] {
  const startIdx = lines.findIndex((l) => /conservation\s+district\s+information/iu.test(l.text));
  if (startIdx < 0) return [];
  const out: CandidateRow[] = [];
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) continue;
    if (!/^[•●▪◦*-]/u.test(line.text)) {
      if (out.length > 0) break;
      continue;
    }
    if (/please\s+identify\s+the\s+conservation\s+district/iu.test(line.text)) continue;
    if (/\b(?:briefly\s+describe|mission|meetings|goals)\b/iu.test(line.text)) break;

    const stripped = words(line.text.replace(/^[•●▪◦*-]\s*/u, ''));
    const termSplit = /\b(?:term\s+(?:expires?|ends?)|expires?)\s+(.+)$/iu.exec(stripped);
    const rawTerm = termSplit?.[1] ? words(termSplit[1]) : '';
    const left = termSplit ? words(stripped.slice(0, termSplit.index)) : stripped;
    const commaIdx = left.indexOf(',');
    if (commaIdx < 0) {
      out.push({ rawName: left, rawPosition: '', rawTerm });
    } else {
      out.push({
        rawName: words(left.slice(0, commaIdx)),
        rawPosition: words(left.slice(commaIdx + 1)),
        rawTerm,
      });
    }
  }
  return out;
}

/**
 * Parses page-1 (and optional page-2) PDF text items from one Nevada conservation district annual
 * report PDF into `DirectoryRow` records for its elected supervisors (NRS 548.280).
 */
export function parseNvConservationReportPages(
  pages: readonly (readonly PdfItem[])[],
  source: {
    readonly filename: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): {
  readonly districtName: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly scanned: boolean;
} {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { districtName: null, rows: [], unread: [], scanned: false };
  }
  const page1 = pages[0] ?? [];
  if (page1.length === 0) {
    return {
      districtName: resolveNvConservationDistrict(source.filename),
      rows: [],
      unread: [],
      scanned: true,
    };
  }

  const lines = groupLines(page1);
  const headingText = lines
    .slice(0, 8)
    .map((l) => l.text)
    .join(' ');
  const districtName =
    resolveNvConservationDistrict(headingText) ?? resolveNvConservationDistrict(source.filename);
  if (districtName === null) {
    return {
      districtName: null,
      rows: [],
      unread: [`Unrecognized district: ${source.filename}`],
      scanned: false,
    };
  }

  const asOf = extractReportDate(lines);
  let candidates = extractTableCandidates(lines);
  if (candidates.length === 0) {
    candidates = extractBulletCandidates(lines);
  }
  if (candidates.length === 0 && pages[1] && pages[1].length > 0) {
    const p2Lines = groupLines(pages[1]);
    candidates = extractTableCandidates(p2Lines);
    if (candidates.length === 0) candidates = extractBulletCandidates(p2Lines);
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenHolders = new Set<string>();

  for (const cand of candidates) {
    // Skip appointed, city, county, staff, resigned, and vacant rows so the five-seat office
    // never overflows (NRS 548.280).
    if (SKIP_POSITION_RE.test(cand.rawPosition)) continue;
    if (cand.rawName === '' || SKIP_NAME_RE.test(cand.rawName)) continue;
    if (/\bresigned\b/iu.test(cand.rawTerm)) continue;
    if (cand.rawPosition !== '' && !ELECTED_POSITION_RE.test(cand.rawPosition)) {
      continue;
    }

    const cleanedName = cleanSupervisorName(cand.rawName);
    if (cleanedName === '' || SKIP_NAME_RE.test(cleanedName)) continue;
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${districtName} | ${cand.rawPosition} | ${cand.rawName}`);
      continue;
    }

    const dedupeKey = holder.full.toLowerCase();
    if (seenHolders.has(dedupeKey)) continue;
    seenHolders.add(dedupeKey);

    const { termStart, termEnd, vacancyAppointed } = parseNvConservationTerm(cand.rawTerm);
    const role = normalizeRole(cand.rawPosition);
    const quoteParts = [
      districtName,
      cand.rawPosition || 'Supervisor',
      holder.full,
      ...(cand.rawTerm ? [cand.rawTerm] : []),
    ];

    rows.push(
      directoryRow({
        directory: NV_CONSERVATION_REPORTS.key,
        unit: {
          state: 'NV',
          name: districtName,
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: null,
        holder,
        role,
        termStart,
        termEnd,
        selection: vacancyAppointed ? 'appointed' : 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  // NRS 548.280: at most five elected supervisors per district; fail closed on overflow.
  if (rows.length > MAX_ELECTED_SEATS) {
    return {
      districtName,
      rows: [],
      unread: [
        ...unread,
        `${districtName} | overflow (${String(rows.length)} > ${String(MAX_ELECTED_SEATS)})`,
      ],
      scanned: false,
    };
  }

  return { districtName, rows, unread, scanned: false };
}

async function streamBytes(
  ctx: RunContext,
  url: string,
  opts: {
    readonly method?: 'GET' | 'POST';
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
    readonly maxBytes: number;
  },
): Promise<
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly kind: 'fail'; readonly read: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NV',
      method: opts.method ?? 'GET',
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      maxBytes: opts.maxBytes,
      transientStream: true,
      anonymousSession: true,
    },
    async (stream) => {
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    return { kind: 'fail', read: readFailure(NV_CONSERVATION_REPORTS.key, failureOf(url, res)) };
  }
  if (res.aborted || res.status !== 200) {
    return {
      kind: 'fail',
      read: { kind: 'fetch_error', directory: NV_CONSERVATION_REPORTS.key, url },
    };
  }
  return { kind: 'ok', bytes: new Uint8Array(Buffer.concat(chunks)), finalUrl: res.finalUrl };
}

/**
 * Fetches and parses elected conservation district supervisors from one or more Nevada DCNR
 * public annual report folders (FY26 by default; accepts additional FY27+ folder specs).
 * Merges newer edition reports over older ones by district name and drops rows whose printed
 * `termEnd` precedes `ctx.today`.
 */
export async function readNvConservationReports(
  ctx: RunContext,
  opts?: {
    readonly folders?: readonly NvConservationFolderSpec[];
    readonly readPdf?: PdfItemsReader;
  },
): Promise<DirectoryRead> {
  const directory = NV_CONSERVATION_REPORTS.key;
  const folders = opts?.folders ?? [NV_CONSERVATION_FY26_FOLDER];
  const readPdf = opts?.readPdf ?? pdfItems;
  const decoder = new TextDecoder('utf-8');

  const rowsByDistrict = new Map<string, readonly DirectoryRow[]>();
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const folder of folders) {
    const htmlRes = await streamBytes(ctx, folder.folderUrl, { maxBytes: MAX_HTML_BYTES });
    if (htmlRes.kind !== 'ok') {
      if (folders.length === 1) return htmlRes.read;
      failed.push(folder.folderUrl);
      continue;
    }
    const token = extractCsrfToken(decoder.decode(htmlRes.bytes));
    if (token === null) {
      if (folders.length === 1) return { kind: 'format', directory, url: folder.folderUrl };
      failed.push(folder.folderUrl);
      continue;
    }

    const dirUrl = `https://dcnrftp.ndep.nv.gov/public/op/${folder.fileId}/get_dir`;
    const formBody = new TextEncoder().encode(
      `cd=%2F&iDisplayStart=0&iDisplayLength=200&csrftoken=${encodeURIComponent(token)}`,
    );
    const dirRes = await streamBytes(ctx, dirUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        referer: folder.folderUrl,
      },
      body: formBody,
      maxBytes: MAX_JSON_BYTES,
    });
    if (dirRes.kind !== 'ok') {
      if (folders.length === 1) return dirRes.read;
      failed.push(dirUrl);
      continue;
    }

    let listing: z.infer<typeof DirListingSchema>;
    try {
      const parsed = DirListingSchema.safeParse(JSON.parse(decoder.decode(dirRes.bytes)));
      if (!parsed.success) {
        if (folders.length === 1) return { kind: 'format', directory, url: dirUrl };
        failed.push(dirUrl);
        continue;
      }
      listing = parsed.data;
    } catch {
      if (folders.length === 1) return { kind: 'format', directory, url: dirUrl };
      failed.push(dirUrl);
      continue;
    }

    const reportFiles = listing.aaData.filter((entry) => isAnnualReportFilename(entry.name));
    for (const file of reportFiles) {
      const encodedName = file.fname ?? encodeURIComponent(file.name);
      const pdfUrl = `https://dcnrftp.ndep.nv.gov/public/folder/${folder.fileId}/${folder.baseFile}/${encodedName}`;
      const pdfRes = await streamBytes(ctx, pdfUrl, { maxBytes: MAX_PDF_BYTES });
      if (pdfRes.kind !== 'ok') {
        if (pdfRes.read.kind === 'refused') refused.push(pdfUrl);
        else failed.push(pdfUrl);
        continue;
      }

      let pages: readonly (readonly PdfItem[])[];
      try {
        pages = await readPdf(pdfRes.bytes);
      } catch {
        failed.push(pdfUrl);
        continue;
      }

      documents += 1;
      const parsed = parseNvConservationReportPages(pages, {
        filename: file.name,
        sourceUrl: pdfUrl,
        readOn: ctx.today,
      });
      allUnread.push(...parsed.unread);
      if (parsed.districtName !== null && parsed.rows.length > 0) {
        // Later folders (e.g. FY27) replace earlier ones for the same district.
        rowsByDistrict.set(parsed.districtName, parsed.rows);
      }
    }
  }

  const allRows = [...rowsByDistrict.values()]
    .flat()
    .filter((row) => row.termEnd === null || row.termEnd >= ctx.today);

  allRows.sort((a, b) => {
    const ak = `${a.unit.name}|${a.holder?.full ?? ''}`;
    const bk = `${b.unit.name}|${b.holder?.full ?? ''}`;
    return ak < bk ? -1 : ak > bk ? 1 : 0;
  });

  if (documents === 0) {
    const firstRefused = refused[0];
    if (firstRefused !== undefined) {
      return { kind: 'refused', directory, url: firstRefused, status: null };
    }
    return { kind: 'format', directory, url: folders[0]?.folderUrl ?? NV_CONSERVATION_REPORTS.url };
  }

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
