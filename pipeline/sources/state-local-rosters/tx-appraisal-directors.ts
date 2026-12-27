// Texas county appraisal district elected directors from official county CAD board pages
// (Tex. Tax Code § 6.0301 — counties with 2020 decennial census population >= 75,000 elect
// three directors to their nine-member board of directors; five are appointed by taxing units
// and the county tax assessor-collector serves ex officio).
//
// Strict invariants:
// 1. ONLY extracts directors explicitly marked as elected (Place 1–3, Position 1–3, Elected
//    Member, Member At Large, Publicly Elected, or an explicit At-Large Elected Directors table).
//    Appointed directors, ex-officio Tax Assessor-Collectors, Chief Appraisers, ARB members,
//    vacancies, unmarked board lists, and `Board Member-Elect` entries are NEVER seated.
// 2. Preserves printed term-end dates where explicitly shown and never invents staggered end
//    dates for newly elected boards (Tex. Tax Code § 6.0301(e)).
// 3. Sets `termStart: '2027-01-01'` on election-result / cancelled-election entries whose terms
//    take office on January 1, 2027 so no winner is ever seated before January 1, 2027.
// 4. Streams HTML without caching and strips all email, phone, and address strings via cleanRows.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['tx-appraisal-directors'] as const;

export type TxCadPageKind =
  | 'angelina_list'
  | 'brazos_table'
  | 'elected_section_table'
  | 'dallas_election'
  | 'ector_list'
  | 'galveston_cards'
  | 'elected_member_table'
  | 'johnson_cells'
  | 'kaufman_table'
  | 'nueces_cards'
  | 'tarrant_cards';

export type TxAppraisalCadPage = {
  readonly county: string;
  readonly url: string;
  readonly host: string;
  readonly kind: TxCadPageKind;
};

/** Verified official county CAD pages that explicitly distinguish elected directors from appointees. */
export const TX_APPRAISAL_CAD_PAGES: readonly TxAppraisalCadPage[] = [
  {
    county: 'Angelina',
    url: 'https://www.angelinacad.org/policies',
    host: 'www.angelinacad.org',
    kind: 'angelina_list',
  },
  {
    county: 'Brazos',
    url: 'https://brazoscad.org/board-of-directors/',
    host: 'brazoscad.org',
    kind: 'brazos_table',
  },
  {
    county: 'Comal',
    url: 'https://comalad.org/board-of-director-members/',
    host: 'comalad.org',
    kind: 'elected_section_table',
  },
  {
    county: 'Dallas',
    url: 'https://www.dallascad.org/Elections_DCAD_BOD.aspx',
    host: 'www.dallascad.org',
    kind: 'dallas_election',
  },
  {
    county: 'Ector',
    url: 'https://www.ectorcad.org/board-of-directors',
    host: 'www.ectorcad.org',
    kind: 'ector_list',
  },
  {
    county: 'Galveston',
    url: 'https://galvestoncad.org/board-of-directors/',
    host: 'galvestoncad.org',
    kind: 'galveston_cards',
  },
  {
    county: 'Guadalupe',
    url: 'https://guadalupead.org/board-of-directors/',
    host: 'guadalupead.org',
    kind: 'elected_section_table',
  },
  {
    county: 'Jefferson',
    url: 'https://jcad.org/board-of-directors/',
    host: 'jcad.org',
    kind: 'elected_member_table',
  },
  {
    county: 'Johnson',
    url: 'https://johnsoncad.com/board-of-directors/',
    host: 'johnsoncad.com',
    kind: 'johnson_cells',
  },
  {
    county: 'Kaufman',
    url: 'https://kaufman-cad.org/board-of-directors/',
    host: 'kaufman-cad.org',
    kind: 'kaufman_table',
  },
  {
    county: 'Nueces',
    url: 'https://nuecescad.net/board-of-directors/',
    host: 'nuecescad.net',
    kind: 'nueces_cards',
  },
  {
    county: 'Orange',
    url: 'https://orangecad.net/organization/board-of-directors/',
    host: 'orangecad.net',
    kind: 'elected_member_table',
  },
  {
    county: 'Tarrant',
    url: 'https://www.tad.org/about/board-of-directors',
    host: 'www.tad.org',
    kind: 'tarrant_cards',
  },
] as const;

