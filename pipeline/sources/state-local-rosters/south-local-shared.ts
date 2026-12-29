// Shared zero-PII normalization, term-end freshness, PDF line-joining, and DOCX table helpers
// for South county, regional, and municipal local elected-officials directory readers
// (`shape: 'south_local_directory'`).
import { inflateRawSync } from 'node:zlib';
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { cleanHolder, normalizeCase } from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

export type SouthStateCode = 'AL' | 'AR' | 'GA' | 'KY' | 'LA' | 'MS' | 'SC' | 'TN';

export type SouthParseContext = {
  readonly directory: string;
  readonly state: SouthStateCode;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
};

const VACANT_RE =
  /^(?:vacant|vacan\b|vacanct\b|vacancy|open(?:\s+seat|\s+position)?|none(?:\s+on\s+record\.?)?|n\/a|tbd|tba|unfilled|pending|to\s+be\s+appointed|no\s+incumbent|seat\s+vacant|special\s+election)\b/iu;

export const SOUTH_REJECT_STAFF_RE =
  /\b(?:city\s+manager|town\s+manager|village\s+manager|county\s+administrator|county\s+manager|assistant\s+(?:city|town|county|district|general)\s+manager|general\s+manager|business\s+manager|district\s+manager|office\s+manager|city\s+clerk(?!\s*[/-]\s*treasurer)|town\s+clerk(?!\s*[/-]\s*treasurer)|village\s+clerk|clerk\s+to\s+council|clerk\s+of\s+council|municipality\s+clerk|municipal\s+clerk|city\s+attorney|town\s+attorney|village\s+attorney|county\s+attorney(?!\s*$)|solicitor|police\s+chief|chief\s+of\s+police|fire\s+chief|zoning\s+administrator|building\s+(?:official|inspector)|code\s+enforcement|planning\s+(?:commission|director|liaison)|town\s+planner|city\s+planner|county\s+engineer|city\s+engineer|engineer|superintendent|director\s+of\s+schools|executive\s+director|administrative\s+assistant|staff\s+liaison|council\s+liaison|commissioner\s+liaison|board\s+liaison|mayor['’]?s\s+designee|private\s+sector|appointee|appointed|interim|acting\b|ex[- ]officio|finance\s+(?:director|officer)|public\s+works|human\s+resources|public\s+information|administrator\s+of\s+elections|election\s+administrator|clerk\s+(?:and|&)\s+master|emergency\s+management|911\s+director|solid\s+waste|veterans?\s+service|tourism|chamber\s+of\s+commerce|senior\s+center|legal\s+aid|county\s+historian|county\s+archivist|deputy\s+trustee|road\s+supervisor|fiscal\s+court\s+clerk|board\s+of\s+appeals|historic\s+(?:preservation|district))\b/iu;

const STREET_OR_CONTACT_RE =
  /(?:\b\d{1,5}\s+[NSEW]\.?\s|\b\d{2,5}\s+[A-Za-z]|\bp\.?\s*o\.?\s*box\b|\bpost\s+office\s+box\b|\bpo\s+b\s+\d|\b(?:ave|avenue|blvd|boulevard|rd|road|street|drive|ln|lane|ct|court|cir|circle|hwy|highway|pkwy|parkway|terrace|trl|trail|way|suite|ste)\b\.?(?:\s|,|$)|\b(?:AL|AR|GA|KY|LA|MS|TN)\s+\d{5}|\(\d{3}\)\s*\d{3}|\d{3}[-.]\d{3}[-.]\d{4})/iu;

export const SOUTH_MONTH_INDEX: Readonly<Record<string, number>> = {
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

/** Removes zero-width characters and normalizes whitespace. */
export function stripZeroWidth(raw: string): string {
  return words(
    raw.replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '').replace(/(?:\u00a0|\u2002|\u2003)/gu, ' '),
  );
}

/** Returns ISO `YYYY-MM-DD` for the last day of the given 1-indexed month. */
export function lastDayOfMonth(year: number, month: number): string {
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Joins PDF items on one horizontal line, omitting spaces across kerning-split fragments. */
export function joinPdfItems(items: readonly PdfItem[]): string {
  if (items.length === 0) return '';
  let out = items[0]?.str ?? '';
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (!prev || !curr) continue;
    const gap = curr.x - (prev.x + prev.width);
    const joinTight =
      gap <= 2 &&
      !/[:;,.]$/u.test(prev.str) &&
      !/^[-–—(]$/u.test(curr.str) &&
      !/^[-–—)]$/u.test(prev.str);
    out += joinTight ? curr.str : ` ${curr.str}`;
  }
  return stripZeroWidth(out);
}

/**
 * True when an explicit term-end ISO date is still current and not in a post-election lame-duck
 * window (November–December of the term-end year, or January 1 of the next year after November).
 */
export function isSouthTermCurrent(termEndIso: string, readOn: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(termEndIso)) return false;
  if (termEndIso < readOn) return false;
  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  const endYear = Number(termEndIso.slice(0, 4));
  const endMonth = Number(termEndIso.slice(5, 7));
  const endDay = Number(termEndIso.slice(8, 10));
  if (endYear === readYear && readMonth >= 11 && endMonth <= 12) return false;
  if (endYear === readYear + 1 && readMonth >= 11 && endMonth === 1 && endDay <= 15) return false;
  return true;
}

/**
 * True when an explicit election / expiration year is strictly ahead of any already-held November
 * election (`year > readYear` when `readMonth >= 11`, or `year >= readYear` earlier in the year).
 */
export function isSouthYearCurrent(year: number, readOn: string): boolean {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return false;
  const readYear = Number(readOn.slice(0, 4));
  const readMonth = Number(readOn.slice(5, 7));
  if (readMonth >= 11) return year > readYear;
  return year >= readYear;
}

/** Parses and validates a person name, rejecting contact tokens, staff roles, and vacancies. */
export function parseSouthPerson(raw: string): HolderName | null {
  let text = stripZeroWidth(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/\[email\s*protected\]/giu, ' ')
    .replace(/\b([A-Z])\.([A-Z][a-z]{2,})\b/gu, '$1. $2')
    .replace(/\b([A-Z]{2,})0([A-Z]{2,})\b/gu, '$1O$2');

  if (/\b(?:appointed|interim|acting|vacant|vacan|vacanct|special\s+election)\b/iu.test(text)) {
    return null;
  }

  text = text
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s*[-–—]\s*(?:Rep\.?|Dem\.?|Ind\.?|R|D|I|NP)\s*$/iu, '')
    .replace(
      /,\s*(?:M\.?P\.?A\.?|Esq\.?|Ph\.?D\.?|Ed\.?\s*D\.?|M\.?D\.?|CPA|CMC|PE|AICP|DVM|RN)$/iu,
      '',
    )
    .replace(
      /,\s*(?:Council\s+)?(?:Vice[- ]?)?(?:Chair(?:man|woman|person)?|President|Pro[- ]?Tem(?:pore)?|Secretary|Treasurer|Mayor(?:\s+Pro\s+Tem(?:pore)?)?|Commissioner|Member|Representative|Trustee)$/iu,
      '',
    )
    .replace(
      /^(?:The\s+Honorable|Hon\.?|Honorable|Judge|Dr\.?|Rev\.?|Pastor|Mr\.?|Mrs\.?|Ms\.?|Mayor|Council(?:man|woman|member)?|Alderman|Alderwoman|Commissioner)\s+/iu,
      '',
    )
    .replace(/\.{2,}$/u, '')
    .replace(/\s*,\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (/\.[A-Za-z]*$/u.test(text) && !/\b(?:Jr|Sr|[A-Z])\.$/u.test(text)) {
    text = text.replace(/\.$/u, '').trim();
  }
  if (text === '' || text.length < 4 || text.length > 75) return null;
  if (VACANT_RE.test(text) || SOUTH_REJECT_STAFF_RE.test(text)) return null;
  if (STREET_OR_CONTACT_RE.test(text) || looksPersonal(text)) return null;
  if (/\d|@|https?:\/\/|www\.|\/|\|/iu.test(text)) return null;

  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const clean = cleanHolder(text) ?? holderName(text);
  if (clean === null || clean.first === '' || clean.last === '') return null;
  if (VACANT_RE.test(clean.full) || SOUTH_REJECT_STAFF_RE.test(clean.full)) return null;
  return clean;
}

export type SouthRowInput = Omit<Parameters<typeof directoryRow>[0], 'directory' | 'quote'> & {
  readonly directory?: string;
  readonly quote?: string;
};

/**
 * True when a fetched HTML document's main body (excluding scripts, styles, footers, and copyright
 * boilerplate) explicitly carries a 4-digit year `>= minYear` (e.g. `2027`).
 */
export function htmlCarriesPostTurnoverYear(html: string, minYear: number): boolean {
  const $ = load(html);
  $('script, style, noscript, footer').remove();
  const bodyText = stripZeroWidth($('body').length > 0 ? $('body').text() : $.text()).replace(
    /(?:©|&copy;|copyright)\s*(?:19\d{2}\s*[-–—]\s*)?20\d{2}/giu,
    ' ',
  );
  for (const match of bodyText.matchAll(/\b(20\d{2})\b/gu)) {
    const year = Number(match[1]);
    if (year >= minYear && year <= minYear + 10) return true;
  }
  return false;
}

/** Appends a sanitized, deduplicated DirectoryRow with directory & quote if it carries zero contact fields. */
export function pushCleanRow(
  out: DirectoryRow[],
  seen: Set<string>,
  ctx: Pick<SouthParseContext, 'directory'>,
  input: SouthRowInput,
): void {
  const quote =
    input.quote ??
    [
      input.unit.name,
      input.officeTitle ?? input.bodyName ?? '',
      input.seat ?? '',
      input.holder?.full ?? '',
    ]
      .filter((part) => part !== '')
      .join(' — ');
  const row = directoryRow({
    ...input,
    directory: input.directory ?? ctx.directory,
    quote,
  });
  if (rowCarriesContact(row)) return;
  const dedupKey = [
    row.unit.state,
    row.unit.kind ?? '',
    row.unit.name.toLowerCase(),
    (row.unit.county ?? '').toLowerCase(),
    (row.officeTitle ?? '').toLowerCase(),
    (row.seat ?? '').toLowerCase(),
    row.holder ? nameKey(row.holder.first, row.holder.last) : '',
  ].join('|');
  if (seen.has(dedupKey)) return;
  seen.add(dedupKey);
  out.push(row);
}

/** Extracts clean text rows from every `<w:tbl>` table inside a `.docx` ZIP archive. */
export function extractDocxTables(bytes: Uint8Array): readonly (readonly (readonly string[])[])[] {
  const buf = Buffer.from(bytes);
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
    const entryName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (entryName !== 'word/document.xml') continue;
    if (localHeaderOffset + 30 > buf.length) break;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      xmlString = compData.toString('utf8');
    } else if (method === 8) {
      xmlString = inflateRawSync(compData).toString('utf8');
    }
    break;
  }

  if (xmlString === null) return [];
  const $ = load(xmlString, { xmlMode: true });
  const tables: string[][][] = [];
  $('w\\:tbl').each((_ti, tbl) => {
    const rows: string[][] = [];
    $(tbl)
      .children('w\\:tr')
      .each((_ri, tr) => {
        const cells: string[] = [];
        $(tr)
          .children('w\\:tc')
          .each((_ci, tc) => {
            const paraTexts: string[] = [];
            $(tc)
              .find('w\\:p')
              .each((_pi, p) => {
                const t = stripZeroWidth($(p).text());
                if (t !== '') paraTexts.push(t);
              });
            cells.push(paraTexts.join(' | '));
          });
        if (cells.some((c) => c !== '')) rows.push(cells);
      });
    if (rows.length > 0) tables.push(rows);
  });
  return tables;
}

/** Resolves a link matching `hrefPattern` from an HTML landing page (e.g. WARC PDF link). */
export function resolveEditionPdfLink(
  html: string,
  landingUrl: string,
  hrefPattern: string | null,
): string | null {
  const $ = load(html);
  const re = hrefPattern ? new RegExp(hrefPattern, 'iu') : /\.pdf(?:$|\?)/iu;
  let match: string | null = null;
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || !re.test(href)) return;
    try {
      const resolved = new URL(href, landingUrl).toString();
      if (match === null) match = resolved;
    } catch {
      // Ignore malformed hrefs.
    }
  });
  return match;
}
