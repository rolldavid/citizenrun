// New Jersey Division of Elections official certified results (`nj-dos-results`): each year's
// Election Information page (`www.nj.gov/state/elections/election-information-<year>.shtml`) links
// one official statewide results PDF per office group (`president`, `us-senate`, `us-house`,
// `governor`, `state-senate`, `general-assembly`) for both Primary and General elections.
// Each PDF prints county-by-county candidate vote counts under a fixed 6-column table
// (`Name`, `Address`, `Party`, `County`, `Slogan`, `Tally`). The Address column is never read or
// stored; candidate votes are summed from the County/Tally rows to keep candidate totals cleanly
// separate from contest grand totals.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'nj-dos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const NJ_ELECTIONS_BASE = 'https://www.nj.gov/state/elections';
const NJ_HOST = 'www.nj.gov';

/** Years whose Election Information pages publish official statewide results PDFs. */
const NJ_YEARS = [2022, 2023, 2024, 2025, 2026] as const;

/** Exact statutory New Jersey primary election dates (2025 shifted to June 10 for Shavuot). */
const NJ_PRIMARY_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  2025: '2025-06-10',
});

/** Tuesday after the first Monday in June, unless overridden by statute. */
export function njPrimaryDay(year: number): string {
  const override = NJ_PRIMARY_OVERRIDES[year];
  if (override !== undefined) return override;
  const june1 = new Date(Date.UTC(year, 5, 1));
  const firstMondayOffset = (1 - june1.getUTCDay() + 7) % 7;
  const day = 1 + firstMondayOffset + 1;
  return `${String(year)}-06-${String(day).padStart(2, '0')}`;
}

export function njYearPageUrl(year: number): string {
  return `${NJ_ELECTIONS_BASE}/election-information-${String(year)}.shtml`;
}

const STATEWIDE_OFFICE_SLUGS: ReadonlySet<string> = new Set([
  'president',
  'us-senate',
  'us-house',
  'governor',
  'state-senate',
  'general-assembly',
]);

const OFFICIAL_PDF_NAME = /^(\d{4})-official-(general|primary)-results-([a-z0-9-]+)\.pdf$/iu;

export type NjResultPdfLink = {
  readonly date: string;
  readonly kind: 'general' | 'primary';
  readonly officeSlug: string;
  readonly url: string;
  readonly fileName: string;
};

/**
 * Extracts official statewide office results PDF links from a New Jersey Election Information page.
 * Unofficial lists, delegate tallies, voter turnout reports, public questions, and per-county or
 * single-district files are excluded.
 */
export function parseNjYearPageLinks(html: string, pageUrl: string): readonly NjResultPdfLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: NjResultPdfLink[] = [];
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== NJ_HOST) return;
    const fileName = decodeURIComponent(resolved.pathname.split('/').at(-1) ?? '');
    const match = OFFICIAL_PDF_NAME.exec(fileName);
    if (match === null) return;
    const year = Number(match[1]);
    const kind = (match[2] ?? '').toLowerCase() as 'general' | 'primary';
    const officeSlug = (match[3] ?? '').toLowerCase();
    if (!STATEWIDE_OFFICE_SLUGS.has(officeSlug)) return;
    const urlStr = resolved.toString();
    if (seen.has(urlStr)) return;
    seen.add(urlStr);
    const date = kind === 'general' ? novemberElectionDay(year) : njPrimaryDay(year);
    links.push({ date, kind, officeSlug, url: urlStr, fileName });
  });
  return links.sort((a, b) => a.date.localeCompare(b.date) || a.fileName.localeCompare(b.fileName));
}

type PdfItem = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
};

async function extractPdfPageLines(raw: Uint8Array): Promise<readonly (readonly PdfItem[][])[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: PdfItem[][][] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const rawItems: PdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      rawItems.push({ x, y, width: item.width, text: item.str });
    }
    rawItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: PdfItem[][] = [];
    for (const item of rawItems) {
      const prevLine = lines.at(-1);
      const anchor = prevLine?.[0];
      if (prevLine !== undefined && anchor !== undefined && Math.abs(anchor.y - item.y) <= 2.5) {
        prevLine.push(item);
      } else {
        lines.push([item]);
      }
    }
    pages.push(
      lines.map((line) => {
        const sorted = [...line].sort((a, b) => a.x - b.x);
        const merged: PdfItem[] = [];
        for (const item of sorted) {
          const prev = merged.at(-1);
          if (
            prev !== undefined &&
            item.x - (prev.x + prev.width) <= 0.4 &&
            prev.text.length <= 6 &&
            item.text.length <= 6
          ) {
            merged[merged.length - 1] = {
              x: prev.x,
              y: prev.y,
              width: item.x + item.width - prev.x,
              text: prev.text + item.text,
            };
          } else {
            merged.push(item);
          }
        }
        return merged.map((it) => ({ ...it, text: it.text.replace(/\s+/gu, ' ').trim() }));
      }),
    );
  }
  return pages;
}