export const TX_APPRAISAL_DIRECTORS: DirectorySource = {
  key: 'tx-appraisal-directors',
  state: 'TX',
  name: 'Texas County Appraisal District Elected Directors (CAD Board Pages)',
  publisher: 'Texas County Appraisal Districts',
  url: 'https://comalad.org/board-of-director-members/',
  hosts: TX_APPRAISAL_CAD_PAGES.map((p) => p.host),
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tcss.legis.texas.gov/resources/TX/htm/TX.6.htm',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'termStart', 'termEnd'],
  notes:
    'Elected places (1-3) of Texas county appraisal district boards under Tex. Tax Code § 6.0301 across verified county CAD board pages. Seats only members explicitly marked elected, never appointed or ex-officio directors, never seats Board Member-Elect entries, and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const ISO_DAY = /^20\d\d-\d\d-\d\d$/u;
const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const ROLE_TAIL_RE =
  /(?:,|\s*[-–—]\s*)\s*(?:chair(?:man|woman|person)?|vice[\s-]*chair(?:man|woman|person)?|secretary|treasurer|member|director)\s*$/iu;
const NON_SITTING_RE =
  /\b(?:vacan(?:t|cy)|open|unfilled|tbd|pending|elect|member-elect|appointed|ex\s*officio|tax\s+assessor|chief\s+appraiser)\b/iu;

type RawElectedEntry = {
  readonly name: string;
  readonly seat: 'Place 1' | 'Place 2' | 'Place 3' | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly quote: string;
};

function countyUnit(county: string): DirectoryUnit {
  return {
    state: 'TX',
    name: `${county} County`,
    kind: 'county',
    county,
  };
}

/** Splits an HTML fragment on `<br>` and block endings, returning trimmed plain-text lines. */
function htmlLines($: CheerioAPI, html: string | null | undefined): string[] {
  if (!html) return [];
  const withNewlines = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/giu, '\n');
  const text = load(`<div>${withNewlines}</div>`)('div').text();
  return text
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');
}

/** Parses `MM/DD/YYYY`, `M/D/YY`, or `YYYY` into an ISO date string; null if unrecognized. */
function parseCadDate(raw: string, mode: 'start' | 'end'): string | null {
  const cleaned = words(raw);
  const full = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u.exec(cleaned);
  if (full !== null) {
    const month = Number(full[1]);
    const day = Number(full[2]);
    let year = Number(full[3]);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2020 || year > 2040) return null;
    return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const yearOnly = /^(20\d{2})$/u.exec(cleaned);
  if (yearOnly?.[1] !== undefined) {
    return mode === 'end' ? `${yearOnly[1]}-12-31` : `${yearOnly[1]}-01-01`;
  }
  return null;
}

function placeLabel(n: string): 'Place 1' | 'Place 2' | 'Place 3' | null {
  if (n === '1') return 'Place 1';
  if (n === '2') return 'Place 2';
  if (n === '3') return 'Place 3';
  return null;
}

function stripContactNoise(raw: string): string {
  return words(
    raw
      .replace(/\[redacted-(?:email|phone|address|pobox)\]/giu, '')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu, '')
      .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/gu, ''),
  );
}

function cleanDirectorName(raw: string): string {
  let cleaned = stripContactNoise(raw).replace(HONORIFIC_RE, '');
  cleaned = cleaned.replace(ROLE_TAIL_RE, '').trim();
  return words(cleaned.replace(/^[–—-]\s*|\s*[–—-]$/gu, ''));
}

function parseAngelinaList($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('li').each((_, el) => {
    const text = words($(el).text());
    const m = /^(.+?)\s*[-–—]\s*Member\s+At\s+Large$/iu.exec(text);
    if (m?.[1] === undefined) return;
    out.push({
      name: cleanDirectorName(m[1]),
      seat: null,
      termStart: null,
      termEnd: null,
      quote: text,
    });
  });
  return out;
}

function parseBrazosTable($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('table tr').each((_, tr) => {
    const text = words($(tr).text());
    const m = /^(.+?),\s*Place\s+([1-3])$/iu.exec(text);
    if (m?.[1] === undefined || m[2] === undefined) return;
    const seat = placeLabel(m[2]);
    if (seat === null) return;
    out.push({
      name: cleanDirectorName(m[1]),
      seat,
      termStart: null,
      termEnd: null,
      quote: text,
    });
  });
  return out;
}

