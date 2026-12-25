// Fallback reader for state legislators' initial chamber service year from Wikipedia's
// state-legislative chamber member tables (MediaWiki API revisions query, 50 titles per batch).
// Used when the OpenStates archive lacks a start date on an earlier contiguous district role.
import { nameKeyReadings, parseName } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';

export const WIKIPEDIA_API_URL = 'https://en.wikipedia.org/w/api.php';
export const MEDIAWIKI_TITLE_BATCH_SIZE = 50;

export type ChamberKind = 'upper' | 'lower';

export type ChamberStartYearEntry = {
  readonly state: string;
  readonly chamber: ChamberKind;
  readonly district: string;
  readonly name: string;
  readonly startYear: number;
  readonly exactDate: string | null;
  readonly precision: 'day' | 'year';
  readonly sourceUrl: string;
};

export type StartYearMatch = {
  readonly startYear: number;
  readonly exactDate: string | null;
  readonly precision: 'day' | 'year';
  readonly sourceUrl: string;
  readonly quote: string;
};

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

const START_HEADER_RE =
  /\b(?:assumed\s+office|took\s+office|first\s+elected|since|in\s+office|entered\s+office|start(?:ed)?|elected)\b/iu;
const EXCLUDED_YEAR_HEADER_RE =
  /\b(?:term\s+ends?|next\s+election|up\s+for|expires?|limit(?:ed)?|end\s+of\s+term)\b/iu;
const DISTRICT_HEADER_RE = /\b(?:district|dist\.?|constituency|ward)\b/iu;
const NAME_HEADER_RE =
  /\b(?:name|member|representative|senator|delegate|assemblymember|incumbent)\b/iu;