const VOTE_NUMBER = /^\d{1,3}(?:,\d{3})*$/u;
const DISTRICT_HEADER =
  /^(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Eleventh|Twelfth|Thirteenth|Fourteenth|Fifteenth|Sixteenth|Seventeenth|Eighteenth|Nineteenth|Twentieth|Twenty-?(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth)|Thirtieth|Thirty-?(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth)|Fortieth|\d+(?:st|nd|rd|th))\s+(?:Congressional|Legislative)\s+District\b/iu;

function parseVoteInt(text: string): number | null {
  const trimmed = text.trim();
  if (!VOTE_NUMBER.test(trimmed)) return null;
  return Number(trimmed.replaceAll(',', ''));
}

function cleanCandidateName(raw: string): string {
  return raw
    .replace(/\s*\(w\)\s*/giu, ' ')
    .replace(/\s*\*\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function cleanParty(raw: string): string | null {
  const cleaned = cleanCell(raw);
  if (cleaned === '' || /^NO SLOGAN FILED$/iu.test(cleaned)) return null;
  return cleaned;
}

type ColumnBounds = {
  readonly addressX: number;
  readonly partyX: number;
  readonly countyX: number;
  readonly sloganX: number;
  readonly tallyX: number;
};

function findColumnBounds(lines: readonly PdfItem[][]): {
  readonly headerIndex: number;
  readonly bounds: ColumnBounds;
} | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? [];
    const byText = new Map<string, number>();
    for (const item of line) {
      byText.set(item.text.toLowerCase(), item.x);
    }
    const nameX = byText.get('name');
    const addressX = byText.get('address');
    const partyX = byText.get('party');
    const countyX = byText.get('county');
    const sloganX = byText.get('slogan');
    const tallyX = byText.get('tally');
    if (
      nameX !== undefined &&
      addressX !== undefined &&
      partyX !== undefined &&
      countyX !== undefined &&
      sloganX !== undefined &&
      tallyX !== undefined
    ) {
      return {
        headerIndex: i,
        bounds: { addressX, partyX, countyX, sloganX, tallyX },
      };
    }
  }
  return null;
}

function officeFromTitle(text: string): string | null {
  const match = /^Candidates\s+for\s+(.+)$/iu.exec(text.trim());
  return match === null ? null : (match[1]?.replace(/\s+/gu, ' ').trim() ?? null);
}

export type NjParsedPdf = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
};

/**
 * Parses a New Jersey Division of Elections Official List results PDF into `ContestTally` rows.
 * Never reads or retains candidate mailing addresses from the Address column.
 */