function parseElectedSectionTable($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  let inElected = false;
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .toArray()
      .map((cell) => htmlLines($, $(cell).html()));
    const flat = words(cells.map((c) => c.join(' ')).join(' '));
    if (flat === '') return;

    if (/\bat[- ]large\s+elected\s+directors?\b/iu.test(flat)) {
      inElected = true;
      return;
    }
    if (
      /\b(?:appointed\s+directors?|unofficial\s+election\s+results?|ex\s+officio)\b/iu.test(flat)
    ) {
      inElected = false;
      return;
    }
    if (!inElected) return;
    if (/^place\b/iu.test(flat)) return;
    if (cells.length < 3) return;

    const placeCell = words((cells[0] ?? []).join(' '));
    const placeMatch = /^(?:place\s*)?([1-3])$/iu.exec(placeCell);
    if (placeMatch?.[1] === undefined) return;
    const seat = placeLabel(placeMatch[1]);
    if (seat === null) return;

    const rawName = stripContactNoise((cells[1] ?? [])[0] ?? '');
    const termCell = words((cells[2] ?? []).join(' '));
    const termEnd = parseCadDate(termCell, 'end');
    const name = cleanDirectorName(rawName);
    if (name === '') return;

    out.push({
      name,
      seat,
      termStart: null,
      termEnd,
      quote: `${seat} | ${name}${termEnd !== null ? ` | Term Ends ${termEnd}` : ''}`,
    });
  });
  return out;
}

function parseDallasElection($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  const pageText = words($.text());
  const isNov2026Cancelled =
    /cancellation\s+of\s+the\s+election\s+to\s+be\s+held\s+on\s+november\s+3,\s*2026/iu.test(
      pageText,
    );
  $('h2, h3, h4').each((_, el) => {
    const heading = words($(el).text());
    const m = /elected\s+for\s+place\s+([1-3])\s*:?$/iu.exec(heading);
    if (m?.[1] === undefined) return;
    const seat = placeLabel(m[1]);
    if (seat === null) return;
    const nextP = $(el).nextAll('p').first();
    const rawName = words(nextP.text());
    if (rawName === '') return;
    const name = cleanDirectorName(rawName);
    out.push({
      name,
      seat,
      termStart: isNov2026Cancelled ? '2027-01-01' : null,
      termEnd: null,
      quote: `${heading} ${name}`,
    });
  });
  return out;
}

function parseEctorList($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  let inElected = false;
  $('h2, h3, h4, p, li').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') return;
    if (tag !== 'li') {
      if (/^elected$/iu.test(text)) {
        inElected = true;
      } else if (/^(?:appointed|ex\s+officio|board\s+members)/iu.test(text)) {
        inElected = false;
      }
      return;
    }
    if (!inElected) return;
    const m = /^(.+?)\s*[-–—]\s*Place\s+([1-3])$/iu.exec(text);
    if (m?.[1] === undefined || m[2] === undefined) return;
    const seat = placeLabel(m[2]);
    if (seat === null) return;
    out.push({
      name: cleanDirectorName(m[1]),
      seat,
      termStart: null,
      termEnd: null,
      quote: text,
    });
  });
  return out;
}