function stripWikiMarkup(raw: string): string {
  let text = raw
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/giu, ' ')
    .replace(/<ref\b[^>]*\/>/giu, ' ')
    .replace(/<br\s*\/?>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ');
  // Unwrap {{sortname|First|Last|...}} and {{sort|key|display}} templates cleanly.
  text = text.replace(/\{\{\s*sortname\s*\|([^|{}]+)\|([^|{}]+)(?:\|[^{}]*)?\}\}/giu, '$1 $2');
  text = text.replace(/\{\{\s*sort\s*\|[^|{}]+\|([^{}]+)\}\}/giu, '$1');
  text = text.replace(/\{\{\s*dts\s*\|([^{}]+)\}\}/giu, (_, body: string) =>
    body.replaceAll('|', ' '),
  );
  // Drop remaining simple templates while preserving text outside them.
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text.replace(/\{\{[^{}]*\}\}/gu, ' ');
  }
  // Unwrap wikilinks [[target|label]] -> label, [[target]] -> target.
  text = text.replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/gu, '$1');
  text = text.replace(/'''?/gu, '');
  text = text
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&ndash;|&mdash;/giu, '-');
  return text.replace(/\s+/gu, ' ').trim();
}

function normaliseDistrict(raw: string): string {
  return stripWikiMarkup(raw)
    .replace(/^(?:district|dist\.?)\s+/iu, '')
    .replace(/^0+(?=\d)/u, '')
    .trim();
}

function parseDateCell(
  raw: string,
  maxYear: number,
): {
  readonly startYear: number;
  readonly exactDate: string | null;
  readonly precision: 'day' | 'year';
} | null {
  const cleaned = stripWikiMarkup(raw);
  if (cleaned === '') return null;

  const iso = /\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/u.exec(cleaned);
  if (iso?.[1] && iso[2] && iso[3]) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (year >= 1950 && year <= maxYear && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { startYear: year, exactDate: `${iso[1]}-${iso[2]}-${iso[3]}`, precision: 'day' };
    }
  }

  const mdy =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+((?:19|20)\d{2})\b/iu.exec(
      cleaned,
    );
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const month = MONTHS[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month !== undefined && year >= 1950 && year <= maxYear && day >= 1 && day <= 31) {
      const exactDate = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { startYear: year, exactDate, precision: 'day' };
    }
  }

  const dmy =
    /\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+((?:19|20)\d{2})\b/iu.exec(
      cleaned,
    );
  if (dmy?.[1] && dmy[2] && dmy[3]) {
    const day = Number(dmy[1]);
    const month = MONTHS[dmy[2].toLowerCase()];
    const year = Number(dmy[3]);
    if (month !== undefined && year >= 1950 && year <= maxYear && day >= 1 && day <= 31) {
      const exactDate = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { startYear: year, exactDate, precision: 'day' };
    }
  }

  // Only accept a bare year when it is not a future term-end or next-election year.
  const yearMatch = /\b((?:19|20)\d{2})\b/u.exec(cleaned);
  if (yearMatch?.[1]) {
    const year = Number(yearMatch[1]);
    if (year >= 1950 && year <= maxYear) {
      return { startYear: year, exactDate: null, precision: 'year' };
    }
  }
  return null;
}

function splitWikiCells(rowBlock: string, delimiter: '!' | '|'): string[] {
  const cells: string[] = [];
  const escaped = delimiter === '|' ? '\\|' : '!';
  const doubleSep = new RegExp(`${escaped}${escaped}`, 'gu');
  for (const rawLine of rowBlock.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith(delimiter)) continue;
    const stripped = line.slice(1);
    for (const part of stripped.split(doubleSep)) {
      // Strip optional cell attributes like `style="..." | text`, ignoring pipes inside [[...]] or {{...}}.
      const attrPipe = findCellAttrPipe(part);
      cells.push((attrPipe === -1 ? part : part.slice(attrPipe + 1)).trim());
    }
  }
  return cells;
}

function findCellAttrPipe(cell: string): number {
  let bracketDepth = 0;
  let braceDepth = 0;
  for (let i = 0; i < cell.length; i += 1) {
    const two = cell.slice(i, i + 2);
    if (two === '[[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (two === ']]' && bracketDepth > 0) {
      bracketDepth -= 1;
      i += 1;
      continue;
    }
    if (two === '{{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (two === '}}' && braceDepth > 0) {
      braceDepth -= 1;
      i += 1;
      continue;
    }
    if (cell[i] === '|' && bracketDepth === 0 && braceDepth === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Parses a Wikipedia chamber article's wikitable(s) for current members' initial service year or
 * date in the chamber. Never fabricates a day when the table prints only a year, and rejects
 * term-end / next-election columns or years after `maxYear`.
 */
export function parseChamberMemberStartYears(input: {
  readonly wikitext: string;
  readonly state: string;
  readonly chamber: ChamberKind;
  readonly sourceUrl: string;
  readonly maxYear: number;
}): ChamberStartYearEntry[] {
  const tables = input.wikitext.match(/\{\|[\s\S]*?\|\}/gu) ?? [];
  const entries: ChamberStartYearEntry[] = [];
  const state = input.state.toUpperCase();

  for (const table of tables) {
    const rows = table.split(/\n\|-[^\n]*/u);
    let districtIdx = -1;
    let nameIdx = -1;
    let startIdx = -1;

    for (const row of rows) {
      if (districtIdx === -1 || nameIdx === -1 || startIdx === -1) {
        const headers = splitWikiCells(row, '!').map(stripWikiMarkup);
        if (headers.length >= 3) {
          const dIdx = headers.findIndex((h) => DISTRICT_HEADER_RE.test(h));
          const nIdx = headers.findIndex((h) => NAME_HEADER_RE.test(h));
          const sIdx = headers.findIndex(
            (h) => START_HEADER_RE.test(h) && !EXCLUDED_YEAR_HEADER_RE.test(h),
          );
          if (dIdx !== -1 && nIdx !== -1 && sIdx !== -1) {
            districtIdx = dIdx;
            nameIdx = nIdx;
            startIdx = sIdx;
            continue;
          }
        }
        continue;
      }

      const cells = splitWikiCells(row, '|');
      if (cells.length <= Math.max(districtIdx, nameIdx, startIdx)) continue;
      const district = normaliseDistrict(cells[districtIdx] ?? '');
      const name = stripWikiMarkup(cells[nameIdx] ?? '');
      if (district === '' || name === '' || /^(?:vacant|open|tbd)$/iu.test(name)) continue;
      const parsedDate = parseDateCell(cells[startIdx] ?? '', input.maxYear);
      if (parsedDate === null) continue;
      entries.push({
        state,
        chamber: input.chamber,
        district,
        name,
        startYear: parsedDate.startYear,
        exactDate: parsedDate.exactDate,
        precision: parsedDate.precision,
        sourceUrl: input.sourceUrl,
      });
    }
  }
  return entries;
}

function surnameOf(name: string): string | null {
  const parts = parseName(name, 'auto');
  return parts.last === null ? null : parts.last.toLowerCase();
}

/**
 * Matches one legislator against parsed chamber-table entries by `(state, chamber)` and surname,
 * disambiguating by first+last name reading or district number. Returns null if no unique match.
 */
export function matchLegislatorStartYear(
  entries: readonly ChamberStartYearEntry[],
  target: {
    readonly state: string;
    readonly chamber: ChamberKind;
    readonly district: string;
    readonly name: string;
  },
): StartYearMatch | null {
  const state = target.state.toUpperCase();
  const targetSurname = surnameOf(target.name);
  if (targetSurname === null) return null;
  const targetReadings = new Set(nameKeyReadings(parseName(target.name, 'auto')));
  const targetDistrict = normaliseDistrict(target.district);

  const bySurname = entries.filter(
    (entry) =>
      entry.state === state &&
      entry.chamber === target.chamber &&
      surnameOf(entry.name) === targetSurname,
  );
  if (bySurname.length === 0) return null;

  const exactNameAndDistrict = bySurname.filter((entry) => {
    const readings = nameKeyReadings(parseName(entry.name, 'auto'));
    return (
      normaliseDistrict(entry.district) === targetDistrict &&
      readings.some((r) => targetReadings.has(r))
    );
  });
  const byDistrict = bySurname.filter(
    (entry) => normaliseDistrict(entry.district) === targetDistrict,
  );
  const byName = bySurname.filter((entry) =>
    nameKeyReadings(parseName(entry.name, 'auto')).some((r) => targetReadings.has(r)),
  );

  const chosen =
    exactNameAndDistrict.length === 1
      ? exactNameAndDistrict[0]
      : byDistrict.length === 1
        ? byDistrict[0]
        : byName.length === 1
          ? byName[0]
          : undefined;
  if (chosen === undefined) return null;

  return {
    startYear: chosen.startYear,
    exactDate: chosen.exactDate,
    precision: chosen.precision,
    sourceUrl: chosen.sourceUrl,
    quote: `${chosen.name} (District ${chosen.district}): ${chosen.exactDate ?? String(chosen.startYear)}`,
  };
}

export type ChamberArticleTarget = {
  readonly state: string;
  readonly chamber: ChamberKind;
  readonly title: string;
};

/**
 * Fetches Wikipedia chamber articles in batches of 50 titles via the MediaWiki revisions API and
 * parses member start years. Fails soft per batch so an unavailable page never fails a run.
 */
export async function fetchChamberStartYears(
  ctx: RunContext,
  targets: readonly ChamberArticleTarget[],
): Promise<ChamberStartYearEntry[]> {
  const maxYear = ctx.now.getUTCFullYear();
  const out: ChamberStartYearEntry[] = [];
  for (let i = 0; i < targets.length; i += MEDIAWIKI_TITLE_BATCH_SIZE) {
    const batch = targets.slice(i, i + MEDIAWIKI_TITLE_BATCH_SIZE);
    const titlesParam = batch.map((t) => t.title).join('|');
    const url =
      `${WIKIPEDIA_API_URL}?action=query&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&titles=` +
      encodeURIComponent(titlesParam);
    const fetched = await ctx.fetcher.fetch({ url, class: 'api', method: 'GET' });
    if (fetched.kind !== 'ok') continue;
    const raw = await ctx.bucket.getBytes(fetched.cacheKey);
    if (raw === null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
    } catch {
      continue;
    }
    const pages = (parsed as { query?: { pages?: readonly unknown[] } } | null)?.query?.pages;
    if (!Array.isArray(pages)) continue;
    const targetByTitle = new Map<string, ChamberArticleTarget>();
    for (const target of batch) {
      targetByTitle.set(target.title.replaceAll('_', ' ').toLowerCase(), target);
    }
    for (const page of pages) {
      const rec = page as {
        title?: string;
        revisions?: readonly { slots?: { main?: { content?: string } } }[];
      };
      if (typeof rec.title !== 'string') continue;
      const target = targetByTitle.get(rec.title.replaceAll('_', ' ').toLowerCase());
      const wikitext = rec.revisions?.[0]?.slots?.main?.content;
      if (target === undefined || typeof wikitext !== 'string') continue;
      const sourceUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(target.title.replaceAll(' ', '_'))}`;
      out.push(
        ...parseChamberMemberStartYears({
          wikitext,
          state: target.state,
          chamber: target.chamber,
          sourceUrl,
          maxYear,
        }),
      );
    }
  }
  return out;
}