export async function parseNjPdf(
  raw: Uint8Array,
  hintKind?: 'general' | 'primary',
): Promise<NjParsedPdf> {
  const pages = await extractPdfPageLines(raw);
  if (pages.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }

  let official = false;
  let officeName: string | null = null;
  let electionLabel: string | null = null;
  let isPrimary = hintKind === 'primary';

  // Extract metadata from the top of the first page.
  for (const line of (pages[0] ?? []).slice(0, 8)) {
    const full = line.map((it) => it.text).join(' ');
    if (/\bOfficial List\b/iu.test(full)) official = true;
    const maybeOffice = officeFromTitle(full);
    if (maybeOffice !== null) officeName = maybeOffice;
    const kindMatch = /\bFor\s+(GENERAL|PRIMARY)\s+ELECTION\b/iu.exec(full);
    if (kindMatch !== null) {
      const word = (kindMatch[1] ?? '').toUpperCase();
      isPrimary = word === 'PRIMARY';
      electionLabel = word === 'PRIMARY' ? 'Primary Election' : 'General Election';
    }
  }
  if (officeName === null) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the PDF does not carry a Candidates for <Office> heading',
    );
  }
  if (electionLabel === null) {
    electionLabel = isPrimary ? 'Primary Election' : 'General Election';
  }

  const contests = new Map<string, ContestAccumulator>();
  let currentDistrict: string | null = null;
  let activeCandidate: {
    readonly name: string;
    readonly party: string | null;
    readonly contestKey: string;
    readonly district: string | null;
  } | null = null;

  const ensureContest = (
    district: string | null,
    primaryParty: string | null,
  ): { readonly key: string; readonly acc: ContestAccumulator } => {
    const key = `${officeName}\u0000${district ?? ''}\u0000${primaryParty ?? ''}`;
    let acc = contests.get(key);
    if (acc === undefined) {
      acc = new ContestAccumulator(officeName, {
        districtText: district,
        partyText: primaryParty,
        electionLabel,
      });
      contests.set(key, acc);
    }
    return { key, acc };
  };

  for (const pageLines of pages) {
    const header = findColumnBounds(pageLines);
    if (header === null) continue;
    const { headerIndex, bounds } = header;
    for (let i = headerIndex + 1; i < pageLines.length; i += 1) {
      const line = pageLines[i] ?? [];
      if (line.length === 0) continue;

      const fullText = line.map((it) => it.text).join(' ');
      if (/\bOfficial List\b/iu.test(fullText) || /^Page\s+\d+\s+of\s+\d+/iu.test(fullText)) {
        continue;
      }

      // District header spans the left margin (e.g. "First Congressional District: BURLINGTON ...").
      const first = line[0];
      if (first !== undefined && first.x < bounds.addressX - 20 && DISTRICT_HEADER.test(fullText)) {
        const colonIdx = fullText.indexOf(':');
        currentDistrict = (colonIdx === -1 ? fullText : fullText.slice(0, colonIdx)).trim();
        activeCandidate = null;
        continue;
      }

      // Separate column bands strictly excluding the Address column [addressX - 5, partyX - 10).
      const nameParts: string[] = [];
      const partyParts: string[] = [];
      const countyParts: string[] = [];
      const tallyParts: string[] = [];
      for (const item of line) {
        if (item.x < bounds.addressX - 5) {
          nameParts.push(item.text);
        } else if (item.x >= bounds.partyX - 10 && item.x < bounds.countyX - 5) {
          partyParts.push(item.text);
        } else if (item.x >= bounds.countyX - 10 && item.x < bounds.sloganX - 5) {
          countyParts.push(item.text);
        } else if (item.x >= bounds.tallyX - 65) {
          tallyParts.push(item.text);
        }
      }

      const nameText = cleanCandidateName(nameParts.join(' '));
      const partyRaw = partyParts.join(' ').trim();
      const countyText = cleanCell(countyParts.join(' '));
      const tallyText = tallyParts.join(' ').trim();

      // Candidate header line: non-empty name (not a parenthetical bracket/running-mate line) + Party.
      if (nameText !== '' && !nameText.startsWith('(') && partyRaw !== '') {
        const party = cleanParty(partyRaw);
        const primaryParty = isPrimary ? party : null;
        const { key } = ensureContest(currentDistrict, primaryParty);
        activeCandidate = {
          name: nameText,
          party,
          contestKey: key,
          district: currentDistrict,
        };
        continue;
      }

      // County vote row: County name + numeric Tally (never matches "Total" which sits in Slogan).
      if (countyText !== '' && tallyText !== '' && activeCandidate !== null) {
        const votes = parseVoteInt(tallyText);
        if (votes !== null) {
          const acc = contests.get(activeCandidate.contestKey);
          if (acc !== undefined) {
            acc.add({
              choice: activeCandidate.name,
              namedWriteIn: null,
              partyText: isPrimary ? null : activeCandidate.party,
              votes,
              place: countyText,
              magnitude: null,
            });
          }
        }
      }
    }
  }

  const tallies = sortTallies([...contests.values()].map((acc) => acc.tally(SOURCE_ID)));
  if (tallies.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no candidate vote rows were parsed from the NJ PDF');
  }
  return { official, tallies };
}

function yearsToScan(today: string): readonly number[] {
  const currentYear = Number(today.slice(0, 4));
  const years = new Set<number>(NJ_YEARS);
  if (Number.isInteger(currentYear) && currentYear >= 2022 && currentYear <= 2050) {
    years.add(currentYear);
  }
  return [...years].sort((a, b) => a - b);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NJ',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official List',
  severalPerDate: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>();
    for (const year of yearsToScan(ctx.today)) {
      const page = await fetchPage(ctx, SOURCE, njYearPageUrl(year));
      if (page === null) continue;
      for (const link of parseNjYearPageLinks(decodeText(page.bytes), page.finalUrl)) {
        dates.add(link.date);
      }
    }
    return dates.size === 0 ? null : [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const year = Number(date.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
    const page = await fetchPage(ctx, SOURCE, njYearPageUrl(year));
    if (page === null) return null;
    const links = parseNjYearPageLinks(decodeText(page.bytes), page.finalUrl).filter(
      (link) => link.date === date,
    );
    if (links.length === 0) return null;
    let first: StoredExport | null = null;
    for (const link of links) {
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url: link.url,
        fileName: link.fileName,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return (await parseNjPdf(raw)).tallies;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const hintKind = /-official-primary-results-/iu.test(stored.url) ? 'primary' : 'general';
    return (await parseNjPdf(raw, hintKind)).tallies;
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return (await parseNjPdf(raw)).official;
  },
};
