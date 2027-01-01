// Florida Supervisors of Elections, county municipal leagues, and school district local
// elected-officials directory readers driven by `data/county-local-directories.yaml`
// (`shape: 'fl_soe_directory'`).
//
// Enforces across every county directory:
// - Strict menu-word, navigation, and boilerplate refusal so no menu heading becomes a person.
// - Zero-PII stripping before row construction plus `cleanRows` / `rowCarriesContact` validation.
// - Per-row term-end and next-election expiry filtering (dropping expired 2025/2026 terms).
// - Exclusion of appointed staff, clerks, managers, attorneys, student reps, landowner-elected
//   seats (Bay Lake, Lake Buena Vista, Central County WCD Seats 1/3/5), and vacant seats.
// - Column-coordinate PDF splitting for Broward League, Indian River, and Citrus County guides,
//   and zero-dependency ZIP/XML parsing for Hendry County DOCX rosters.
import { inflateRawSync } from 'node:zlib';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  filterRowsForStaleDirectoryEdition,
  isDirectoryEditionCurrent,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
  isTermEndBeyondReaderFloor,
} from './types.ts';

export type FlParseContext = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly editionDate?: string | null;
  readonly lastElectionDate?: string | null;
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat|\s+position)?|none(?:\s+on\s+record\.?)?|n\/a|tbd|tba|unfilled|pending|to\s+be\s+appointed|no\s+incumbent|seat\s+vacant)\b/iu;

const MENU_OR_BOILERPLATE_RE =
  /\b(?:skip\s+to|jump\s+to|back\s+to\s+top|read\s+more|find\s+out\s+more|click\s+here|email\s+me|visit\s+website|contact\s+us|search\s+website|office\s+hours|meeting\s+schedule|quick\s+links?|public\s+records|privacy\s+policy|helpful\s+links|polling\s+locations?|election\s+results|voter\s+information|official\s+website|city\s+hall|town\s+hall|administrative\s+officials|elected\s+officials|board\s+members?|school\s+board|county\s+commission|municipal\s+members|past\s+presidents?|associate\s+members?|trustee\s+members?|board\s+of\s+directors|clerk\s+commissioner|location|spanish|creole|english|register\s+to\s+vote|early\s+voting|vote\s+by\s+mail|track\s+my\s+ballot|about\s+us|resources|candidates|committees|calendar|agendas|minutes|disclaimer|accessibility|copyright)\b/iu;

const STAFF_OR_APPOINTED_RE =
  /\b(?:city\s+manager|town\s+manager|village\s+manager|county\s+administrator|county\s+manager|assistant\s+city\s+manager|deputy\s+city\s+manager|interim\s+city\s+manager|city\s+clerk(?!\s*\(elected\))|town\s+clerk|village\s+clerk|clerk\/treasurer|city\s+attorney|town\s+attorney|village\s+attorney|county\s+attorney|school\s+board\s+attorney|police\s+chief|fire\s+chief|public\s+information|executive\s+director|chief\s+executive\s+officer|superintendent|student\s+(?:school\s+board\s+)?member|student\s+representative|recording\s+secretary|staff\s+liaison|emergency\s+management|veterans?\s+administration|building\s+(?:&|and)\s+zoning|santa\s+rosa\s+island\s+authority|appointed\s+by|\bappointed\b|\bappt\.?\b|elected\s+by\s+landowners?)\b/iu;

const STREET_OR_ADDRESS_RE =
  /\b(?:\d{1,5}\s+[NSEW]\.?\s|\d{3,5}\s+[A-Za-z]|p\.?\s*o\.?\s*box|\b(?:ave|avenue|blvd|boulevard|rd|road|st|street|dr|drive|ln|lane|ct|court|cir|circle|hwy|highway|pkwy|parkway|terrace|trl|trail|way|suite|ste)\b\.?(?:\s|,|$)|fl\s+\d{5}|\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4})/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const ORDINAL_DISTRICT_MAP: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
};

function stripZeroWidth(raw: string): string {
  return words(raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff|\u00a0)/gu, ' '));
}

/** Normalizes Roman numeral (`District I`) or ordinal word (`First District`) seat labels. */
export function normalizeFlSeatLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = stripZeroWidth(raw)
    .replace(/\s*[–—-]\s*precincts?.*$/iu, '')
    .replace(/[,:;]+$/u, '')
    .trim();
  if (text === '') return null;

  const ordPrefix =
    /^(first|second|third|fourth|fifth|sixth|seventh)\s+(district|seat|group|ward|zone)\b/iu.exec(
      text,
    );
  if (ordPrefix?.[1] !== undefined && ordPrefix[2] !== undefined) {
    const num = ORDINAL_DISTRICT_MAP[ordPrefix[1].toLowerCase()];
    if (num !== undefined) {
      const kind = ordPrefix[2].charAt(0).toUpperCase() + ordPrefix[2].slice(1).toLowerCase();
      return `${kind} ${num}`;
    }
  }

  const labelNum =
    /\b(district|dist\.?|seat|group|ward|zone)\s*(?:#|no\.?)?\s*(vii|vi|iv|v|iii|ii|i|\d+[a-z]?|[A-H](?![a-z]))\b/iu.exec(
      text,
    );
  if (labelNum?.[1] !== undefined && labelNum[2] !== undefined) {
    const rawKind = labelNum[1].toLowerCase();
    const kind =
      rawKind === 'dist' || rawKind === 'dist.'
        ? 'District'
        : rawKind.charAt(0).toUpperCase() + rawKind.slice(1);
    const val = ORDINAL_DISTRICT_MAP[labelNum[2].toLowerCase()] ?? labelNum[2].toUpperCase();
    return `${kind} ${val}`;
  }

  if (/^at[- ]large$/iu.test(text)) return 'At-Large';
  text = text.replace(/^#\s*(\d+)$/u, 'Seat $1');
  return text;
}

/** Parses a Florida person name while strictly rejecting menu words, staff, contact info, and placeholders. */
export function parseFlPerson(raw: string): HolderName | null {
  let text = stripZeroWidth(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/\[email\s*protected\]/giu, ' ')
    .replace(/\bphoto\s+of\s+/giu, '')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/,\s*(?:M\.?P\.?A\.?|Esq\.?|Ph\.?D\.?|M\.?D\.?|CPA|CMC|PE)$/iu, '')
    .replace(/,\s*(?:Board\s+)?(?:Vice[- ]?)?Chair(?:man|woman|person)?$/iu, '')
    .replace(
      /,\s*(?:President|Vice\s+President|Mayor(?:\s+Pro\s+Tem(?:pore)?)?|Vice\s+Mayor|Deputy\s+Mayor|Pro[- ]?Tempore)$/iu,
      '',
    )
    .replace(/^(?:Hon\.|Honorable|Dr\.|Rev\.|Mr\.|Mrs\.|Ms\.|Cpt\.|Capt\.)\s+/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  // Fix stray punctuation like "Hoyt J, Lamb, JR" or trailing period on last name.
  text = text.replace(/\.$/u, '').trim();
  if (text === '' || text.length < 4 || text.length > 75) return null;
  if (
    VACANT_RE.test(text) ||
    MENU_OR_BOILERPLATE_RE.test(text) ||
    STAFF_OR_APPOINTED_RE.test(text)
  ) {
    return null;
  }
  if (STREET_OR_ADDRESS_RE.test(text) || looksPersonal(text)) return null;
  if (/\d|@|https?:\/\/|www\.|\/|\|/iu.test(text)) return null;

  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  // Fix uppercase suffix like ", JR" -> ", Jr."
  text = text.replace(/,\s*JR$/u, ', Jr.').replace(/,\s*SR$/u, ', Sr.');

  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (MENU_OR_BOILERPLATE_RE.test(holder.full) || VACANT_RE.test(holder.full)) return null;
  return holder;
}

/** Parses a Florida term-end date or next-election year into `YYYY-MM-DD`, `YYYY-MM`, or `YYYY`. */
export function parseFlTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = stripZeroWidth(raw);
  if (text === '') return null;

  // Named full date: "January 2, 2027" / "November 7, 2028"
  const namedFull =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20[2-3]\d)\b/iu.exec(
      text,
    );
  if (namedFull?.[1] !== undefined && namedFull[2] !== undefined && namedFull[3] !== undefined) {
    const m = MONTH_INDEX[namedFull[1].toLowerCase()];
    const d = Number(namedFull[2]);
    if (m !== undefined && d >= 1 && d <= 31) {
      return `${namedFull[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Named month + year: "November 2028", "January 2027"
  const namedMy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20[2-3]\d)\b/iu.exec(
      text,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const m = MONTH_INDEX[namedMy[1].toLowerCase()];
    if (m !== undefined) {
      return `${namedMy[2]}-${String(m).padStart(2, '0')}`;
    }
  }

  // Slash MM/YYYY: "11/2028", "1/2029"
  const slashMy = /\b(0?[1-9]|1[0-2])\/(20[2-3]\d)\b/u.exec(text);
  if (slashMy?.[1] !== undefined && slashMy[2] !== undefined) {
    return `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
  }

  // Range YYYY-YYYY: "2024-2028"
  const range = /\b20[1-3]\d\s*[-–—]\s*(20[2-3]\d)\b/u.exec(text);
  if (range?.[1] !== undefined) return range[1];

  // Explicit label: "Next Election: 2028", "Retention Election: 2026"
  const explicit =
    /\b(?:next\s+elections?|retention\s+election|term\s+(?:ends?|expires?)|expires?)\s*:?\s*(20[2-3]\d)\b/iu.exec(
      text,
    );
  if (explicit?.[1] !== undefined) return explicit[1];

  const bare = /\b(20[2-3]\d)\b/u.exec(text);
  if (bare?.[1] !== undefined) return bare[1];

  return null;
}

/**
 * True when `termEnd` has expired relative to `readOn` (`YYYY-MM-DD`).
 * For bare 4-digit years (e.g. `2026`), Florida local elections conclude by November,
 * so any bare year `<= readYear` once `readOn >= YYYY-11-15` is treated as expired.
 */
export function isFlTermExpired(termEnd: string | null, readOn: string): boolean {
  return isTermEndBeyondReaderFloor(termEnd, readOn);
}

function makeFlRow(opts: {
  readonly ctx: FlParseContext;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly holder: HolderName;
  readonly party?: DirectoryRow['party'];
  readonly termEnd?: string | null;
  readonly quote?: string;
}): DirectoryRow | null {
  if (isFlTermExpired(opts.termEnd ?? null, opts.ctx.readOn)) return null;
  const seat =
    opts.seat !== undefined && opts.seat !== null ? normalizeFlSeatLabel(opts.seat) : null;
  const quoteParts = [
    opts.unitName,
    opts.officeTitle,
    seat,
    opts.holder.full,
    opts.termEnd ?? null,
  ].filter((p): p is string => p !== null && p !== '');
  const row = directoryRow({
    directory: opts.ctx.directory,
    unit: {
      state: 'FL',
      county: opts.ctx.county,
      name: words(opts.unitName),
      kind: opts.unitKind,
    },
    officeTitle: words(opts.officeTitle),
    bodyName: opts.bodyName !== undefined && opts.bodyName !== null ? words(opts.bodyName) : null,
    seat,
    role: opts.role ?? null,
    holder: opts.holder,
    party: opts.party ?? null,
    termStart: null,
    termEnd: opts.termEnd ?? null,
    selection: 'elected',
    sourceUrl: opts.ctx.sourceUrl,
    quote: opts.quote !== undefined ? words(opts.quote) : quoteParts.join(' | '),
    readOn: opts.ctx.readOn,
  });
  return rowCarriesContact(row) ? null : row;
}

function dedupeFlRows(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const seen = new Set<string>();
  const out: DirectoryRow[] = [];
  for (const row of rows) {
    const key = [
      row.unit.name.toLowerCase(),
      row.unit.kind,
      (row.officeTitle ?? '').toLowerCase(),
      (row.seat ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

function municipalityKindFromName(name: string): DirectoryUnitKind {
  if (/^town\s+of\b|\btown$/iu.test(name)) return 'town';
  if (/^village\s+of\b|\bvillage$/iu.test(name)) return 'village';
  return 'city';
}

function normalizeMunicipalityName(raw: string): string {
  const cleaned = stripZeroWidth(raw)
    .replace(/^the\s+/iu, '')
    .replace(/\s+(?:city|town|village)\s+(?:council|commission|government|officials)$/iu, '')
    .trim();
  if (/^(?:city|town|village)\s+of\s+/iu.test(cleaned)) {
    const parts = /^(city|town|village)\s+of\s+(.+)$/iu.exec(cleaned);
    if (parts?.[1] !== undefined && parts[2] !== undefined) {
      const kind = parts[1].charAt(0).toUpperCase() + parts[1].slice(1).toLowerCase();
      const rest =
        parts[2] === parts[2].toUpperCase() && /[A-Z]{2}/u.test(parts[2])
          ? normalizeCase(parts[2])
          : parts[2];
      return `${kind} of ${rest.replace(/\bDe\s+Land\b/iu, 'DeLand').replace(/\bDeland\b/u, 'DeLand')}`;
    }
  }
  const cased =
    cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)
      ? normalizeCase(cleaned)
      : cleaned;
  return cased.replace(/\bDe\s+Land\b/iu, 'DeLand').replace(/\bDeland\b/u, 'DeLand');
}

// --- Pure zero-dependency DOCX paragraph reader ---

function unescapeXml(xml: string): string {
  return xml
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&#(\d+);/gu, (_m, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/giu, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Extracts non-empty text paragraphs from a `.docx` ZIP archive's `word/document.xml`. */
export function extractDocxParagraphs(bytes: Uint8Array): string[] {
  const buf = Buffer.from(bytes);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from the end of the file.
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return [];

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;
  let xmlString: string | null = null;

  for (let i = 0; i < cdCount && pos + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name !== 'word/document.xml') continue;
    if (localHeaderOffset + 30 > buf.length) break;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) break;
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);
    const raw = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (raw !== null) {
      xmlString = raw.toString('utf8');
    }
    break;
  }

  if (xmlString === null) return [];
  const paragraphs: string[] = [];
  const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(xmlString)) !== null) {
    const inner = pm[1] ?? '';
    const texts: string[] = [];
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gu;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      if (tm[1] !== undefined) texts.push(unescapeXml(tm[1]));
    }
    const line = stripZeroWidth(texts.join(''));
    if (line !== '') paragraphs.push(line);
  }
  return paragraphs;
}

// --- 1. Palm Beach County League of Cities (39 municipalities) ---

const PB_ELECTED_TITLE_RE =
  /^(Mayor(?:\s+Pro\s+Tem(?:pore)?)?|Vice\s+Mayor|Deputy\s+Mayor|Assistant\s+Mayor|Pro\s+Tem(?:pore)?|Commission(?:er)?|Council\s*Member|Councilmember|Councilor|Councilman|Councilwoman|Council\s+President|Council\s+Vice\s+President|Treasurer|President\s+Pro\s+Tem)\b(?:\s*[-–—:,]?\s*(.*))?$/iu;

export function parsePalmBeachLeagueHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('table').each((_idx, tbl) => {
    let heading = '';
    let prev = $(tbl).prev();
    for (let k = 0; k < 6 && prev.length > 0; k += 1) {
      const t = stripZeroWidth(prev.text());
      if (t !== '' && t.length < 80 && /^(?:City|Town|Village)\s+of\s+/iu.test(t)) {
        heading = normalizeMunicipalityName(t);
        break;
      }
      prev = prev.prev();
    }
    if (heading === '') return;

    const unitKind = municipalityKindFromName(heading);
    const bodyName = `${heading} ${unitKind === 'town' ? 'Town Council' : unitKind === 'village' ? 'Village Council' : 'City Council'}`;
    let inElected = false;

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td, th')
          .toArray()
          .map((c) => stripZeroWidth($(c).text()))
          .filter((s) => s !== '');
        const line = cells.join(' ').trim();
        if (line === '') return;

        if (/administrative\s+officials/iu.test(line)) {
          inElected = false;
          return;
        }
        if (/elected\s*(?:&|and)\s*appointed\s+officials/iu.test(line)) {
          inElected = true;
          return;
        }
        if (!inElected) return;
        if (STAFF_OR_APPOINTED_RE.test(line)) return;

        let rawTitle = '';
        let rawName = '';
        if (cells.length >= 2) {
          rawTitle = cells[0] ?? '';
          rawName = cells[1] ?? '';
        } else {
          const m = PB_ELECTED_TITLE_RE.exec(line);
          if (m?.[1] === undefined || m[2] === undefined) return;
          rawTitle = m[1];
          rawName = m[2];
        }

        if (STAFF_OR_APPOINTED_RE.test(rawTitle) || !PB_ELECTED_TITLE_RE.test(rawTitle)) return;
        const holder = parseFlPerson(rawName);
        if (holder === null) return;

        const seatMatch = /\b(?:District|Seat|Group|Ward)\s*(?:#|No\.?)?\s*(\d+|[A-H])\b/iu.exec(
          `${rawTitle} ${rawName}`,
        );
        const isMayor = /^mayor$/iu.test(rawTitle.trim());
        const role = /vice\s+mayor/iu.test(rawTitle)
          ? 'Vice Mayor'
          : /deputy\s+mayor/iu.test(rawTitle)
            ? 'Deputy Mayor'
            : /pro\s+tem/iu.test(rawTitle)
              ? 'Mayor Pro Tem'
              : null;

        const row = makeFlRow({
          ctx,
          unitName: heading,
          unitKind,
          officeTitle: isMayor
            ? 'Mayor'
            : rawTitle.replace(/\s*(?:District|Seat|Group|Ward)\s+\S+$/iu, '').trim(),
          bodyName: isMayor ? null : bodyName,
          seat: seatMatch?.[0] ?? null,
          role,
          holder,
          quote: `${heading} | ${rawTitle} | ${holder.full}`,
        });
        if (row !== null) rows.push(row);
      });
  });

  return dedupeFlRows(rows);
}

// --- 2. Broward League of Cities Membership Directory PDF (30 municipalities) ---

const BROWARD_TOWN_NAMES: ReadonlySet<string> = new Set([
  'davie',
  'hillsboro beach',
  'lauderdale-by-the-sea',
  'pembroke park',
  'southwest ranches',
]);

const BROWARD_VILLAGE_NAMES: ReadonlySet<string> = new Set(['sea ranch lakes']);

function joinPdfItems(items: readonly { readonly str: string; readonly x: number }[]): string {
  let out = '';
  for (let i = 0; i < items.length; i += 1) {
    const cur = items[i]?.str ?? '';
    if (cur === '') continue;
    if (out === '') {
      out = cur;
    } else if (/^[.,;:)\]]/u.test(cur) || /[(-]$/u.test(out)) {
      out += cur;
    } else {
      out += ` ${cur}`;
    }
  }
  return stripZeroWidth(out);
}

export function parseBrowardLeaguePdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let inMunicipal = false;

  for (const page of pages) {
    const pageText = page.map((line) => joinPdfItems(line)).join(' ');
    if (/MUNICIPAL\s+MEMBERS/iu.test(pageText) && page.length <= 6) {
      inMunicipal = true;
      continue;
    }
    if (!inMunicipal) continue;

    // Stop when reaching BROWARD COUNTY page at the end of municipal members.
    const firstLine = page[0] !== undefined ? joinPdfItems(page[0]) : '';
    if (/^BROWARD\s+COUNTY\b/iu.test(firstLine)) break;
    if (firstLine === '' || firstLine.length > 45 || /\d/u.test(firstLine)) continue;

    const rawCity = normalizeCase(firstLine).replace(/\bBy-The-Sea\b/u, 'by-the-Sea');
    const lowerCity = rawCity.toLowerCase();
    const unitKind: DirectoryUnitKind = BROWARD_TOWN_NAMES.has(lowerCity)
      ? 'town'
      : BROWARD_VILLAGE_NAMES.has(lowerCity)
        ? 'village'
        : 'city';
    const unitName = `${unitKind === 'town' ? 'Town' : unitKind === 'village' ? 'Village' : 'City'} of ${rawCity}`;
    const bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : unitKind === 'village' ? 'Village Council' : 'City Commission'}`;

    // Strictly take ONLY the left column (`x < 235`) below the photo row (`y < 590`) where
    // MAYOR / VICE MAYOR / DEPUTY MAYOR / COMMISSIONERS / COUNCILMEMBERS appear.
    const leftLines: string[] = [];
    for (const line of page) {
      const leftItems = line.filter((it) => it.x < 235);
      if (leftItems.length === 0) continue;
      const text = joinPdfItems(leftItems);
      if (text === '') continue;
      leftLines.push(text);
    }

    let currentHeading: string | null = null;
    for (const line of leftLines) {
      if (/^Click\s+here\s+to\s+email/iu.test(line)) continue;
      if (/^\d{1,3}$/u.test(line)) continue;

      if (
        /^(?:MAYOR|VICE\s+MAYOR|DEPUTY\s+MAYOR|ASSISTANT\s+DEPUTY\s+MAYOR|COMMISSIONERS?|CLERK\s+COMMISSIONER|COUNCIL\s*MEMBERS?|COUNCIL\s+PRESIDENT|MAYOR\s+PRO\s+TEM)$/iu.test(
          line,
        )
      ) {
        currentHeading = line.toUpperCase();
        continue;
      }
      if (currentHeading === null) continue;
      if (STAFF_OR_APPOINTED_RE.test(line) || MENU_OR_BOILERPLATE_RE.test(line)) continue;

      const splitSeat =
        /^(.+?)\s*[-–—]\s*((?:District|Seat|Group|Zone|Ward|At[- ]Large)\b.*)$/iu.exec(line);
      const rawName = splitSeat?.[1] ?? line;
      const seat = splitSeat?.[2] ?? null;
      const holder = parseFlPerson(rawName);
      if (holder === null) continue;

      const isMayor = currentHeading === 'MAYOR';
      const role =
        currentHeading === 'VICE MAYOR'
          ? 'Vice Mayor'
          : currentHeading === 'DEPUTY MAYOR'
            ? 'Deputy Mayor'
            : currentHeading === 'ASSISTANT DEPUTY MAYOR'
              ? 'Assistant Deputy Mayor'
              : currentHeading === 'MAYOR PRO TEM'
                ? 'Mayor Pro Tem'
                : null;
      const officeTitle = isMayor
        ? 'Mayor'
        : currentHeading.includes('COUNCIL')
          ? 'Council Member'
          : 'Commissioner';

      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle,
        bodyName: isMayor ? null : bodyName,
        seat,
        role,
        holder,
        quote: `${unitName} | ${currentHeading} | ${holder.full}`,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

// --- 3. Orange County SOE (`voteorangefl.gov/your-elected-officials/`) ---

const ORANGE_EXCLUDED_UNITS: ReadonlySet<string> = new Set([
  'bay lake',
  'lake buena vista',
  'city of bay lake',
  'city of lake buena vista',
]);

const ORANGE_TOWN_NAMES: ReadonlySet<string> = new Set(['eatonville', 'oakland', 'windermere']);

export function parseOrangeOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('details').each((_idx, el) => {
    const summary = stripZeroWidth($(el).children('summary').first().text());
    if (summary === '' || summary === 'Municipalities') return;
    if (
      /^(?:President|U\.S\.|Governor|State\s+Senate|State\s+House|Judicial|Supreme\s+Court|\d+\w*\s+District\s+Appellate|\d+\w*\s+Judicial\s+Circuit|County\s+Court|County\s+Mayor|Constitutional\s+Officers)/iu.test(
        summary,
      )
    ) {
      return;
    }
    if (ORANGE_EXCLUDED_UNITS.has(summary.toLowerCase())) return;

    let unitName: string;
    let unitKind: DirectoryUnitKind;
    let bodyName: string;

    if (/^School\s+Board$/iu.test(summary)) {
      unitName = 'Orange County Public Schools';
      unitKind = 'school_district';
      bodyName = 'Orange County School Board';
    } else if (/^Soil\s*(?:&|and)\s*Water$/iu.test(summary)) {
      unitName = 'Orange Soil and Water Conservation District';
      unitKind = 'special_district';
      bodyName = 'Orange Soil and Water Conservation District Board of Supervisors';
    } else {
      const lower = summary.toLowerCase();
      unitKind = ORANGE_TOWN_NAMES.has(lower) ? 'town' : 'city';
      unitName = `${unitKind === 'town' ? 'Town' : 'City'} of ${summary}`;
      bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Council'}`;
    }

    // Only parse direct records of this details block (avoid double-reading nested details).
    $(el)
      .children('.oc-officials__section, ul.oc-officials__list')
      .find('> li.oc-officials__record, > ul.oc-officials__list > li.oc-officials__record')
      .each((_rIdx, rec) => {
        const rawName = stripZeroWidth($(rec).find('.oc-officials__name').first().text());
        const rawSeatLine = stripZeroWidth($(rec).find('.oc-officials__seat').first().text());
        if (rawName === '' || STAFF_OR_APPOINTED_RE.test(`${rawName} ${rawSeatLine}`)) return;

        let nextElection: string | null = null;
        $(rec)
          .find('dl.oc-officials__facts div')
          .each((_fIdx, div) => {
            const dt = stripZeroWidth($(div).find('dt').text());
            const dd = stripZeroWidth($(div).find('dd').text());
            if (/next\s+election/iu.test(dt)) {
              nextElection = parseFlTermEnd(dd);
            }
          });

        const holder = parseFlPerson(rawName);
        if (holder === null) return;

        const parts = rawSeatLine.split(/[·•|]/u).map((s) => stripZeroWidth(s));
        const officeRaw = parts[0] ?? 'Member';
        const seatRaw = parts[1] ?? rawSeatLine;
        const seat = /\b(?:District|Seat|Group|Ward|Zone|At[- ]Large)\b/iu.test(seatRaw)
          ? normalizeFlSeatLabel(seatRaw)
          : null;
        const isMayor = /^mayor$/iu.test(officeRaw);
        const role = /chair/iu.test(officeRaw)
          ? /vice/iu.test(officeRaw)
            ? 'Vice Chair'
            : 'Chair'
          : /vice\s+mayor/iu.test(officeRaw)
            ? 'Vice Mayor'
            : null;

        const row = makeFlRow({
          ctx,
          unitName,
          unitKind,
          officeTitle: isMayor ? 'Mayor' : officeRaw,
          bodyName: isMayor ? null : bodyName,
          seat,
          role,
          holder,
          termEnd: nextElection,
        });
        if (row !== null) rows.push(row);
      });
  });

  return dedupeFlRows(rows);
}

// --- 4. Volusia County SOE (`municipal.stml` and `county.stml`) ---

export function parseVolusiaMunicipalHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('h3').each((_idx, h) => {
    const headingRaw = stripZeroWidth($(h).text());
    if (!/(?:city|town|village)\s+of\s+/iu.test(headingRaw)) return;
    const unitName = normalizeMunicipalityName(headingRaw);
    const unitKind = municipalityKindFromName(unitName);
    const bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`;

    const ul = $(h).nextAll('ul').first();
    if (ul.length === 0) return;

    ul.children('li').each((_lIdx, li) => {
      const strongText = stripZeroWidth($(li).children('strong').first().text());
      const fullLiText = stripZeroWidth($(li).text());
      if (strongText === '' || STAFF_OR_APPOINTED_RE.test(fullLiText)) return;

      const termEnd = parseFlTermEnd(fullLiText);
      const dash = /^(.+?)\s*[-–—]\s*(.+)$/u.exec(strongText);
      if (dash?.[1] === undefined || dash[2] === undefined) return;
      const left = stripZeroWidth(dash[1]);
      const right = stripZeroWidth(dash[2]);
      const holder = parseFlPerson(right);
      if (holder === null) return;

      const seatMatch =
        /\b(?:District|Zone|Seat|Group|Ward|At[- ]Large)\s*(?:#|No\.?)?\s*(?:\d+|[A-H])?\b/iu.exec(
          left,
        );
      const isMayor = /^mayor$/iu.test(left);
      const role = /vice\s+mayor/iu.test(left)
        ? 'Vice Mayor'
        : /mayor\s+pro\s+tem/iu.test(left)
          ? 'Mayor Pro Tem'
          : null;

      const cleanTitle = left
        .replace(/\s*\/\s*(?:Vice\s+Mayor|Mayor\s+Pro\s+Tem(?:pore)?|Deputy\s+Mayor)$/iu, '')
        .replace(/\s*(?:District|Zone|Seat|Group|Ward)\s*(?:#|No\.?)?\s*(?:\d+|[A-H])?.*$/iu, '')
        .trim();

      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle: isMayor ? 'Mayor' : cleanTitle || 'Commissioner',
        bodyName: isMayor ? null : bodyName,
        seat: seatMatch?.[0] ?? null,
        role,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    });
  });

  return dedupeFlRows(rows);
}

export function parseVolusiaCountyHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('h3').each((_idx, h) => {
    const heading = stripZeroWidth($(h).text());
    let unitName: string;
    let unitKind: DirectoryUnitKind;
    let officeTitle: string;
    let bodyName: string;

    if (/school\s+board/iu.test(heading)) {
      unitName = 'Volusia County Schools';
      unitKind = 'school_district';
      officeTitle = 'School Board Member';
      bodyName = 'Volusia County School Board';
    } else if (/west\s+volusia\s+hospital\s+authority/iu.test(heading)) {
      unitName = 'West Volusia Hospital Authority';
      unitKind = 'special_district';
      officeTitle = 'Hospital Authority Commissioner';
      bodyName = 'West Volusia Hospital Authority Board of Commissioners';
    } else if (/soil\s*(?:&|and)\s*water\s+conservation/iu.test(heading)) {
      unitName = 'Volusia Soil and Water Conservation District';
      unitKind = 'special_district';
      officeTitle = 'Supervisor';
      bodyName = 'Volusia Soil and Water Conservation District Board of Supervisors';
    } else if (/community\s+development\s+district/iu.test(heading)) {
      unitName = heading;
      unitKind = 'special_district';
      officeTitle = 'Supervisor';
      bodyName = `${heading} Board of Supervisors`;
    } else {
      return;
    }

    let cursor = $(h).next();
    while (cursor.length > 0 && !cursor.is('h2, h3')) {
      const blockText = stripZeroWidth(cursor.text());
      if (/appointed\s+by/iu.test(blockText)) break;
      if (cursor.is('ul')) {
        cursor.children('li').each((_lIdx, li) => {
          const rawHtml = $(li).html() ?? '';
          const parts = rawHtml
            .replace(/<br\s*\/?>/giu, '\n')
            .replace(/<\/(?:strong|p|div|li)>/giu, '\n')
            .replace(/<[^>]+>/gu, ' ')
            .split('\n')
            .map((s) => stripZeroWidth(s))
            .filter(Boolean);
          const fullText = parts.join(' ');
          if (STAFF_OR_APPOINTED_RE.test(fullText)) return;

          const termEnd = parseFlTermEnd(fullText);
          let seat: string | null = null;
          let role: string | null = null;
          let holder: HolderName | null = null;

          for (const part of parts) {
            if (/^(?:phone|email|next\s+elections?|address|term)/iu.test(part)) continue;
            if (/\b(?:Group|Seat|District)\s*(?:#|No\.?)?\s*[A-Z0-9]+/iu.test(part)) {
              const splitInline =
                /^((?:Group|Seat|District)\s*(?:#|No\.?)?\s*[A-Z0-9]+(?:\s*[-/]\s*(?:Seat|Chair|Vice\s+Chair)\s*[A-Z0-9]*)?)\s*[-–—:]\s*(.+)$/iu.exec(
                  part,
                );
              if (splitInline?.[1] !== undefined && splitInline[2] !== undefined) {
                seat = splitInline[1];
                holder = parseFlPerson(splitInline[2]);
              } else {
                seat = part.replace(/\s*\/\s*(?:Vice\s+)?Chair.*$/iu, '').trim();
                if (/vice\s+chair/iu.test(part)) role = 'Vice Chair';
                else if (/chair/iu.test(part)) role = 'Chair';
              }
              continue;
            }
            if (holder === null) {
              const parsed = parseFlPerson(part);
              if (parsed !== null) holder = parsed;
            }
          }

          if (holder === null) return;
          const row = makeFlRow({
            ctx,
            unitName,
            unitKind,
            officeTitle,
            bodyName,
            seat,
            role,
            holder,
            termEnd,
          });
          if (row !== null) rows.push(row);
        });
      }
      cursor = cursor.next();
    }
  });

  return dedupeFlRows(rows);
}

function htmlToBreakLines(html: string): string[] {
  const $ = load(html);
  $('script, style, nav, header, footer, noscript').remove();
  $('br').replaceWith('\n');
  $('p, div, li, h1, h2, h3, h4, h5, h6, tr').after('\n');
  const root = $('main, #content, .content, article').first();
  const text = (root.length > 0 ? root : $('body')).text() || '';
  return text
    .split('\n')
    .map((s) => stripZeroWidth(s))
    .filter(Boolean);
}

// --- 5. Manatee County SOE (`votemanatee.gov/elected-officials/`) ---

export function parseManateeOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let unitKind: DirectoryUnitKind | null = null;
  let officeTitle = 'Member';
  let bodyName: string | null = null;
  let pendingSeat: string | null = null;
  let pendingRole: string | null = null;
  let pendingHolder: HolderName | null = null;
  let skipCurrentOffice = false;

  const flush = (termEnd: string | null): void => {
    if (
      termEnd !== null &&
      pendingHolder !== null &&
      unitName !== null &&
      unitKind !== null &&
      !skipCurrentOffice
    ) {
      const isMayor = /^mayor$/iu.test(officeTitle);
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle,
        bodyName: isMayor ? null : bodyName,
        seat: pendingSeat,
        role: pendingRole,
        holder: pendingHolder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
    pendingHolder = null;
  };

  for (const line of lines) {
    // Section transitions
    if (/^School\s+Board$/iu.test(line)) {
      flush(null);
      unitName = 'School District of Manatee County';
      unitKind = 'school_district';
      officeTitle = 'School Board Member';
      bodyName = 'Manatee County School Board';
      pendingSeat = null;
      pendingRole = null;
      skipCurrentOffice = false;
      continue;
    }
    if (/^Manatee\s+County\s+Mosquito\s+Control/iu.test(line)) {
      flush(null);
      unitName = 'Manatee County Mosquito Control District';
      unitKind = 'special_district';
      officeTitle = 'Commissioner';
      bodyName = 'Manatee County Mosquito Control District Board of Commissioners';
      pendingSeat = null;
      pendingRole = null;
      skipCurrentOffice = false;
      continue;
    }
    if (/^Manatee\s+River\s+Soil/iu.test(line)) {
      flush(null);
      unitName = 'Manatee River Soil and Water Conservation District';
      unitKind = 'special_district';
      officeTitle = 'Supervisor';
      bodyName = 'Manatee River Soil and Water Conservation District Board of Supervisors';
      pendingSeat = null;
      pendingRole = null;
      skipCurrentOffice = false;
      continue;
    }
    if (
      /Fire\s+(?:Control|Rescue|and\s+Rescue|&\s+Rescue|District)\b/iu.test(line) &&
      !/^Fire\s+Districts$/iu.test(line)
    ) {
      flush(null);
      unitName = line;
      unitKind = 'special_district';
      officeTitle = 'Fire Commissioner';
      bodyName = `${line} Board of Commissioners`;
      pendingSeat = null;
      pendingRole = null;
      skipCurrentOffice = false;
      continue;
    }
    if (/^(?:City|Town)\s+of\s+[A-Z]/u.test(line)) {
      flush(null);
      unitName = normalizeMunicipalityName(line);
      unitKind = municipalityKindFromName(unitName);
      officeTitle = 'Commissioner';
      bodyName = `${unitName} ${unitKind === 'town' ? 'Town Commission' : 'City Commission'}`;
      pendingSeat = null;
      pendingRole = null;
      skipCurrentOffice = false;
      continue;
    }
    if (
      /^(?:Board\s+of\s+County\s+Commissioners|Constitutional\s+Officers|Judges?|State\s+Offices|Federal\s+Offices|Political\s+Party|State\s+Committe)/iu.test(
        line,
      )
    ) {
      flush(null);
      unitName = null;
      unitKind = null;
      pendingSeat = null;
      skipCurrentOffice = true;
      continue;
    }
    if (unitName === null) continue;

    // Sub-office headings inside a unit
    if (/^(?:City\s+Clerk|Town\s+Clerk|Chief|Fire\s+Chief|Clerk)$/iu.test(line)) {
      flush(null);
      skipCurrentOffice = true;
      pendingSeat = null;
      continue;
    }
    if (/^Mayor$/iu.test(line)) {
      flush(null);
      skipCurrentOffice = false;
      officeTitle = 'Mayor';
      pendingSeat = null;
      pendingRole = null;
      continue;
    }
    if (/^(?:Commissioners?|Council\s*Members?|Ward\s+\d+|At[- ]Large)$/iu.test(line)) {
      flush(null);
      skipCurrentOffice = false;
      officeTitle = 'Commissioner';
      pendingSeat = /^(?:Ward|At[- ]Large)/iu.test(line) ? line : null;
      pendingRole = null;
      continue;
    }
    if (/^(?:District|Group|Seat|Ward)\s+\d+/iu.test(line)) {
      flush(null);
      skipCurrentOffice = false;
      if (unitKind === 'city' || unitKind === 'town') {
        officeTitle = 'Commissioner';
      }
      pendingSeat = line.replace(/\s*[-–—]\s*(?:Sarasota|Manatee|At[- ]Large).*$/iu, '').trim();
      pendingRole = null;
      continue;
    }

    // Term expiration line completes the pending holder
    if (/Term\s+Expires?:/iu.test(line)) {
      const termEnd = parseFlTermEnd(line);
      flush(termEnd);
      continue;
    }

    if (
      skipCurrentOffice ||
      /^(?:Office:|Phone:|Email:|Website:|Fax:|www\.|http)/iu.test(line) ||
      STREET_OR_ADDRESS_RE.test(line)
    ) {
      continue;
    }

    // Strip inline email addresses printed on the same line as a person's name (e.g. Palmetto).
    const nameCandidate = stripZeroWidth(
      line
        .replace(/(?:\s*[-–—|,:(\s]\s*)(?:e-?mail\s*:?\s*)?\S+@\S+.*$/iu, '')
        .replace(/^\s*\S+@\S+.*$/u, '')
        .replace(/(?:\s*[-–—|,:]\s*|\s+)e-?mail\s*:?\s*$/iu, ''),
    );
    const holder = parseFlPerson(nameCandidate);
    if (holder !== null) {
      if (pendingHolder !== null) flush(null);
      pendingHolder = holder;
    }
  }
  flush(null);

  return dedupeFlRows(rows);
}

// --- 6. Seminole County SOE (`voteseminole.gov/elections/elected-officials/`) ---

export function parseSeminoleOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let mode: 'none' | 'school' | 'soil' | 'city' = 'none';
  let currentUnit = '';
  let currentSeat: string | null = null;

  for (const line of lines) {
    const sbMatch = /^Seminole\s+County\s+School\s+Board,?\s*(District\s+\d+)$/iu.exec(line);
    if (sbMatch?.[1] !== undefined) {
      mode = 'school';
      currentUnit = 'Seminole County Public Schools';
      currentSeat = sbMatch[1];
      continue;
    }
    if (/^Seminole\s+Soil\s+and\s+Water\s+Conservation\s+District$/iu.test(line)) {
      mode = 'soil';
      currentUnit = 'Seminole Soil and Water Conservation District';
      currentSeat = null;
      continue;
    }
    if (/^(?:City|Town)\s+of\s+[A-Z]/u.test(line)) {
      mode = 'city';
      currentUnit = normalizeMunicipalityName(line);
      currentSeat = null;
      continue;
    }
    if (
      /^(?:Party\s+Officials|Democratic\s+Executive|Republican\s+Executive|Seminole\s+County\s+Commission)/iu.test(
        line,
      )
    ) {
      mode = 'none';
      continue;
    }
    if (mode === 'none') continue;

    if (mode === 'school') {
      if (STREET_OR_ADDRESS_RE.test(line) || /www\.|\.org|\.gov|\.us/iu.test(line)) continue;
      const holder = parseFlPerson(line);
      if (holder !== null && currentSeat !== null) {
        const row = makeFlRow({
          ctx,
          unitName: currentUnit,
          unitKind: 'school_district',
          officeTitle: 'School Board Member',
          bodyName: 'Seminole County School Board',
          seat: currentSeat,
          holder,
        });
        if (row !== null) rows.push(row);
        currentSeat = null;
      }
      continue;
    }

    // Soil & Cities use `Label | Name` lines
    const pipe = /^([^|]+)\|\s*(.+)$/u.exec(line);
    if (pipe?.[1] === undefined || pipe[2] === undefined) continue;
    const label = stripZeroWidth(pipe[1]);
    const rawName = stripZeroWidth(pipe[2]);
    if (VACANT_RE.test(rawName)) continue;
    const holder = parseFlPerson(rawName);
    if (holder === null) continue;

    if (mode === 'soil') {
      const seat = /^\d+$/u.test(label) ? `Group ${label}` : label;
      const row = makeFlRow({
        ctx,
        unitName: currentUnit,
        unitKind: 'special_district',
        officeTitle: 'Supervisor',
        bodyName: 'Seminole Soil and Water Conservation District Board of Supervisors',
        seat,
        holder,
      });
      if (row !== null) rows.push(row);
    } else {
      const isMayor = /^mayor$/iu.test(label);
      const seatMatch = /\b(?:District|Seat|Group|Ward)\s+\d+\b/iu.exec(label);
      const role = /mayor\//iu.test(label) ? 'Mayor' : null;
      const row = makeFlRow({
        ctx,
        unitName: currentUnit,
        unitKind: municipalityKindFromName(currentUnit),
        officeTitle: isMayor ? 'Mayor' : 'Commissioner',
        bodyName: isMayor ? null : `${currentUnit} City Commission`,
        seat: seatMatch?.[0] ?? null,
        role,
        holder,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

// --- 7. Gadsden County (`CITY-OFFICIALS-1.pdf` + `federal-state-local-officials/`) ---

export function parseGadsdenCityPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';

  for (const page of pages) {
    for (const line of page) {
      const text = joinPdfItems(line);
      if (text === '') continue;

      const cityMatch = /^(CITY|TOWN)\s+OF\s+([A-Z][A-Z\s]+?)(?:\s*[-–—]{1,}|$)/u.exec(text);
      if (cityMatch?.[1] !== undefined && cityMatch[2] !== undefined) {
        unitName = normalizeMunicipalityName(`${cityMatch[1]} of ${cityMatch[2]}`);
        unitKind = municipalityKindFromName(unitName);
        continue;
      }
      if (unitName === null) continue;

      // Never emit appointed seats or lines without a seat/name/year structure.
      if (/\bappointed\b/iu.test(text)) continue;

      // Format: `Dist. 1 Jane Doe—D 2029--------------- 123 Main Street...`
      // Strip everything from the 4-digit year onward so home street addresses are never read.
      const rowMatch =
        /^(Dist\.?\s*\d+|Group\s+\d+|Seat\s+\d+|At[- ]Large|Mayor)\s+(.+?)\s*[-–—]+\s*(R|D|NPA|NP|IND|DEM|REP)\b\s*(20[2-3]\d)\b/iu.exec(
          text,
        );
      if (rowMatch?.[1] === undefined || rowMatch[2] === undefined || rowMatch[4] === undefined) {
        continue;
      }
      const seatRaw = rowMatch[1];
      const nameRaw = rowMatch[2].replace(/\.+$/u, '').trim();
      const party = normalizeParty(rowMatch[3] ?? '');
      const termEnd = rowMatch[4];
      const holder = parseFlPerson(nameRaw);
      if (holder === null) continue;

      const isMayor = /^mayor$/iu.test(seatRaw);
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle: isMayor
          ? 'Mayor'
          : unitKind === 'town'
            ? 'Town Council Member'
            : 'City Commissioner',
        bodyName: isMayor
          ? null
          : `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`,
        seat: isMayor ? null : seatRaw,
        holder,
        party,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

export function parseGadsdenAllHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i] ?? '';
    const m = /^SCHOOL\s+BOARD\s+MEMBER\s+(DISTRICT\s+\d+)$/iu.exec(line);
    if (m?.[1] === undefined) continue;
    const holder = parseFlPerson(lines[i + 1] ?? '');
    if (holder === null) continue;
    const row = makeFlRow({
      ctx,
      unitName: 'Gadsden County Public Schools',
      unitKind: 'school_district',
      officeTitle: 'School Board Member',
      bodyName: 'Gadsden County School Board',
      seat: m[1],
      holder,
    });
    if (row !== null) rows.push(row);
  }
  return dedupeFlRows(rows);
}

// --- 8. Escambia County SOE (`escambiavotes.gov/elected-officials-in-escambia-county`) ---

export function parseEscambiaOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let unitKind: DirectoryUnitKind | null = null;
  let officeTitle = 'Member';
  let bodyName: string | null = null;
  let pendingSeat: string | null = null;
  let pendingHolder: HolderName | null = null;
  let pendingParty: DirectoryRow['party'] = null;
  let skipSection = true;

  const flush = (termEnd: string | null): void => {
    if (
      termEnd !== null &&
      pendingHolder !== null &&
      unitName !== null &&
      unitKind !== null &&
      !skipSection
    ) {
      const isMayor = /^mayor$/iu.test(officeTitle);
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle,
        bodyName: isMayor ? null : bodyName,
        seat: pendingSeat,
        holder: pendingHolder,
        party: pendingParty,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
    pendingHolder = null;
    pendingParty = null;
  };

  for (const line of lines) {
    if (/^Emerald\s+Coast\s+Utilities\s+Authority/iu.test(line)) {
      flush(null);
      unitName = 'Emerald Coast Utilities Authority';
      unitKind = 'special_district';
      officeTitle = 'Board Member';
      bodyName = 'Emerald Coast Utilities Authority Board';
      pendingSeat = null;
      skipSection = false;
      continue;
    }
    if (/^School\s+Board\s+Members/iu.test(line)) {
      flush(null);
      unitName = 'Escambia County Public Schools';
      unitKind = 'school_district';
      officeTitle = 'School Board Member';
      bodyName = 'Escambia County School Board';
      pendingSeat = null;
      skipSection = false;
      continue;
    }
    if (/^Pensacola\s+Mayor\s+and\s+City\s+Council/iu.test(line)) {
      flush(null);
      unitName = 'City of Pensacola';
      unitKind = 'city';
      officeTitle = 'City Council Member';
      bodyName = 'City of Pensacola City Council';
      pendingSeat = null;
      skipSection = false;
      continue;
    }
    if (/^Escambia\s+Soil\s+and\s+Water\s+Conservation\s+District/iu.test(line)) {
      flush(null);
      unitName = 'Escambia Soil and Water Conservation District';
      unitKind = 'special_district';
      officeTitle = 'Supervisor';
      bodyName = 'Escambia Soil and Water Conservation District Board of Supervisors';
      pendingSeat = null;
      skipSection = false;
      continue;
    }
    if (/^Century\s+Mayor\s+and\s+Town\s+Council/iu.test(line)) {
      flush(null);
      unitName = 'Town of Century';
      unitKind = 'town';
      officeTitle = 'Town Council Member';
      bodyName = 'Town of Century Town Council';
      pendingSeat = null;
      skipSection = false;
      continue;
    }
    if (
      /^(?:Santa\s+Rosa\s+Island\s+Authority|Circuit\s+Court\s+Judges|County\s+Court\s+Judges|Board\s+of\s+County\s+Commissioners|Constitutional\s+Officers)/iu.test(
        line,
      )
    ) {
      flush(null);
      skipSection = true;
      unitName = null;
      continue;
    }
    if (skipSection || unitName === null) continue;

    if (/^Mayor$/iu.test(line)) {
      flush(null);
      officeTitle = 'Mayor';
      pendingSeat = null;
      continue;
    }
    if (/^(?:District|Seat|Group)\s+\d+/iu.test(line)) {
      flush(null);
      if (officeTitle === 'Mayor') {
        officeTitle = unitKind === 'town' ? 'Town Council Member' : 'City Council Member';
      }
      pendingSeat = line;
      continue;
    }
    if (/^Term\s+expires/iu.test(line)) {
      flush(parseFlTermEnd(line));
      continue;
    }
    if (
      /^(?:e-?mail:|http|www\.|office:|p\.?\s*o\.?\s*box|\(\d{3}\)|fax)/iu.test(line) ||
      STREET_OR_ADDRESS_RE.test(line)
    ) {
      continue;
    }
    const partyMatch = /\((Republican|Democrat|NPA|Nonpartisan)\)/iu.exec(line);
    const holder = parseFlPerson(line);
    if (holder !== null) {
      if (pendingHolder !== null) flush(null);
      pendingHolder = holder;
      pendingParty = partyMatch?.[1] !== undefined ? normalizeParty(partyMatch[1]) : null;
    }
  }
  flush(null);

  return dedupeFlRows(rows);
}

// --- 9. Putnam County SOE (`municipal.php` and `county.php`) ---

export function parsePutnamHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('h2').each((_idx, el) => {
    const title = stripZeroWidth($(el).text());
    const desc = stripZeroWidth($(el).nextAll('.rz-business-desc').first().text());
    if (title === '' || desc === '') return;

    const nameMatch = /Name:\s*([^]+?)(?=Party:|Term\s+Length:|Next\s+Election:|$)/iu.exec(desc);
    const partyMatch = /Party:\s*([A-Za-z]+)/iu.exec(desc);
    const nextMatch = /Next\s+Election:\s*(20[2-3]\d)/iu.exec(desc);
    if (nameMatch?.[1] === undefined) return;
    const holder = parseFlPerson(nameMatch[1]);
    if (holder === null) return;
    const termEnd = nextMatch?.[1] ?? null;
    const party = partyMatch?.[1] !== undefined ? normalizeParty(partyMatch[1]) : null;

    let unitName: string;
    let unitKind: DirectoryUnitKind;
    let officeTitle: string;
    let bodyName: string | null;
    let seat: string | null = null;

    const muniMatch =
      /^((?:City|Town)\s+of\s+[A-Za-z\s]+?)\s+(Mayor\/Commissioner|Mayor|Commissioner|Town\s+Council|City\s+Council)(?:[,\s]+(.*))?$/iu.exec(
        title,
      );
    if (muniMatch?.[1] !== undefined && muniMatch[2] !== undefined) {
      unitName = normalizeMunicipalityName(muniMatch[1]);
      unitKind = municipalityKindFromName(unitName);
      const rawOff = stripZeroWidth(muniMatch[2]);
      const isMayor = /^mayor/iu.test(rawOff);
      officeTitle = isMayor
        ? 'Mayor'
        : /council/iu.test(rawOff)
          ? 'Council Member'
          : 'Commissioner';
      bodyName = isMayor
        ? null
        : `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`;
      seat = muniMatch[3] !== undefined && muniMatch[3].trim() !== '' ? muniMatch[3].trim() : null;
    } else if (/^School\s+Board\s+(District\s+\d+)$/iu.test(title)) {
      unitName = 'Putnam County School District';
      unitKind = 'school_district';
      officeTitle = 'School Board Member';
      bodyName = 'Putnam County School Board';
      seat = title.replace(/^School\s+Board\s+/iu, '');
    } else if (/^Soil\s*(?:&|and)\s*Water\s+Conservation\s+(District\s+\d+)$/iu.test(title)) {
      unitName = 'Putnam Soil and Water Conservation District';
      unitKind = 'special_district';
      officeTitle = 'Supervisor';
      bodyName = 'Putnam Soil and Water Conservation District Board of Supervisors';
      seat = title.replace(/^Soil\s*(?:&|and)\s*Water\s+Conservation\s+/iu, '');
    } else {
      return;
    }

    const row = makeFlRow({
      ctx,
      unitName,
      unitKind,
      officeTitle,
      bodyName,
      seat,
      holder,
      party,
      termEnd,
    });
    if (row !== null) rows.push(row);
  });

  return dedupeFlRows(rows);
}

// --- 10. Indian River County SOE 4-Column Guide PDF ---

export function parseIndianRiverPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const page2 = pages[1];
  if (page2 === undefined) return [];
  const rows: DirectoryRow[] = [];

  // Split Page 2 strictly by column x-coordinate:
  // Col 2 (250 <= x < 505): School Board, Hospital District, Soil & Water, Mosquito Control,
  //   Sebastian Inlet District (intentionally skipped here so Brevard emits it once).
  // Col 3 (505 <= x < 760): Municipalities (Fellsmere, Sebastian, Vero Beach, Indian River Shores, Orchid).
  const col2Lines: string[] = [];
  const col3Lines: string[] = [];

  for (const line of page2) {
    const c2 = joinPdfItems(line.filter((it) => it.x >= 250 && it.x < 505));
    const c3 = joinPdfItems(line.filter((it) => it.x >= 505 && it.x < 760));
    if (c2 !== '') col2Lines.push(c2);
    if (c3 !== '') col3Lines.push(c3);
  }

  // Parse Column 2 (School Board & Special Districts)
  {
    let unitName: string | null = null;
    let unitKind: DirectoryUnitKind = 'special_district';
    let officeTitle = 'Member';
    let bodyName: string | null = null;
    let skipUnit = false;

    for (const line of col2Lines) {
      if (/^School\s+Board\s+Members/iu.test(line)) {
        unitName = 'School District of Indian River County';
        unitKind = 'school_district';
        officeTitle = 'School Board Member';
        bodyName = 'Indian River County School Board';
        skipUnit = false;
        continue;
      }
      if (/^Indian\s+River\s+County\s+Hospital\s+District/iu.test(line)) {
        unitName = 'Indian River County Hospital District';
        unitKind = 'special_district';
        officeTitle = 'Trustee';
        bodyName = 'Indian River County Hospital District Board of Trustees';
        skipUnit = false;
        continue;
      }
      if (/^Indian\s+River\s+Soil\s+and\s+Water\s+Conservation\s+District/iu.test(line)) {
        unitName = 'Indian River Soil and Water Conservation District';
        unitKind = 'special_district';
        officeTitle = 'Supervisor';
        bodyName = 'Indian River Soil and Water Conservation District Board of Supervisors';
        skipUnit = false;
        continue;
      }
      if (/^Indian\s+River\s+Mosquito\s+Control\s+District/iu.test(line)) {
        unitName = 'Indian River Mosquito Control District';
        unitKind = 'special_district';
        officeTitle = 'Commissioner';
        bodyName = 'Indian River Mosquito Control District Board of Commissioners';
        skipUnit = false;
        continue;
      }
      if (/^Sebastian\s+Inlet/iu.test(line)) {
        // Counted once on Brevard's post-2026 updated list.
        skipUnit = true;
        unitName = null;
        continue;
      }
      if (skipUnit || unitName === null) continue;
      if (/\(appointed\)|\bVacant\b/iu.test(line)) continue;

      const m = /^((?:District|Seat)\s+\d+)\s*[-–—]\s*(.+?)\s+(20\d{2}\s*-\s*20\d{2})$/iu.exec(
        line,
      );
      if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) continue;
      const seat = m[1];
      const nameAndRole = m[2];
      const termEnd = parseFlTermEnd(m[3]);
      const role = /vice\s+chair/iu.test(nameAndRole)
        ? 'Vice Chair'
        : /chair/iu.test(nameAndRole)
          ? 'Chair'
          : null;
      const holder = parseFlPerson(nameAndRole);
      if (holder === null) continue;

      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle,
        bodyName,
        seat,
        role,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  // Parse Column 3 (Municipalities)
  {
    let unitName: string | null = null;
    let unitKind: DirectoryUnitKind = 'city';
    let bodyName: string | null = null;

    for (const line of col3Lines) {
      const mHeading = /^([A-Z][A-Z\s]+?)\s+(CITY|TOWN)\s+COUNCIL$/u.exec(line);
      if (mHeading?.[1] !== undefined && mHeading[2] !== undefined) {
        unitKind = mHeading[2] === 'TOWN' ? 'town' : 'city';
        unitName = `${unitKind === 'town' ? 'Town' : 'City'} of ${normalizeCase(mHeading[1].trim())}`;
        bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Council'}`;
        continue;
      }
      if (unitName === null) continue;
      if (/\(appointed\)|\bVacant\b/iu.test(line)) continue;

      const mRow = /^(.+?)\s+(20\d{2}\s*-\s*20\d{2})$/u.exec(line);
      if (mRow?.[1] === undefined || mRow[2] === undefined) continue;
      const nameAndRole = mRow[1];
      const termEnd = parseFlTermEnd(mRow[2]);
      const isMayor = /,\s*Mayor$/iu.test(nameAndRole);
      const role = /vice\s+mayor/iu.test(nameAndRole)
        ? 'Vice Mayor'
        : /mayor\s+pro\s+tem/iu.test(nameAndRole)
          ? 'Mayor Pro Tem'
          : null;
      const holder = parseFlPerson(nameAndRole);
      if (holder === null) continue;

      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle: isMayor ? 'Mayor' : 'Council Member',
        bodyName: isMayor ? null : bodyName,
        role,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  const deduped = dedupeFlRows(rows);
  const editionDate = ctx.editionDate ?? null;
  const lastElection = ctx.lastElectionDate ?? null;
  if (
    editionDate !== null &&
    lastElection !== null &&
    !isDirectoryEditionCurrent(editionDate, lastElection)
  ) {
    return [...filterRowsForStaleDirectoryEdition(deduped, editionDate, lastElection)];
  }
  return deduped;
}