function parseGalvestonCards($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('.wp-block-column').each((_, col) => {
    if ($(col).find('.wp-block-column').length > 0) return;
    const paragraphs = $(col)
      .find('p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter((t) => t !== '');
    if (paragraphs.length < 2) return;
    const posLine = paragraphs.find((p) => /\bdirector,\s*position\s+([1-3])\b/iu.test(p));
    if (posLine === undefined) return;
    const posMatch = /\bposition\s+([1-3])\b/iu.exec(posLine);
    if (posMatch?.[1] === undefined) return;
    const seat = placeLabel(posMatch[1]);
    if (seat === null) return;
    const rawName = paragraphs[0] ?? '';
    const termLine = paragraphs.find((p) => /\bterm\s+expires\s*:/iu.test(p));
    const termYearMatch = termLine ? /\b(20\d{2})\b/u.exec(termLine) : null;
    const termEnd = termYearMatch?.[1] ? parseCadDate(termYearMatch[1], 'end') : null;
    const name = cleanDirectorName(rawName);
    out.push({
      name,
      seat,
      termStart: null,
      termEnd,
      quote: `${name} | ${posLine}${termLine ? ` | ${termLine}` : ''}`,
    });
  });
  return out;
}

function parseElectedMemberTable($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('table tr').each((_, tr) => {
    const text = words($(tr).text());
    const m = /^(.+?)(?:,|\s*[-–—]\s*)\s*Elected\s+Member$/iu.exec(text);
    if (m?.[1] === undefined) return;
    out.push({
      name: cleanDirectorName(m[1]),
      seat: null,
      termStart: null,
      termEnd: null,
      quote: text,
    });
  });
  return out;
}

function parseJohnsonCells($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('table td').each((_, td) => {
    const lines = htmlLines($, $(td).html());
    if (lines.length < 2) return;
    const electedLine = lines.find((line) =>
      /\bpublicly\s+elected,\s*place\s+([1-3])\b/iu.test(line),
    );
    if (electedLine === undefined) return;
    const placeMatch = /\bplace\s+([1-3])\b/iu.exec(electedLine);
    if (placeMatch?.[1] === undefined) return;
    const seat = placeLabel(placeMatch[1]);
    if (seat === null) return;

    const rawName = lines[0] ?? '';
    const termLine = lines.find((line) => /\bcurrent\s+term\s*:/iu.test(line));
    let termStart: string | null = null;
    let termEnd: string | null = null;
    if (termLine !== undefined) {
      const rangeMatch = /(\d{1,2}\/\d{1,2}\/\d{2,4})\s*[-–—]\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/u.exec(
        termLine,
      );
      if (rangeMatch?.[1] !== undefined && rangeMatch[2] !== undefined) {
        termStart = parseCadDate(rangeMatch[1], 'start');
        termEnd = parseCadDate(rangeMatch[2], 'end');
      }
    }
    const name = cleanDirectorName(rawName);
    out.push({
      name,
      seat,
      termStart,
      termEnd,
      quote: `${name} | ${electedLine}${termLine ? ` | ${termLine}` : ''}`,
    });
  });
  return out;
}

function parseKaufmanTable($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('table tr').each((_, tr) => {
    const firstCell = words($(tr).find('td').first().text());
    const m = /^(.+?)\s*[-–—]\s*Place\s+([1-3])$/iu.exec(firstCell);
    if (m?.[1] === undefined || m[2] === undefined) return;
    const seat = placeLabel(m[2]);
    if (seat === null) return;
    const name = cleanDirectorName(m[1]);
    out.push({
      name,
      seat,
      termStart: null,
      termEnd: null,
      quote: firstCell,
    });
  });
  return out;
}

function parseNuecesCards($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('.wp-block-group').each((_, grp) => {
    if ($(grp).find('.wp-block-group').length > 0) return;
    const paragraphs = $(grp)
      .find('p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter((t) => t !== '');
    if (paragraphs.length < 2) return;
    const isElected = paragraphs.some((p) => /^elected$/iu.test(p));
    if (!isElected) return;
    const rawName = paragraphs.find(
      (p) =>
        !/^(?:elected|appointed|chairman|vice\s+chairman|secretary)$/iu.test(p) &&
        !/\bat\s+large\b/iu.test(p) &&
        !/\btax\s+assessor/iu.test(p),
    );
    if (rawName === undefined) return;
    const name = cleanDirectorName(rawName);
    out.push({
      name,
      seat: null,
      termStart: null,
      termEnd: null,
      quote: `${name} | Elected | Nueces County At Large`,
    });
  });
  return out;
}

function parseTarrantCards($: CheerioAPI): RawElectedEntry[] {
  const out: RawElectedEntry[] = [];
  $('.profile-bio').each((_, card) => {
    const rawName = words($(card).find('.bod-name, h2, h3, h4').first().text());
    const rawTitle = words($(card).find('.bod-title, p').first().text());
    if (rawName === '' || rawTitle === '') return;
    // Never seat Board Member-Elect or appointed Board Member entries.
    if (/\belect\b/iu.test(rawTitle)) return;
    const placeMatch = /(?:^|[-–—]\s*)Place\s+([1-3])$/iu.exec(rawTitle);
    if (placeMatch?.[1] === undefined) return;
    const seat = placeLabel(placeMatch[1]);
    if (seat === null) return;
    const name = cleanDirectorName(rawName);
    out.push({
      name,
      seat,
      termStart: null,
      termEnd: null,
      quote: `${name} | ${rawTitle}`,
    });
  });
  return out;
}

function extractEntries(kind: TxCadPageKind, $: CheerioAPI): RawElectedEntry[] {
  switch (kind) {
    case 'angelina_list':
      return parseAngelinaList($);
    case 'brazos_table':
      return parseBrazosTable($);
    case 'elected_section_table':
      return parseElectedSectionTable($);
    case 'dallas_election':
      return parseDallasElection($);
    case 'ector_list':
      return parseEctorList($);
    case 'galveston_cards':
      return parseGalvestonCards($);
    case 'elected_member_table':
      return parseElectedMemberTable($);
    case 'johnson_cells':
      return parseJohnsonCells($);
    case 'kaufman_table':
      return parseKaufmanTable($);
    case 'nueces_cards':
      return parseNuecesCards($);
    case 'tarrant_cards':
      return parseTarrantCards($);
  }
}

/**
 * Parses one Texas county CAD board HTML page into elected-only `DirectoryRow` records.
 * Returns zero rows (never guesses) when the page does not explicitly distinguish elected seats.
 */
export function parseTxAppraisalCadPage(
  page: TxAppraisalCadPage,
  html: string,
  day: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skipped: number;
} {
  if (!ISO_DAY.test(day) || html.trim() === '') {
    return { rows: [], droppedContact: 0, skipped: 0 };
  }
  const $ = load(html);
  const raw = extractEntries(page.kind, $);
  const unit = countyUnit(page.county);
  const seenNames = new Set<string>();
  const seenSeats = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let skipped = 0;

  for (const entry of raw) {
    if (entry.name === '' || NON_SITTING_RE.test(entry.name)) {
      skipped += 1;
      continue;
    }
    const holder = holderName(entry.name);
    if (holder === null || hasUnsafeComma(entry.name, holder)) {
      skipped += 1;
      continue;
    }
    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) {
      skipped += 1;
      continue;
    }
    if (entry.seat !== null) {
      if (seenSeats.has(entry.seat)) {
        skipped += 1;
        continue;
      }
      seenSeats.add(entry.seat);
    }
    seenNames.add(nameKeyLower);

    candidates.push(
      directoryRow({
        directory: TX_APPRAISAL_DIRECTORS.key,
        unit,
        officeTitle: 'Appraisal District Board of Directors',
        bodyName: `${page.county} County Appraisal District Board of Directors`,
        seat: entry.seat,
        holder,
        selection: 'elected',
        termStart: entry.termStart,
        termEnd: entry.termEnd,
        sourceUrl: page.url,
        quote: entry.quote,
        readOn: day,
      }),
    );
  }

  // Tex. Tax Code § 6.0301(c): at most three elected directors per county appraisal district.
  if (candidates.length > 3) {
    return { rows: [], droppedContact: 0, skipped: candidates.length };
  }

  candidates.sort((a, b) => (a.seat ?? a.holder.full).localeCompare(b.seat ?? b.holder.full));
  const { rows, droppedContact } = cleanRows(candidates);
  return { rows, droppedContact, skipped };
}

/** Streams all verified Texas county CAD board pages without caching, resilient to per-page failures. */
export async function readTxAppraisalDirectors(
  ctx: RunContext,
  pages: readonly TxAppraisalCadPage[] = TX_APPRAISAL_CAD_PAGES,
): Promise<DirectoryRead> {
  const directory = TX_APPRAISAL_DIRECTORS.key;
  const allRows: DirectoryRow[] = [];
  const failed: { url: string; reason: string }[] = [];
  const refused: { url: string; reason: string }[] = [];
  let pagesRead = 0;
  let droppedContact = 0;
  let skipped = 0;

  for (const page of pages) {
    const chunks: Uint8Array[] = [];
    const result = await ctx.fetcher.stream(
      {
        url: page.url,
        class: 'adapter',
        state: 'TX',
        maxBytes: MAX_BYTES,
      },
      async (stream, meta) => {
        const ct = meta.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
        if (ct !== 'text/html' && ct !== 'application/xhtml+xml') return 'abort';
        for await (const chunk of stream) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed') {
      const fail = failureOf(page.url, result);
      if (result.kind === 'disallowed') {
        refused.push(fail);
      } else {
        failed.push(fail);
      }
      continue;
    }
    if (result.status !== 200 || result.aborted) {
      failed.push({ url: page.url, reason: `status_${String(result.status)}` });
      continue;
    }
    pagesRead += 1;
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    const parsed = parseTxAppraisalCadPage(page, html, ctx.today);
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    skipped += parsed.skipped;
  }

  if (pagesRead === 0 && failed.length > 0) {
    return readFailure(
      directory,
      failed[0] ?? { url: TX_APPRAISAL_DIRECTORS.url, reason: 'no_pages' },
    );
  }

  allRows.sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.seat ?? a.holder.full).localeCompare(b.seat ?? b.holder.full),
  );

  return {
    kind: 'ok',
    directory,
    rows: allRows,
    counts: countsOf(allRows, pagesRead, droppedContact, skipped),
    refused,
    failed,
    unreadLines: [],
  };
}