// --- 11. Hendry County SOE DOCX Rosters (Special Districts, Cities, School Board) ---

export function parseHendrySpecialDistrictsDocx(
  paragraphs: readonly string[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let officeTitle = 'Supervisor';
  let bodyName: string | null = null;
  let inCentralCounty = false;

  // Join Central County WCD multi-paragraph seat/elector pairs first.
  const normalized: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i] ?? '';
    if (
      /^Seat\s*#?\s*\d+/iu.test(p) &&
      !/Elected\s+by/iu.test(p) &&
      i + 1 < paragraphs.length &&
      (/Elected\s+by/iu.test(paragraphs[i + 1] ?? '') || /@/u.test(paragraphs[i + 1] ?? ''))
    ) {
      const merged = [p, paragraphs[i + 1] ?? ''];
      i += 1;
      if (i + 1 < paragraphs.length && /^Elected\s+by/iu.test(paragraphs[i + 1] ?? '')) {
        merged.push(paragraphs[i + 1] ?? '');
        i += 1;
      }
      normalized.push(merged.join(' '));
      continue;
    }
    normalized.push(p);
  }

  for (const para of normalized) {
    if (/^HENDRY\s+HOSPITAL\s+BOARD/iu.test(para)) {
      unitName = 'Hendry County Hospital Authority';
      officeTitle = 'Board Member';
      bodyName = 'Hendry County Hospital Authority Board';
      inCentralCounty = false;
      continue;
    }
    if (/^LEHIGH\s+ACRES\s+MUNICIPAL\s+SERVICES\s+IMPROVEMENT\s+DISTRICT/iu.test(para)) {
      unitName = 'Lehigh Acres Municipal Services Improvement District';
      officeTitle = 'Commissioner';
      bodyName = 'Lehigh Acres Municipal Services Improvement District Board of Commissioners';
      inCentralCounty = false;
      continue;
    }
    if (/^HENDRY\s+SOIL\s+AND\s+WATER\s+CONSERVATION\s+DISTRICT/iu.test(para)) {
      unitName = 'Hendry Soil and Water Conservation District';
      officeTitle = 'Supervisor';
      bodyName = 'Hendry Soil and Water Conservation District Board of Supervisors';
      inCentralCounty = false;
      continue;
    }
    if (/^PORT\s+LABELLE\s+COMMUNITY\s+DEVELOPMENT\s+DISTRICT/iu.test(para)) {
      unitName = 'Port LaBelle Community Development District';
      officeTitle = 'Supervisor';
      bodyName = 'Port LaBelle Community Development District Board of Supervisors';
      inCentralCounty = false;
      continue;
    }
    if (/^CENTRAL\s+COUNTY\s+WATER\s+CONTROL\s+DISTRICT/iu.test(para)) {
      unitName = 'Central County Water Control District';
      officeTitle = 'Supervisor';
      bodyName = 'Central County Water Control District Board of Supervisors';
      inCentralCounty = true;
      continue;
    }
    if (unitName === null) continue;

    // A single paragraph may contain multiple seats ("District #1 – ... District #2 – ...").
    const chunks = para.split(/(?=(?:District|Seat)\s*#?\s*\d+\s*[-–—])/iu);
    for (const chunk of chunks) {
      const m = /^((?:District|Seat)\s*#?\s*\d+)\s*[-–—]\s*(.+)$/iu.exec(chunk.trim());
      if (m?.[1] === undefined || m[2] === undefined) continue;
      const seat = m[1];
      const rest = m[2];
      if (/\bVacant\b|\bAppt\.?\b|\bAppointed\b/iu.test(rest)) continue;
      if (inCentralCounty) {
        if (/elected\s+by\s+landowners?/iu.test(rest)) continue;
        if (!/elected\s+by\s+qualified\s+voters?/iu.test(rest)) continue;
      }

      const termEnd = parseFlTermEnd(rest);
      // Strip emails, "Elected by ...", "Term YYYY-YYYY", and county tags before name parse.
      const cleanedName = rest
        .replace(/\S+@\S+/gu, ' ')
        .replace(/\bElected\s+by\s+[A-Za-z\s]+/iu, ' ')
        .replace(/,?\s*(?:Term\s+)?20\d{2}\s*[-–—]\s*20\d{2}.*$/iu, '')
        .replace(/\([^)]*\)/gu, ' ')
        .trim();
      const holder = parseFlPerson(cleanedName);
      if (holder === null) continue;

      const row = makeFlRow({
        ctx,
        unitName,
        unitKind: 'special_district',
        officeTitle,
        bodyName,
        seat,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

export function parseHendryCityDocx(
  paragraphs: readonly string[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;

  for (const para of paragraphs) {
    if (/^City\s+of\s+(LaBelle|Clewiston)$/iu.test(para)) {
      unitName = normalizeMunicipalityName(para);
      continue;
    }
    if (unitName === null) continue;
    if (/^(?:Website:|http|\d+\s+West|Telephone)/iu.test(para)) continue;
    if (/\bAppt\.?\b|\bAppointed\b|\bVacant\b/iu.test(para)) continue;

    const termEnd = parseFlTermEnd(para);
    const bodyName = `${unitName} City Commission`;

    // LaBelle: "Mayor Commissioner – Vince Ross Term 2026-2030"
    const titled =
      /^([A-Za-z\s]+Commissioner)\s*[-–—]\s*(.+?)(?:\s+Term)?\s+20\d{2}\s*[-–—]\s*20\d{2}/iu.exec(
        para,
      );
    if (titled?.[1] !== undefined && titled[2] !== undefined) {
      const office = stripZeroWidth(titled[1]);
      const holder = parseFlPerson(titled[2]);
      if (holder === null) continue;
      const isMayor = /^Mayor/iu.test(office);
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind: 'city',
        officeTitle: isMayor ? 'Mayor' : office,
        bodyName: isMayor ? null : bodyName,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    // Clewiston: "Jimmy Pittman Term 2024-2028"
    const bare = /^(.+?)\s+(?:Term\s+)?20\d{2}\s*[-–—]\s*20\d{2}$/iu.exec(para);
    if (bare?.[1] !== undefined) {
      const holder = parseFlPerson(bare[1]);
      if (holder === null) continue;
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind: 'city',
        officeTitle: 'City Commissioner',
        bodyName,
        holder,
        termEnd,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

export function parseHendryCountyDocx(
  paragraphs: readonly string[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let inSchoolBoard = false;

  for (const para of paragraphs) {
    if (/^SCHOOL\s+BOARD/iu.test(para)) {
      inSchoolBoard = true;
      continue;
    }
    if (!inSchoolBoard) continue;
    const m =
      /^(District\s*#?\s*\d+)\s*[-–—]\s*(.+?)\s+(?:Term\s+)?(20\d{2}\s*[-–—]\s*20\d{2})/iu.exec(
        para,
      );
    if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) continue;
    const holder = parseFlPerson(m[2]);
    if (holder === null) continue;
    const row = makeFlRow({
      ctx,
      unitName: 'Hendry County School District',
      unitKind: 'school_district',
      officeTitle: 'School Board Member',
      bodyName: 'Hendry County School Board',
      seat: m[1],
      holder,
      termEnd: parseFlTermEnd(m[3]),
    });
    if (row !== null) rows.push(row);
  }

  return dedupeFlRows(rows);
}

// --- 12. Bradford County SOE (`starke_lawtey_hampton_brooker_officials.php`) ---

export function parseBradfordCitiesHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('table').each((_idx, tbl) => {
    let unitName = '';
    const tblText = stripZeroWidth($(tbl).text());
    const headingMatch = /(?:CITY|TOWN)\s+OF\s+(STARKE|LAWTEY|HAMPTON|BROOKER)\b/iu.exec(tblText);
    if (headingMatch?.[0] !== undefined) {
      unitName = normalizeMunicipalityName(headingMatch[0]);
    } else {
      let prev = $(tbl).prev();
      for (let k = 0; k < 6 && prev.length > 0; k += 1) {
        const m = /(?:CITY|TOWN)\s+OF\s+(STARKE|LAWTEY|HAMPTON|BROOKER)\b/iu.exec(
          stripZeroWidth(prev.text()),
        );
        if (m?.[0] !== undefined) {
          unitName = normalizeMunicipalityName(m[0]);
          break;
        }
        prev = prev.prev();
      }
    }
    if (unitName === '') return;
    const unitKind = municipalityKindFromName(unitName);
    const bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`;

    $(tbl)
      .find('tr')
      .each((_rIdx, tr) => {
        const cells = $(tr)
          .find('td')
          .toArray()
          .map((td) => stripZeroWidth($(td).text()));
        if (cells.length < 2) return;
        // 5-column layout: [Name, Address, Phone, Email, Title]; only read Name (0) and Title (last).
        const rawName = cells[0] ?? '';
        const rawTitle = cells.at(-1) ?? '';
        if (rawName === '' || rawTitle === '') return;
        if (STAFF_OR_APPOINTED_RE.test(rawTitle) || /city\s+hall|town\s+hall/iu.test(rawName)) {
          return;
        }
        if (!/(?:mayor|commissioner|council|seat|district|member)/iu.test(rawTitle)) return;

        const holder = parseFlPerson(rawName);
        if (holder === null) return;
        const isMayor = /^mayor$/iu.test(rawTitle);
        const seatMatch = /\b(?:District|Seat|Group)\s*(?:#|No\.?)?\s*\d+\b/iu.exec(rawTitle);
        const role = /vice\s+mayor/iu.test(rawTitle)
          ? 'Vice Mayor'
          : /mayor/iu.test(rawTitle) && !isMayor
            ? 'Mayor'
            : null;

        const row = makeFlRow({
          ctx,
          unitName,
          unitKind,
          officeTitle: isMayor
            ? 'Mayor'
            : /council/iu.test(rawTitle)
              ? 'Council Member'
              : 'City Commissioner',
          bodyName: isMayor ? null : bodyName,
          seat: seatMatch?.[0] ?? null,
          role,
          holder,
        });
        if (row !== null) rows.push(row);
      });
  });

  return dedupeFlRows(rows);
}

// --- 13. Dixie County SOE (`dixievotes.gov/about-us/your-elected-officials/`) ---

export function parseDixieOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let section:
    | 'none'
    | 'school'
    | 'crosscity_officials'
    | 'crosscity_council'
    | 'horseshoe_officials'
    | 'horseshoe_council'
    | 'suwannee'
    | 'soil' = 'none';
  let lastPerson: HolderName | null = null;
  let seenCrossCity = false;

  for (const line of lines) {
    if (/^School\s+Board\s+Members$/iu.test(line)) {
      section = 'school';
      lastPerson = null;
      continue;
    }
    if (/^City\s+Officials$/iu.test(line)) {
      section = seenCrossCity ? 'horseshoe_officials' : 'crosscity_officials';
      seenCrossCity = true;
      lastPerson = null;
      continue;
    }
    if (/^City\s+Council$/iu.test(line)) {
      section = 'crosscity_council';
      lastPerson = null;
      continue;
    }
    if (/^Town\s+Council$/iu.test(line)) {
      section = 'horseshoe_council';
      lastPerson = null;
      continue;
    }
    if (/^Suwannee\s+Water\s*(?:&|and)\s*Sewer\s+Board$/iu.test(line)) {
      section = 'suwannee';
      lastPerson = null;
      continue;
    }
    if (/^Dixie\s+Soil\s*(?:&|and)\s*Water\s+Conservation$/iu.test(line)) {
      section = 'soil';
      lastPerson = null;
      continue;
    }
    if (/^Dixie\s+County\s+(?:Manager|Emergency|Veterans|Building)/iu.test(line)) {
      section = 'none';
      continue;
    }
    if (section === 'none') continue;

    if (section === 'school') {
      if (/^District\s+\d+$/iu.test(line) && lastPerson !== null) {
        const row = makeFlRow({
          ctx,
          unitName: 'Dixie County School District',
          unitKind: 'school_district',
          officeTitle: 'School Board Member',
          bodyName: 'Dixie County School Board',
          seat: line,
          holder: lastPerson,
        });
        if (row !== null) rows.push(row);
        lastPerson = null;
        continue;
      }
      if (!STREET_OR_ADDRESS_RE.test(line)) {
        const h = parseFlPerson(line);
        if (h !== null) lastPerson = h;
      }
    } else if (section === 'crosscity_council') {
      const seatM = /^(Seat\s+\d+)(?:\s*[-–—]\s*(Mayor|Vice\s+Mayor))?$/iu.exec(line);
      if (seatM?.[1] !== undefined && lastPerson !== null) {
        const role = seatM[2] ?? null;
        const row = makeFlRow({
          ctx,
          unitName: 'Town of Cross City',
          unitKind: 'town',
          officeTitle: 'Town Council Member',
          bodyName: 'Town of Cross City Town Council',
          seat: seatM[1],
          role,
          holder: lastPerson,
        });
        if (row !== null) rows.push(row);
        lastPerson = null;
        continue;
      }
      if (!STREET_OR_ADDRESS_RE.test(line)) {
        const h = parseFlPerson(line);
        if (h !== null) lastPerson = h;
      }
    } else if (section === 'horseshoe_officials') {
      const mMayor = /^Mayor\s*[-–—]\s*(.+)$/iu.exec(line);
      if (mMayor?.[1] !== undefined) {
        const h = parseFlPerson(mMayor[1]);
        if (h !== null) {
          const row = makeFlRow({
            ctx,
            unitName: 'Town of Horseshoe Beach',
            unitKind: 'town',
            officeTitle: 'Mayor',
            bodyName: null,
            holder: h,
          });
          if (row !== null) rows.push(row);
        }
      }
    } else if (section === 'horseshoe_council') {
      if (!STREET_OR_ADDRESS_RE.test(line) && !STAFF_OR_APPOINTED_RE.test(line)) {
        const h = parseFlPerson(line);
        if (h !== null) {
          const row = makeFlRow({
            ctx,
            unitName: 'Town of Horseshoe Beach',
            unitKind: 'town',
            officeTitle: 'Town Council Member',
            bodyName: 'Town of Horseshoe Beach Town Council',
            holder: h,
          });
          if (row !== null) rows.push(row);
        }
      }
    } else if (section === 'suwannee') {
      const parts = line.split(/(?=Seat\s+\d+\s*[-–—])/iu);
      for (const part of parts) {
        const m = /^(Seat\s+\d+)\s*[-–—]\s*(.+)$/iu.exec(part.trim());
        if (m?.[1] === undefined || m[2] === undefined) continue;
        if (VACANT_RE.test(m[2])) continue;
        const h = parseFlPerson(m[2]);
        if (h === null) continue;
        const row = makeFlRow({
          ctx,
          unitName: 'Suwannee Water and Sewer District',
          unitKind: 'special_district',
          officeTitle: 'Board Member',
          bodyName: 'Suwannee Water and Sewer Board',
          seat: m[1],
          holder: h,
        });
        if (row !== null) rows.push(row);
      }
    } else if (section === 'soil') {
      const cleaned = line.replace(/^\(\d{3}\)\s*\d{3}-\d{4}(?:\s*ext\.?\s*\d+)?/iu, '').trim();
      const parts = cleaned.split(/(?=Group\s+\d+\s*[-–—])/iu);
      for (const part of parts) {
        const m = /^(Group\s+\d+)\s*[-–—]\s*(.+)$/iu.exec(part.trim());
        if (m?.[1] === undefined || m[2] === undefined) continue;
        if (VACANT_RE.test(m[2])) continue;
        const h = parseFlPerson(m[2]);
        if (h === null) continue;
        const row = makeFlRow({
          ctx,
          unitName: 'Dixie Soil and Water Conservation District',
          unitKind: 'special_district',
          officeTitle: 'Supervisor',
          bodyName: 'Dixie Soil and Water Conservation District Board of Supervisors',
          seat: m[1],
          holder: h,
        });
        if (row !== null) rows.push(row);
      }
    }
  }

  return dedupeFlRows(rows);
}

// --- 14. Highlands County SOE (`city-elected-officials` & `current-elected-officials`) ---

export function parseHighlandsCitiesHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);
  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';
  let inCouncil = false;

  for (const line of lines) {
    if (/^(?:CITY|TOWN)\s+OF\s+(?:AVON\s+PARK|SEBRING|LAKE\s+PLACID)$/iu.test(line)) {
      unitName = normalizeMunicipalityName(line);
      unitKind = municipalityKindFromName(unitName);
      inCouncil = false;
      continue;
    }
    if (/^This\s+website\s+is\s+being\s+provided|^Contact\s+Information/iu.test(line)) {
      unitName = null;
      inCouncil = false;
      continue;
    }
    if (unitName === null) continue;

    if (/^(?:CITY|TOWN)\s+(?:MANAGER|CLERK)/iu.test(line)) {
      inCouncil = false;
      continue;
    }
    const mayorM = /^MAYOR\s+([A-Z][A-Z.'\s-]+)$/u.exec(line);
    if (mayorM?.[1] !== undefined) {
      inCouncil = false;
      const holder = parseFlPerson(mayorM[1]);
      if (holder !== null) {
        const row = makeFlRow({
          ctx,
          unitName,
          unitKind,
          officeTitle: 'Mayor',
          bodyName: null,
          holder,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }
    if (/^COUNCIL\s+MEMBERS$/iu.test(line)) {
      inCouncil = true;
      continue;
    }
    if (!inCouncil) continue;
    if (/^★|Serving\s+Highlands/iu.test(line)) {
      inCouncil = false;
      continue;
    }
    if (
      STREET_OR_ADDRESS_RE.test(line) ||
      /^(?:\(Deputy\s+Mayor\)|\(Pro-tempore\)|\(President\))$/iu.test(line)
    ) {
      continue;
    }

    const holder = parseFlPerson(line);
    if (holder !== null) {
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind,
        officeTitle: 'Council Member',
        bodyName: `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Council'}`,
        holder,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

export function parseHighlandsSchoolHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);
  const rows: DirectoryRow[] = [];
  let inSchool = false;
  let pendingDistrict: string | null = null;

  for (const line of lines) {
    if (/^SCHOOL\s+BOARD\s+MEMBERS/iu.test(line)) {
      inSchool = true;
      pendingDistrict = null;
      continue;
    }
    if (inSchool && /^(?:★|CITY\s+OF|TOWN\s+OF)/iu.test(line)) {
      inSchool = false;
      break;
    }
    if (!inSchool) continue;

    const inline = /^(DISTRICT\s+\d+)\s*:\s*(.+)$/iu.exec(line);
    if (inline?.[1] !== undefined && inline[2] !== undefined) {
      const holder = parseFlPerson(inline[2]);
      if (holder !== null) {
        const row = makeFlRow({
          ctx,
          unitName: 'School Board of Highlands County',
          unitKind: 'school_district',
          officeTitle: 'School Board Member',
          bodyName: 'Highlands County School Board',
          seat: inline[1],
          holder,
        });
        if (row !== null) rows.push(row);
      }
      pendingDistrict = null;
      continue;
    }
    const distOnly = /^(DISTRICT\s+\d+)\s*:?$/iu.exec(line);
    if (distOnly?.[1] !== undefined) {
      pendingDistrict = distOnly[1];
      continue;
    }
    if (pendingDistrict !== null) {
      const holder = parseFlPerson(line);
      if (holder !== null) {
        const row = makeFlRow({
          ctx,
          unitName: 'School Board of Highlands County',
          unitKind: 'school_district',
          officeTitle: 'School Board Member',
          bodyName: 'Highlands County School Board',
          seat: pendingDistrict,
          holder,
        });
        if (row !== null) rows.push(row);
        pendingDistrict = null;
      }
    }
  }

  return dedupeFlRows(rows);
}

// --- 15. Gilchrist County SOE (`city_officials.php` & `local_officials.php`) ---

export function parseGilchristCitiesHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let inListing = false;

  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i] ?? '';
    if (/^[A-Z]$/u.test(line)) {
      inListing = true;
      continue;
    }
    if (!inListing) continue;

    const next = lines[i + 1] ?? '';
    let unitName: string | null = null;
    let officeTitle = 'Council Member';

    const parenUnit =
      /^(Commissioners?|Council(?:men)?)\s*\(((?:City|Town)\s+of\s+[A-Za-z\s]+)\)$/iu.exec(line);
    if (parenUnit?.[1] !== undefined && parenUnit[2] !== undefined) {
      unitName = normalizeMunicipalityName(parenUnit[2]);
      officeTitle = /commission/iu.test(parenUnit[1]) ? 'Commissioner' : 'Council Member';
    } else if (/^(?:City|Town)\s+of\s+(?:Fanning\s+Springs|Trenton|Bell)$/iu.test(line)) {
      unitName = normalizeMunicipalityName(line);
      if (/\(Mayor\)/iu.test(next)) {
        officeTitle = 'Mayor';
      } else {
        // City Manager, Clerk, or bare city-hall card -> skip!
        continue;
      }
    } else {
      continue;
    }

    if (STAFF_OR_APPOINTED_RE.test(next)) continue;
    if (/^(?:City|Town)\s+of\s+/iu.test(next)) continue;
    const holder = parseFlPerson(next);
    if (holder === null) continue;
    const unitKind = municipalityKindFromName(unitName);
    const isMayor = officeTitle === 'Mayor';

    const row = makeFlRow({
      ctx,
      unitName,
      unitKind,
      officeTitle,
      bodyName: isMayor
        ? null
        : `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`,
      holder,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeFlRows(rows);
}

export function parseGilchristLocalHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let inListing = false;

  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i] ?? '';
    if (/^[A-Z]$/u.test(line)) {
      inListing = true;
      continue;
    }
    if (!inListing) continue;

    const next = lines[i + 1] ?? '';
    if (/^SCHOOL\s+BOARD$/iu.test(line)) {
      const m = /^(District\s+\d+)\s*,\s*(.+)$/iu.exec(next);
      if (m?.[1] !== undefined && m[2] !== undefined) {
        const holder = parseFlPerson(m[2]);
        if (holder !== null) {
          const row = makeFlRow({
            ctx,
            unitName: 'Gilchrist County School District',
            unitKind: 'school_district',
            officeTitle: 'School Board Member',
            bodyName: 'Gilchrist County School Board',
            seat: m[1],
            holder,
          });
          if (row !== null) rows.push(row);
        }
      }
    } else if (/^SOIL\s*(?:&|and)\s*WATER\s+Conservation\s+District$/iu.test(line)) {
      const m = /^(District\s+\d+)\s*,\s*(.+)$/iu.exec(next);
      if (m?.[1] !== undefined && m[2] !== undefined) {
        const holder = parseFlPerson(m[2]);
        if (holder !== null) {
          const row = makeFlRow({
            ctx,
            unitName: 'Gilchrist Soil and Water Conservation District',
            unitKind: 'special_district',
            officeTitle: 'Supervisor',
            bodyName: 'Gilchrist Soil and Water Conservation District Board of Supervisors',
            seat: m[1],
            holder,
          });
          if (row !== null) rows.push(row);
        }
      }
    }
  }

  return dedupeFlRows(rows);
}

// --- 16. Shared FL VR-Systems Photo-Card Parser (Hamilton, Gulf, Jefferson, Taylor, Union) ---

export type FlPhotoCardConfig = {
  readonly defaultUnitName?: string;
  readonly defaultUnitKind?: DirectoryUnitKind;
  readonly defaultBodyName?: string;
  readonly allowedSections: 'cities' | 'school' | 'school_and_soil';
};

export function parseFlPhotoCardPageHtml(
  html: string,
  ctx: FlParseContext,
  config: FlPhotoCardConfig,
): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let currentUnit = config.defaultUnitName ?? null;
  let currentKind: DirectoryUnitKind = config.defaultUnitKind ?? 'city';
  let currentBody = config.defaultBodyName ?? null;
  let sectionMode: 'city' | 'school' | 'soil' | 'skip' =
    config.allowedSections === 'cities'
      ? 'city'
      : config.defaultUnitKind === 'school_district'
        ? 'school'
        : 'skip';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    if (config.allowedSections === 'cities') {
      const cityH = /^((?:City|Town)\s+of\s+[A-Za-z.\s]+)$/iu.exec(line);
      if (cityH?.[1] !== undefined && !/city\s+hall|website|meetings/iu.test(cityH[1])) {
        const nextCheck = lines[i + 1] ?? '';
        // Skip address lines like "City of Monticello" inside a card ("City Hall, 100 Main St.")
        if (!/^City\s+Hall\b/iu.test(nextCheck)) {
          currentUnit = normalizeMunicipalityName(cityH[1]);
          currentKind = municipalityKindFromName(currentUnit);
          currentBody = `${currentUnit} ${currentKind === 'town' ? 'Town Council' : 'City Council'}`;
          sectionMode = 'city';
          continue;
        }
      }
    } else {
      if (
        /School\s+Board|School\s+Officials/iu.test(line) &&
        !/^Photo\s+of/iu.test(line) &&
        line.length < 70
      ) {
        currentUnit = config.defaultUnitName ?? `${ctx.county} County School District`;
        currentKind = 'school_district';
        currentBody = `${ctx.county} County School Board`;
        sectionMode = 'school';
        continue;
      }
      if (/Soil\s*(?:&|and)\s*Water\s+Conservation/iu.test(line) && line.length < 80) {
        if (config.allowedSections === 'school_and_soil') {
          currentUnit = `${ctx.county} Soil and Water Conservation District`;
          currentKind = 'special_district';
          currentBody = `${ctx.county} Soil and Water Conservation District Board of Supervisors`;
          sectionMode = 'soil';
        } else {
          sectionMode = 'skip';
        }
        continue;
      }
      if (
        /^(?:Judges?|County\s+Commissioners?|Constitutional\s+Officers|Clerk\s+of|Sheriff|Tax\s+Collector|Property\s+Appraiser|Supervisor\s+of\s+Elections)$/iu.test(
          line,
        )
      ) {
        sectionMode = 'skip';
        continue;
      }
    }

    if (sectionMode === 'skip' || currentUnit === null) continue;

    // Detect card start: "Photo of <Name>" followed by "<Name>", "<Title>", optional "Retention Election: YYYY"
    let nameLine: string | null = null;
    let titleLine: string | null = null;
    let lookAheadStart = i + 1;

    if (/^Photo\s+of\s+/iu.test(line)) {
      const next1 = lines[i + 1] ?? '';
      const next2 = lines[i + 2] ?? '';
      if (next1 !== '' && next2 !== '') {
        nameLine = next1;
        titleLine = next2;
        lookAheadStart = i + 3;
      }
    } else if (
      // Hamilton city page prints Name then Title without "Photo of"
      config.allowedSections === 'cities' &&
      i + 1 < lines.length &&
      /^(?:Mayor|Vice\s+Mayor|Council\s*Member|Commissioner)/iu.test(lines[i + 1] ?? '') &&
      !/^Photo\s+of/iu.test(lines[i - 1] ?? '')
    ) {
      nameLine = line;
      titleLine = lines[i + 1] ?? '';
      lookAheadStart = i + 2;
    }

    if (nameLine === null || titleLine === null) continue;
    if (VACANT_RE.test(nameLine) || STAFF_OR_APPOINTED_RE.test(titleLine)) continue;

    // Look ahead up to 5 lines for Retention Election / Next Election year
    let termEnd: string | null = null;
    for (let k = lookAheadStart; k < Math.min(lines.length, lookAheadStart + 5); k += 1) {
      const ahead = lines[k] ?? '';
      if (/^Photo\s+of\s+|^(?:City|Town)\s+of\s+/iu.test(ahead)) break;
      if (/(?:Retention|Next)\s+Election/iu.test(ahead)) {
        termEnd = parseFlTermEnd(ahead);
        break;
      }
    }

    // Verify title matches the expected section
    if (
      sectionMode === 'school' &&
      !/(?:school\s+board|board\s+member|board\s+chair|district\s*#?\s*\d)/iu.test(titleLine)
    ) {
      continue;
    }
    if (sectionMode === 'city' && !/(?:mayor|council|commissioner)/iu.test(titleLine)) {
      continue;
    }
    if (sectionMode === 'soil' && !/(?:soil|supervisor|group|district|seat)/iu.test(titleLine)) {
      continue;
    }

    const holder = parseFlPerson(nameLine);
    if (holder === null) continue;

    const seatMatch =
      /\b(?:District|Group|Seat|Ward)\s*(?:#|No\.?)?\s*(?:VII|VI|IV|V|III|II|I|\d+)\b/iu.exec(
        titleLine,
      );
    const isPureMayor =
      sectionMode === 'city' &&
      /^Mayor(?:\s*(?:&|and)\s*Commissioner)?$/iu.test(titleLine) &&
      seatMatch === null;
    const role = /vice\s+mayor/iu.test(titleLine)
      ? 'Vice Mayor'
      : /mayor/iu.test(titleLine) && !isPureMayor
        ? 'Mayor'
        : /vice\s+chair/iu.test(titleLine)
          ? 'Vice Chair'
          : /chair/iu.test(titleLine)
            ? 'Chair'
            : null;

    const officeTitle =
      sectionMode === 'school'
        ? 'School Board Member'
        : sectionMode === 'soil'
          ? 'Supervisor'
          : isPureMayor
            ? 'Mayor'
            : /commissioner/iu.test(titleLine)
              ? 'Commissioner'
              : 'Council Member';

    const row = makeFlRow({
      ctx,
      unitName: currentUnit,
      unitKind: currentKind,
      officeTitle,
      bodyName: isPureMayor ? null : currentBody,
      seat: seatMatch?.[0] ?? null,
      role,
      holder,
      termEnd,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeFlRows(rows);
}

// --- 17. Citrus County SOE 3-Column PDF (`Elected-Officials-and-Polling-Locations`) ---

export function parseCitrusPdf(
  pages: readonly (readonly PdfLine[])[],
  ctx: FlParseContext,
): DirectoryRow[] {
  const page1 = pages[0];
  if (page1 === undefined) return [];
  const rows: DirectoryRow[] = [];

  const col1: string[] = [];
  const col2: string[] = [];
  const col3: string[] = [];

  for (const line of page1) {
    const c1 = joinPdfItems(line.filter((it) => it.x < 250));
    const c2 = joinPdfItems(line.filter((it) => it.x >= 250 && it.x < 500));
    const c3 = joinPdfItems(line.filter((it) => it.x >= 500 && it.x < 750));
    if (c1 !== '') col1.push(c1);
    if (c2 !== '') col2.push(c2);
    if (c3 !== '') col3.push(c3);
  }

  const parseColumn = (lines: readonly string[]): void => {
    let unitName: string | null = null;
    let unitKind: DirectoryUnitKind = 'city';
    let officeTitle = 'Member';
    let bodyName: string | null = null;
    let skip = false;

    for (const line of lines) {
      if (/^(?:100|200|300|400)[’']?s$|^Your\s+Voter\s+Information/iu.test(line)) {
        break;
      }
      if (/citrusschools\.org/iu.test(line)) {
        unitName = 'Citrus County School District';
        unitKind = 'school_district';
        officeTitle = 'School Board Member';
        bodyName = 'Citrus County School Board';
        skip = false;
        continue;
      }
      if (/ccccf\.us/iu.test(line)) {
        // Citrus County Community Charitable Foundation (charitable trust, not a local elected body)
        skip = true;
        unitName = null;
        continue;
      }
      if (/citrusmosquito\.org/iu.test(line)) {
        unitName = 'Citrus County Mosquito Control District';
        unitKind = 'special_district';
        officeTitle = 'Commissioner';
        bodyName = 'Citrus County Mosquito Control District Board of Commissioners';
        skip = false;
        continue;
      }
      if (/inverness\.gov/iu.test(line)) {
        unitName = 'City of Inverness';
        unitKind = 'city';
        officeTitle = 'Council Member';
        bodyName = 'City of Inverness City Council';
        skip = false;
        continue;
      }
      if (/crystalriverfl\.org/iu.test(line)) {
        unitName = 'City of Crystal River';
        unitKind = 'city';
        officeTitle = 'Council Member';
        bodyName = 'City of Crystal River City Council';
        skip = false;
        continue;
      }
      if (/homosassawater\.com/iu.test(line)) {
        unitName = 'Homosassa Special Water District';
        unitKind = 'special_district';
        officeTitle = 'Commissioner';
        bodyName = 'Homosassa Special Water District Board of Commissioners';
        skip = false;
        continue;
      }
      if (skip || unitName === null) continue;
      if (/^(?:Precincts:|Parts\s+of:)/iu.test(line)) continue;

      // Pattern A (School Board): `District 1 - Thomas Kennedy Next Election 2030`
      const mDist = /^(District\s+\d+)\s*[-–—]\s*(.+?)\s+Next\s+Election\s+(20[2-3]\d)$/iu.exec(
        line,
      );
      if (mDist?.[1] !== undefined && mDist[2] !== undefined && mDist[3] !== undefined) {
        const holder = parseFlPerson(mDist[2]);
        if (holder !== null) {
          const row = makeFlRow({
            ctx,
            unitName,
            unitKind,
            officeTitle,
            bodyName,
            seat: mDist[1],
            holder,
            termEnd: mDist[3],
          });
          if (row !== null) rows.push(row);
        }
        continue;
      }

      // Pattern B (Cities & Special Districts): `Joe Meek Mayor Next Election 2030` or `Heidi Miller Seat 1 Next Election 2028`
      const mSeat = /^(.+?)\s+(Mayor|Seat\s+\d+)\s+Next\s+Election\s+(20[2-3]\d)$/iu.exec(line);
      if (mSeat?.[1] !== undefined && mSeat[2] !== undefined && mSeat[3] !== undefined) {
        const holder = parseFlPerson(mSeat[1]);
        if (holder !== null) {
          const isMayor = /^mayor$/iu.test(mSeat[2]);
          const row = makeFlRow({
            ctx,
            unitName,
            unitKind,
            officeTitle: isMayor ? 'Mayor' : officeTitle,
            bodyName: isMayor ? null : bodyName,
            seat: isMayor ? null : mSeat[2],
            holder,
            termEnd: mSeat[3],
          });
          if (row !== null) rows.push(row);
        }
      }
    }
  };

  parseColumn(col1);
  parseColumn(col2);
  parseColumn(col3);

  return dedupeFlRows(rows);
}

// --- 18. Brevard County SOE Special Districts (`County-Government-Officials`) ---

export function parseBrevardSpecialDistrictsHtml(
  html: string,
  ctx: FlParseContext,
): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let unitName: string | null = null;
  let officeTitle = 'Commissioner';
  let bodyName: string | null = null;
  let pendingSeat: string | null = null;
  let pendingHolder: HolderName | null = null;
  let pendingParty: DirectoryRow['party'] = null;
  let pendingNextElection: string | null = null;
  let pendingTermEnd: string | null = null;

  const flush = (): void => {
    if (pendingHolder !== null && unitName !== null) {
      // Prefer Current Term Ends date when explicit (e.g. January 2, 2027), else Next Election.
      const effectiveTermEnd = pendingTermEnd ?? pendingNextElection;
      const row = makeFlRow({
        ctx,
        unitName,
        unitKind: 'special_district',
        officeTitle,
        bodyName,
        seat: pendingSeat,
        holder: pendingHolder,
        party: pendingParty,
        termEnd: effectiveTermEnd,
      });
      if (row !== null) rows.push(row);
    }
    pendingHolder = null;
    pendingParty = null;
    pendingNextElection = null;
    pendingTermEnd = null;
  };

  for (const line of lines) {
    if (/^Canaveral\s+Port\s+Authority$/iu.test(line)) {
      flush();
      unitName = 'Canaveral Port Authority';
      officeTitle = 'Port Commissioner';
      bodyName = 'Canaveral Port Authority Board of Commissioners';
      pendingSeat = null;
      continue;
    }
    if (/^Sebastian\s+Inlet\s+District$/iu.test(line)) {
      flush();
      unitName = 'Sebastian Inlet District';
      officeTitle = 'Commissioner';
      bodyName = 'Sebastian Inlet District Board of Commissioners';
      pendingSeat = null;
      continue;
    }
    if (/^Soil\s+and\s+Water\s+Conservation\s+District$/iu.test(line)) {
      flush();
      unitName = 'Brevard Soil and Water Conservation District';
      officeTitle = 'Supervisor';
      bodyName = 'Brevard Soil and Water Conservation District Board of Supervisors';
      pendingSeat = null;
      continue;
    }
    if (unitName === null) continue;

    const seatH = /^(?:Commissioner|Supervisor),\s*((?:District|Seat|Group)\s+\d+)$/iu.exec(line);
    if (seatH?.[1] !== undefined) {
      flush();
      pendingSeat = seatH[1];
      continue;
    }
    if (pendingSeat === null) continue;

    if (/^Party\s+Affiliation:\s*(.+)$/iu.test(line)) {
      pendingParty = normalizeParty(line.replace(/^Party\s+Affiliation:\s*/iu, ''));
      continue;
    }
    if (/^Next\s+Election:\s*(.+)$/iu.test(line)) {
      pendingNextElection = parseFlTermEnd(line);
      continue;
    }
    if (/^Current\s+Term\s+Ends:\s*(.+)$/iu.test(line)) {
      const parsed = parseFlTermEnd(line);
      if (parsed !== null) pendingTermEnd = parsed;
      continue;
    }
    if (
      /^(?:Salary:|Elected:|Address:|Phone:|Fax:|Qualifications|Term\s+of|Term\s+Begins|Port\s+|Web\s+Site|District\s+Office|Chief\s+Executive)/iu.test(
        line,
      )
    ) {
      continue;
    }
    if (pendingHolder === null) {
      if (VACANT_RE.test(line)) {
        pendingSeat = null;
        continue;
      }
      const holder = parseFlPerson(line);
      if (holder !== null) pendingHolder = holder;
    }
  }
  flush();

  return dedupeFlRows(rows);
}

// --- 19. Franklin County SOE (`votefranklinfl.gov/resources/elected_officials.php`) ---

export function parseFranklinCitiesHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  let inCitySection = false;
  let currentCity = 'City of Apalachicola';
  let inCommissioners = false;

  for (const line of lines) {
    if (/^City\s+Elected\s+Officials$/iu.test(line)) {
      inCitySection = true;
      currentCity = 'City of Apalachicola';
      inCommissioners = false;
      continue;
    }
    if (!inCitySection) continue;
    if (/^(?:County\s+Elected|State\s+Elected|Federal\s+Elected|School\s+Board)/iu.test(line)) {
      break;
    }
    if (/^CITY\s+OF\s+CARRABELLE$/iu.test(line)) {
      currentCity = 'City of Carrabelle';
      inCommissioners = false;
      continue;
    }
    if (
      /^(?:Contact\s+Information|For\s+Contact|City\s+Clerk|Meetings:|Click\s+here)/iu.test(line)
    ) {
      inCommissioners = false;
      continue;
    }
    const mayorM = /^Mayor\s*[-–—]?\s+(.+)$/iu.exec(line);
    if (mayorM?.[1] !== undefined) {
      inCommissioners = false;
      const holder = parseFlPerson(mayorM[1]);
      if (holder !== null) {
        const row = makeFlRow({
          ctx,
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: 'Mayor',
          bodyName: null,
          holder,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }
    if (/^City\s+Commissioners?:$/iu.test(line)) {
      inCommissioners = true;
      continue;
    }
    if (!inCommissioners) continue;
    if (/^\(4\s+years\)|All\s+City\s+Officials/iu.test(line)) continue;

    const holder = parseFlPerson(line);
    if (holder !== null) {
      const row = makeFlRow({
        ctx,
        unitName: currentCity,
        unitKind: 'city',
        officeTitle: 'City Commissioner',
        bodyName: `${currentCity} City Commission`,
        holder,
      });
      if (row !== null) rows.push(row);
    }
  }

  return dedupeFlRows(rows);
}

// --- 20. Madison County SOE (Madison, Greenville, Lee) ---

export function parseMadisonCityHtml(
  html: string,
  ctx: FlParseContext,
  unitName: string,
  unitKind: DirectoryUnitKind,
): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  const bodyName = `${unitName} ${unitKind === 'town' ? 'Town Council' : 'City Commission'}`;

  for (let i = 0; i < lines.length - 1; i += 1) {
    const line = lines[i] ?? '';
    if (!/^(?:Mayor|District\s+\d+)$/iu.test(line)) continue;
    const holder = parseFlPerson(lines[i + 1] ?? '');
    if (holder === null) continue;
    const isMayor = /^Mayor$/iu.test(line);
    const row = makeFlRow({
      ctx,
      unitName,
      unitKind,
      officeTitle: isMayor ? 'Mayor' : unitKind === 'town' ? 'Council Member' : 'Commissioner',
      bodyName: isMayor ? null : bodyName,
      seat: isMayor ? null : line,
      holder,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeFlRows(rows);
}

// --- 21. City of Lake Butler (`cityoflakebutler.com/elected-officials/`) ---

export function parseLakeButlerOfficialsHtml(html: string, ctx: FlParseContext): DirectoryRow[] {
  const lines = htmlToBreakLines(html);

  const rows: DirectoryRow[] = [];
  for (const line of lines) {
    const m = /^(Mayor|Vice\s+Mayor|Commissioner)\s+([^,]+),\s*(Seat\s+\d+)$/iu.exec(line);
    if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) continue;
    const holder = parseFlPerson(m[2]);
    if (holder === null) continue;
    const role = /^Mayor$/iu.test(m[1])
      ? 'Mayor'
      : /^Vice\s+Mayor$/iu.test(m[1])
        ? 'Vice Mayor'
        : null;
    const row = makeFlRow({
      ctx,
      unitName: 'City of Lake Butler',
      unitKind: 'city',
      officeTitle: 'City Commissioner',
      bodyName: 'City of Lake Butler City Commission',
      seat: m[3],
      role,
      holder,
    });
    if (row !== null) rows.push(row);
  }

  return dedupeFlRows(rows);
}

// --- 22. Standalone FL County School Board Pages (Leon, Washington, Jackson, Lafayette, St. Lucie, Liberty, Holmes) ---

export function parseFlSchoolBoardHtml(
  html: string,
  ctx: FlParseContext,
  schoolUnitName: string,
): DirectoryRow[] {
  const $ = load(html);
  $('script, style, nav, header, footer, noscript').remove();
  const rows: DirectoryRow[] = [];
  const bodyName = `${ctx.county} County School Board`;

  // Pattern A: Washington & Holmes County (`<div class="header"><h3>Name</h3></div><div class="content">...District N...</div>`)
  if (
    ctx.directory === 'fl-washington-school-board' ||
    ctx.directory === 'fl-holmes-school-board'
  ) {
    $('div.header h3').each((_i, h3) => {
      const rawName = stripZeroWidth($(h3).text());
      const contentEl = $(h3).parent().next('.content').clone();
      contentEl.find('br').replaceWith(' ');
      const contentText = stripZeroWidth(contentEl.text());
      const distMatch = /District\s+(\d+)/iu.exec(contentText);
      if (distMatch?.[1] === undefined) return;
      const combinedRole = `${rawName} ${contentText}`;
      const role = /vice[- ]?chair/iu.test(combinedRole)
        ? 'Vice Chair'
        : /chair/iu.test(combinedRole)
          ? 'Chair'
          : null;
      const holder = parseFlPerson(rawName);
      if (holder === null) return;
      const row = makeFlRow({
        ctx,
        unitName: schoolUnitName,
        unitKind: 'school_district',
        officeTitle: 'School Board Member',
        bodyName,
        seat: `District ${distMatch[1]}`,
        role,
        holder,
      });
      if (row !== null) rows.push(row);
    });
    return dedupeFlRows(rows);
  }

  // Pattern B: St. Lucie (`vc_column_container` / `wpb_column` holding Name + Chair/Vice Chair + District #N)
  if (ctx.directory === 'fl-st-lucie-school-board') {
    $('.wpb_column, .vc_column_container').each((_i, col) => {
      const clone = $(col).clone();
      clone.find('p, h1, h2, h3, h4, h5, h6, div, a, br').after('\n');
      const lines = clone
        .text()
        .split('\n')
        .map((s) => stripZeroWidth(s))
        .filter(Boolean);
      if (lines.length === 0 || lines.length > 20) return;
      const distLine = lines.find((l) => /^District\s*#?\s*\d+$/iu.test(l));
      if (distLine === undefined) return;
      const roleLine = lines.find((l) => /^(?:Board\s+)?(?:Vice\s+)?Chair$/iu.test(l));
      const role =
        roleLine !== undefined ? (/vice/iu.test(roleLine) ? 'Vice Chair' : 'Chair') : null;
      let holder: HolderName | null = null;
      for (const l of lines) {
        if (/@|District\s*#?\s*\d+|^(?:Board\s+)?(?:Vice\s+)?Chair$/iu.test(l)) continue;
        const parsed = parseFlPerson(l);
        if (parsed !== null) {
          holder = parsed;
          break;
        }
      }
      if (holder === null) return;
      const row = makeFlRow({
        ctx,
        unitName: schoolUnitName,
        unitKind: 'school_district',
        officeTitle: 'School Board Member',
        bodyName,
        seat: distLine,
        role,
        holder,
      });
      if (row !== null) rows.push(row);
    });
    return dedupeFlRows(rows);
  }

  // Pattern C: Jackson County (`.ss-editor-content` holding `<strong>Name</strong>` + `<a href="mailto:">District N</a>`)
  if (ctx.directory === 'fl-jackson-school-board') {
    $('.ss-editor-content, ss-rich-text').each((_i, card) => {
      const link = $(card).find('a[href^="mailto:"]').first();
      const dist = stripZeroWidth(link.text());
      if (!/^District\s+\d+$/iu.test(dist)) return;
      const rawName = stripZeroWidth($(card).find('strong, b').first().text());
      const role = /president|chair/iu.test(rawName)
        ? /vice/iu.test(rawName)
          ? 'Vice Chair'
          : 'Chair'
        : null;
      const holder = parseFlPerson(rawName);
      if (holder === null) return;
      const row = makeFlRow({
        ctx,
        unitName: schoolUnitName,
        unitKind: 'school_district',
        officeTitle: 'School Board Member',
        bodyName,
        seat: dist,
        role,
        holder,
      });
      if (row !== null) rows.push(row);
    });
    return dedupeFlRows(rows);
  }

  // Pattern D: Generic line-based school board pages (Leon, Lafayette, Liberty)
  const lines = htmlToBreakLines(html);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (STAFF_OR_APPOINTED_RE.test(line)) continue;

    // Leon: `District 1 - Alva Swafford Smith (Vice-Chair)`
    const leonM = /^(District\s+\d+)\s*[-–—]\s*(.+)$/iu.exec(line);
    if (leonM?.[1] !== undefined && leonM[2] !== undefined) {
      const role = /vice[- ]?chair/iu.test(leonM[2])
        ? 'Vice Chair'
        : /chair/iu.test(leonM[2])
          ? 'Chair'
          : null;
      const holder = parseFlPerson(leonM[2]);
      if (holder !== null) {
        const row = makeFlRow({
          ctx,
          unitName: schoolUnitName,
          unitKind: 'school_district',
          officeTitle: 'School Board Member',
          bodyName,
          seat: leonM[1],
          role,
          holder,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }

    // Holmes HDSB: `<Name>` on line i, `(Chair|Vice-Chair)?District N Email:...` on line i+1
    // Liberty: `<Name>, Chair` on line i, `District I..V` on line i+1
    // Lafayette: `<Name>` on line i, `First District`..`Fifth District` on line i+1
    if (i + 1 < lines.length) {
      const next = lines[i + 1] ?? '';
      const distM =
        /^(?:(Chair|Vice[- ]?Chair)\s*)?((?:District\s+(?:V|IV|III|II|I|\d+)|(?:First|Second|Third|Fourth|Fifth)\s+District))\b/iu.exec(
          next,
        );
      if (distM?.[2] !== undefined) {
        const role =
          distM[1] !== undefined || /chair/iu.test(line)
            ? /vice/iu.test(`${distM[1] ?? ''} ${line}`)
              ? 'Vice Chair'
              : 'Chair'
            : null;
        const holder = parseFlPerson(line);
        if (holder !== null) {
          const row = makeFlRow({
            ctx,
            unitName: schoolUnitName,
            unitKind: 'school_district',
            officeTitle: 'School Board Member',
            bodyName,
            seat: distM[2],
            role,
            holder,
          });
          if (row !== null) rows.push(row);
        }
      }
    }
  }

  return dedupeFlRows(rows);
}

// --- Network Fetch Helpers & Main Dispatcher ---

function discoverLink(html: string, baseUrl: string, pattern: RegExp): string | null {
  const $ = load(html);
  const matches: string[] = [];
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    try {
      const resolved = new URL(href, baseUrl).toString();
      if (pattern.test(resolved) || pattern.test(decodeURIComponent(resolved))) {
        const safe = officialUrl(resolved);
        if (safe !== null) matches.push(safe);
      }
    } catch {
      // Ignore malformed hrefs.
    }
  });
  return matches.at(-1) ?? null;
}

async function fetchPageBytes(
  ctx: RunContext,
  url: string,
  maxBytes = 20_000_000,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const res = await streamTransient(ctx, url, 'FL', maxBytes);
  if (res.kind !== 'ok') {
    return { ok: false, read: readFailure(url, res) };
  }
  return { ok: true, bytes: res.bytes, finalUrl: res.finalUrl };
}

function finalizeFl(
  directory: string,
  sourceUrl: string,
  allRows: readonly DirectoryRow[],
  documents: number,
  editionDate: string | null = null,
  lastElectionDate: string | null = null,
): DirectoryRead {
  const deduped = dedupeFlRows(allRows);
  const filtered =
    editionDate !== null &&
    lastElectionDate !== null &&
    !isDirectoryEditionCurrent(editionDate, lastElectionDate)
      ? filterRowsForStaleDirectoryEdition(deduped, editionDate, lastElectionDate)
      : deduped;
  return finalizeDirectoryRead(directory, sourceUrl, filtered, documents);
}

/** Dispatches a `shape: 'fl_soe_directory'` entry from `data/county-local-directories.yaml`. */
export async function readFlSoeDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const dir = entry.directory;
  const county = entry.county;
  const baseUrl = entry.edition_link.direct_url;

  const readOn = ctx.now.toISOString().slice(0, 10);

  const mkCtx = (sourceUrl: string): FlParseContext => ({
    directory: dir,
    county,
    sourceUrl,
    readOn,
    editionDate: entry.edition_date,
    lastElectionDate: entry.last_election_date,
  });

  // 1. Palm Beach League of Cities
  if (dir === 'fl-palm-beach-league-cities') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parsePalmBeachLeagueHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 2. Broward League of Cities (landing -> monthly PDF)
  if (dir === 'fl-broward-league-cities') {
    const landing = await fetchPageBytes(ctx, entry.landing_url);
    let pdfUrl = baseUrl;
    let docs = 0;
    if (landing.ok) {
      docs += 1;
      const found = discoverLink(
        Buffer.from(landing.bytes).toString('utf8'),
        landing.finalUrl,
        /BLOC-Membership-Directory.*\.pdf$/iu,
      );
      if (found !== null) pdfUrl = found;
    }
    const pdf = await fetchPageBytes(ctx, pdfUrl, 30_000_000);
    if (!pdf.ok) return { ...pdf.read, directory: dir };
    if (!isPdfBytes(pdf.bytes)) return { kind: 'format', directory: dir, url: pdf.finalUrl };
    const pages = await pdfPageLines(pdf.bytes);
    const rows = parseBrowardLeaguePdf(pages, mkCtx(pdf.finalUrl));
    return finalizeFl(dir, pdf.finalUrl, rows, docs + 1);
  }

  // 3. Orange County SOE
  if (dir === 'fl-orange-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseOrangeOfficialsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 4. Volusia County SOE (municipal.stml + county.stml)
  if (dir === 'fl-volusia-local-directory') {
    const mun = await fetchPageBytes(ctx, baseUrl);
    const cty = await fetchPageBytes(
      ctx,
      'https://www.volusiaelections.gov/public-officials/county.stml',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (mun.ok) {
      docs += 1;
      rows.push(
        ...parseVolusiaMunicipalHtml(Buffer.from(mun.bytes).toString('utf8'), mkCtx(mun.finalUrl)),
      );
    }
    if (cty.ok) {
      docs += 1;
      rows.push(
        ...parseVolusiaCountyHtml(Buffer.from(cty.bytes).toString('utf8'), mkCtx(cty.finalUrl)),
      );
    }
    if (docs === 0 && !mun.ok) return { ...mun.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 5. Manatee County SOE
  if (dir === 'fl-manatee-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseManateeOfficialsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 6. Seminole County SOE
  if (dir === 'fl-seminole-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseSeminoleOfficialsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 7. Gadsden County SOE (CITY-OFFICIALS-1.pdf + federal-state-local-officials/)
  if (dir === 'fl-gadsden-local-directory') {
    const pdf = await fetchPageBytes(ctx, baseUrl);
    const htmlPage = await fetchPageBytes(
      ctx,
      'https://votegadsdenfl.gov/voter-info/federal-state-local-officials/',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (pdf.ok && isPdfBytes(pdf.bytes)) {
      docs += 1;
      const pages = await pdfPageLines(pdf.bytes);
      rows.push(...parseGadsdenCityPdf(pages, mkCtx(pdf.finalUrl)));
    }
    if (htmlPage.ok) {
      docs += 1;
      rows.push(
        ...parseGadsdenAllHtml(
          Buffer.from(htmlPage.bytes).toString('utf8'),
          mkCtx(htmlPage.finalUrl),
        ),
      );
    }
    if (docs === 0 && !pdf.ok) return { ...pdf.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 8. Escambia County SOE
  if (dir === 'fl-escambia-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseEscambiaOfficialsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 9. Putnam County SOE (municipal.php + county.php)
  if (dir === 'fl-putnam-local-directory') {
    const mun = await fetchPageBytes(ctx, baseUrl);
    const cty = await fetchPageBytes(
      ctx,
      'https://www.voteputnamflorida.gov/elected_officials/county.php',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (mun.ok) {
      docs += 1;
      rows.push(...parsePutnamHtml(Buffer.from(mun.bytes).toString('utf8'), mkCtx(mun.finalUrl)));
    }
    if (cty.ok) {
      docs += 1;
      rows.push(...parsePutnamHtml(Buffer.from(cty.bytes).toString('utf8'), mkCtx(cty.finalUrl)));
    }
    if (docs === 0 && !mun.ok) return { ...mun.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 10. Indian River County SOE PDF
  if (dir === 'fl-indian-river-local-directory') {
    const pdf = await fetchPageBytes(ctx, baseUrl);
    if (!pdf.ok) return { ...pdf.read, directory: dir };
    if (!isPdfBytes(pdf.bytes)) return { kind: 'format', directory: dir, url: pdf.finalUrl };
    const pages = await pdfPageLines(pdf.bytes);
    const rows = parseIndianRiverPdf(pages, mkCtx(pdf.finalUrl));
    return finalizeFl(dir, pdf.finalUrl, rows, 1, entry.edition_date, entry.last_election_date);
  }

  // 11. Hendry County SOE (landing -> 3 DOCX files: Special Districts, City Officials, County Officials)
  if (dir === 'fl-hendry-local-directory') {
    const landing = await fetchPageBytes(ctx, entry.landing_url);
    let spdUrl = baseUrl;
    let cityUrl =
      'https://www.hendryelections.gov/Documents/Voter%20Information/Elected%20Officials/2026%20City%20Officials.docx?t=202611130932120';
    let ctyUrl =
      'https://www.hendryelections.gov/Documents/Voter%20Information/Elected%20Officials/2026%20COUNTY%20OFFICIALS.docx?t=202611061317120';
    let docs = 0;

    if (landing.ok) {
      docs += 1;
      const lHtml = Buffer.from(landing.bytes).toString('utf8');
      spdUrl = discoverLink(lHtml, landing.finalUrl, /Special\s+Districts\.docx/iu) ?? spdUrl;
      cityUrl = discoverLink(lHtml, landing.finalUrl, /City\s+Officials\.docx/iu) ?? cityUrl;
      ctyUrl = discoverLink(lHtml, landing.finalUrl, /COUNTY\s+OFFICIALS\.docx/iu) ?? ctyUrl;
    }

    const rows: DirectoryRow[] = [];
    const spd = await fetchPageBytes(ctx, spdUrl);
    if (spd.ok) {
      docs += 1;
      rows.push(
        ...parseHendrySpecialDistrictsDocx(extractDocxParagraphs(spd.bytes), mkCtx(spd.finalUrl)),
      );
    }
    const city = await fetchPageBytes(ctx, cityUrl);
    if (city.ok) {
      docs += 1;
      rows.push(...parseHendryCityDocx(extractDocxParagraphs(city.bytes), mkCtx(city.finalUrl)));
    }
    const cty = await fetchPageBytes(ctx, ctyUrl);
    if (cty.ok) {
      docs += 1;
      rows.push(...parseHendryCountyDocx(extractDocxParagraphs(cty.bytes), mkCtx(cty.finalUrl)));
    }
    if (docs === 0 && !landing.ok) return { ...landing.read, directory: dir };
    return finalizeFl(dir, entry.landing_url, rows, docs);
  }

  // 12. Bradford County SOE
  if (dir === 'fl-bradford-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseBradfordCitiesHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 13. Dixie County SOE
  if (dir === 'fl-dixie-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseDixieOfficialsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 14. Highlands County SOE (city-elected-officials + current-elected-officials)
  if (dir === 'fl-highlands-local-directory') {
    const cities = await fetchPageBytes(ctx, baseUrl);
    const cur = await fetchPageBytes(
      ctx,
      'https://www.votehighlands.gov/current-elected-officials',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (cities.ok) {
      docs += 1;
      rows.push(
        ...parseHighlandsCitiesHtml(
          Buffer.from(cities.bytes).toString('utf8'),
          mkCtx(cities.finalUrl),
        ),
      );
    }
    if (cur.ok) {
      docs += 1;
      rows.push(
        ...parseHighlandsSchoolHtml(Buffer.from(cur.bytes).toString('utf8'), mkCtx(cur.finalUrl)),
      );
    }
    if (docs === 0 && !cities.ok) return { ...cities.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 15. Gilchrist County SOE (city_officials.php + local_officials.php)
  if (dir === 'fl-gilchrist-local-directory') {
    const cities = await fetchPageBytes(ctx, baseUrl);
    const local = await fetchPageBytes(
      ctx,
      'https://www.votegilchrist.com/election_information/elected_officials/local_officials.php',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (cities.ok) {
      docs += 1;
      rows.push(
        ...parseGilchristCitiesHtml(
          Buffer.from(cities.bytes).toString('utf8'),
          mkCtx(cities.finalUrl),
        ),
      );
    }
    if (local.ok) {
      docs += 1;
      rows.push(
        ...parseGilchristLocalHtml(
          Buffer.from(local.bytes).toString('utf8'),
          mkCtx(local.finalUrl),
        ),
      );
    }
    if (docs === 0 && !cities.ok) return { ...cities.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 16. Hamilton County SOE (city-officials/ + county-officials/)
  if (dir === 'fl-hamilton-local-directory') {
    const cities = await fetchPageBytes(ctx, baseUrl);
    const countyPage = await fetchPageBytes(
      ctx,
      'https://www.hamiltonvotesfl.gov/resources/county-officials/',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (cities.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(
          Buffer.from(cities.bytes).toString('utf8'),
          mkCtx(cities.finalUrl),
          {
            allowedSections: 'cities',
          },
        ),
      );
    }
    if (countyPage.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(
          Buffer.from(countyPage.bytes).toString('utf8'),
          mkCtx(countyPage.finalUrl),
          {
            defaultUnitName: 'Hamilton County School District',
            allowedSections: 'school_and_soil',
          },
        ),
      );
    }
    if (docs === 0 && !cities.ok) return { ...cities.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 17. Citrus County SOE PDF
  if (dir === 'fl-citrus-local-directory') {
    const pdf = await fetchPageBytes(ctx, baseUrl);
    if (!pdf.ok) return { ...pdf.read, directory: dir };
    if (!isPdfBytes(pdf.bytes)) return { kind: 'format', directory: dir, url: pdf.finalUrl };
    const pages = await pdfPageLines(pdf.bytes);
    const rows = parseCitrusPdf(pages, mkCtx(pdf.finalUrl));
    return finalizeFl(dir, pdf.finalUrl, rows, 1);
  }

  // 18. Brevard County SOE Special Districts
  if (dir === 'fl-brevard-special-districts') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseBrevardSpecialDistrictsHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 19. Franklin County SOE
  if (dir === 'fl-franklin-local-directory') {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseFranklinCitiesHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  // 20. Gulf County SOE (municipal-officials/ + school-officials/)
  if (dir === 'fl-gulf-local-directory') {
    const mun = await fetchPageBytes(ctx, baseUrl);
    const sch = await fetchPageBytes(ctx, 'https://votegulf.gov/resources/school-officials/');
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (mun.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(Buffer.from(mun.bytes).toString('utf8'), mkCtx(mun.finalUrl), {
          allowedSections: 'cities',
        }),
      );
    }
    if (sch.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(Buffer.from(sch.bytes).toString('utf8'), mkCtx(sch.finalUrl), {
          defaultUnitName: 'Gulf County School District',
          defaultUnitKind: 'school_district',
          defaultBodyName: 'Gulf County School Board',
          allowedSections: 'school',
        }),
      );
    }
    if (docs === 0 && !mun.ok) return { ...mun.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 21. Madison County SOE (Madison + Greenville + Lee)
  if (dir === 'fl-madison-local-directory') {
    const targets: readonly (readonly [string, string, DirectoryUnitKind])[] = [
      [baseUrl, 'City of Madison', 'city'],
      ['https://www.votemadison.com/greenville-city-government/', 'Town of Greenville', 'town'],
      ['https://www.votemadison.com/lee-city-government/', 'Town of Lee', 'town'],
    ];
    const rows: DirectoryRow[] = [];
    let docs = 0;
    let firstErr: DirectoryRead | null = null;
    for (const [url, uName, uKind] of targets) {
      const page = await fetchPageBytes(ctx, url);
      if (page.ok) {
        docs += 1;
        rows.push(
          ...parseMadisonCityHtml(
            Buffer.from(page.bytes).toString('utf8'),
            mkCtx(page.finalUrl),
            uName,
            uKind,
          ),
        );
      } else if (firstErr === null) {
        firstErr = { ...page.read, directory: dir };
      }
    }
    if (docs === 0 && firstErr !== null) return firstErr;
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 22. Jefferson County SOE (Monticello + School Board)
  if (dir === 'fl-jefferson-local-directory') {
    const city = await fetchPageBytes(ctx, baseUrl);
    const sch = await fetchPageBytes(
      ctx,
      'https://jeffersonvotesfl.gov/jefferson-county-school-officials/',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (city.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(
          Buffer.from(city.bytes).toString('utf8'),
          mkCtx(city.finalUrl),
          {
            defaultUnitName: 'City of Monticello',
            defaultUnitKind: 'city',
            defaultBodyName: 'City of Monticello City Council',
            allowedSections: 'cities',
          },
        ),
      );
    }
    if (sch.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(Buffer.from(sch.bytes).toString('utf8'), mkCtx(sch.finalUrl), {
          defaultUnitName: 'Jefferson County School District',
          defaultUnitKind: 'school_district',
          defaultBodyName: 'Jefferson County School Board',
          allowedSections: 'school',
        }),
      );
    }
    if (docs === 0 && !city.ok) return { ...city.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 23. Taylor County SOE (Perry + School Board)
  if (dir === 'fl-taylor-local-directory') {
    const city = await fetchPageBytes(ctx, baseUrl);
    const sch = await fetchPageBytes(
      ctx,
      'https://www.taylorelectionsfl.gov/contact-taylor-county-school-officials/',
    );
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (city.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(
          Buffer.from(city.bytes).toString('utf8'),
          mkCtx(city.finalUrl),
          {
            defaultUnitName: 'City of Perry',
            defaultUnitKind: 'city',
            defaultBodyName: 'City of Perry City Council',
            allowedSections: 'cities',
          },
        ),
      );
    }
    if (sch.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(Buffer.from(sch.bytes).toString('utf8'), mkCtx(sch.finalUrl), {
          defaultUnitName: 'Taylor County School District',
          defaultUnitKind: 'school_district',
          defaultBodyName: 'Taylor County School Board',
          allowedSections: 'school',
        }),
      );
    }
    if (docs === 0 && !city.ok) return { ...city.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 24. Union County SOE School Board + City of Lake Butler
  if (dir === 'fl-union-local-directory') {
    const sch = await fetchPageBytes(ctx, baseUrl);
    const city = await fetchPageBytes(ctx, 'https://cityoflakebutler.com/elected-officials/');
    const rows: DirectoryRow[] = [];
    let docs = 0;
    if (sch.ok) {
      docs += 1;
      rows.push(
        ...parseFlPhotoCardPageHtml(Buffer.from(sch.bytes).toString('utf8'), mkCtx(sch.finalUrl), {
          defaultUnitName: 'Union County School District',
          defaultUnitKind: 'school_district',
          defaultBodyName: 'Union County School Board',
          allowedSections: 'school',
        }),
      );
    }
    if (city.ok) {
      docs += 1;
      rows.push(
        ...parseLakeButlerOfficialsHtml(
          Buffer.from(city.bytes).toString('utf8'),
          mkCtx(city.finalUrl),
        ),
      );
    }
    if (docs === 0 && !sch.ok) return { ...sch.read, directory: dir };
    return finalizeFl(dir, baseUrl, rows, docs);
  }

  // 25–31. Standalone County School Boards
  const schoolUnitNames: Readonly<Record<string, string>> = {
    'fl-leon-school-board': 'Leon County Schools',
    'fl-washington-school-board': 'Washington County School District',
    'fl-jackson-school-board': 'Jackson County School District',
    'fl-lafayette-school-board': 'Lafayette County School District',
    'fl-st-lucie-school-board': 'St. Lucie Public Schools',
    'fl-liberty-school-board': 'Liberty County School District',
    'fl-holmes-school-board': 'Holmes District School Board',
  };
  const schoolUnit = schoolUnitNames[dir];
  if (schoolUnit !== undefined) {
    const page = await fetchPageBytes(ctx, baseUrl);
    if (!page.ok) return { ...page.read, directory: dir };
    const rows = parseFlSchoolBoardHtml(
      Buffer.from(page.bytes).toString('utf8'),
      mkCtx(page.finalUrl),
      schoolUnit,
    );
    return finalizeFl(dir, page.finalUrl, rows, 1);
  }

  return { kind: 'not_found', directory: dir, url: baseUrl };
}
