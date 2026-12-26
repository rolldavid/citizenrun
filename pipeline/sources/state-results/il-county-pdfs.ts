// Illinois official text-based county canvass PDF reader (`il-county-results`):
// reads verified machine-readable official county abstract and summary PDFs for April 2023 and
// April 2025 Illinois consolidated elections (St. Clair, Clinton, Wayne, Bond, Montgomery, Menard,
// Fulton, and Jasper counties), delegating PDF parsing, election-night guards, and arithmetic
// verification to `county-canvass-pdf.ts`.
//
// Explicit exclusions enforced by guard:
// - Hancock County April 2025 PDF: election-night print differing on 132 of 149 contests (use the
//   official ElectionStats CSV feed via `il-electionstats-results` instead).
// - Ford County: host refuses automated requests.
// - McDonough County: printed 7 days after election day, inside the mail-ballot window.
// - Image-only scanned county PDFs (Piatt, Marshall, Clay, Gallatin, Mercer, Rock Island, Brown):
//   excluded until OCR support is wired.
import type { RunContext } from '../../lib/runner.ts';
import { parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import type { CountyCanvassParseResult } from './county-canvass-pdf.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-county-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export type IlCountyPdfVendor = 'signed_abstract' | 'dominion' | 'electionware' | 'hart';

export type IlCountyPdfEntry = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly date: string;
  readonly url: string;
  readonly vendor: IlCountyPdfVendor;
  /** True when the published document is a verified post-canvass official/final abstract. */
  readonly officialAbstract: boolean;
  readonly canvassNote: string;
};

/**
 * Verified text-layer official county abstracts and final post-canvass summary PDFs for Illinois
 * April 2023 and April 2025 consolidated elections.
 */
export const IL_OFFICIAL_COUNTY_PDFS: readonly IlCountyPdfEntry[] = Object.freeze([
  {
    slug: 'st-clair',
    county: 'St. Clair County',
    countyFips: '17163',
    date: '2025-04-01',
    url: 'https://www.stclaircountyil.gov/WebDocuments/Departments/CountyClerk/previousResults/2025%20Consolidated%20Election%20Abstract.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (18 and 25 April 2025)',
  },
  {
    slug: 'st-clair',
    county: 'St. Clair County',
    countyFips: '17163',
    date: '2023-04-04',
    url: 'https://www.stclaircountyil.gov/WebDocuments/Departments/CountyClerk/previousResults/2023%20Consolidated%20Election%20Abstract%204-4-23.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (25 April 2023)',
  },
  {
    slug: 'clinton',
    county: 'Clinton County',
    countyFips: '17027',
    date: '2025-04-01',
    url: 'https://clintonco.illinois.gov/wp-content/uploads/Clinton-CONSOLIDATED-ELECTION-04-01-2025-Abstract.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract (22 April 2025)',
  },
  {
    slug: 'wayne',
    county: 'Wayne County',
    countyFips: '17191',
    date: '2025-04-01',
    url: 'https://waynecountyil.gov/wp-content/uploads/2025/07/Wayne-CONSOLIDATED-ELECTION-04-01-2025-Updated-with-Crossovers-2.pdf',
    vendor: 'signed_abstract',
    officialAbstract: true,
    canvassNote: 'Signed abstract with crossovers (16 April 2025)',
  },
  {
    slug: 'bond',
    county: 'Bond County',
    countyFips: '17005',
    date: '2025-04-01',
    url: 'https://bondcountyil.gov/wp-content/uploads/2025_apr_01_il_bond_Summary.pdf',
    vendor: 'dominion',
    officialAbstract: true,
    canvassNote: 'Dominion final summary (15 April 2025)',
  },
  {
    slug: 'montgomery',
    county: 'Montgomery County',
    countyFips: '17135',
    date: '2025-04-01',
    url: 'https://montgomerycountyil.gov/wp-content/uploads/25ConsolidatedSummaryOfficial.pdf',
    vendor: 'dominion',
    officialAbstract: true,
    canvassNote: 'Dominion official summary (15 April 2025)',
  },
  {
    slug: 'montgomery',
    county: 'Montgomery County',
    countyFips: '17135',
    date: '2023-04-04',
    url: 'https://montgomerycountyil.gov/wp-content/uploads/2023ConsolidatedSummaryReport.pdf',
    vendor: 'dominion',
    officialAbstract: true,
    canvassNote: 'Dominion final summary (19 April 2023)',
  },
  {
    slug: 'menard',
    county: 'Menard County',
    countyFips: '17129',
    date: '2025-04-01',
    url: 'https://menardcountyil.gov/index.php/download_file/view/3036/1',
    vendor: 'electionware',
    officialAbstract: true,
    canvassNote: 'ES&S official summary (April 2025)',
  },
  {
    slug: 'fulton',
    county: 'Fulton County',
    countyFips: '17057',
    date: '2025-04-01',
    url: 'https://fultoncountyilelections.gov/wp-content/uploads/2025/04/2025-Consolidated-OFFICIAL-results.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (15 April 2025)',
  },
  {
    slug: 'fulton',
    county: 'Fulton County',
    countyFips: '17057',
    date: '2023-04-04',
    url: 'https://fultoncountyilelections.gov/wp-content/uploads/2023/04/Cumulative-Results-4-18-2023-11-56-40-AM.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (18 April 2023)',
  },
  {
    slug: 'jasper',
    county: 'Jasper County',
    countyFips: '17079',
    date: '2025-04-01',
    url: 'https://jaspercountyillinois.gov/wp-content/uploads/2025/04/Official-Cumulative-Results-Consolidated-Election-2025.pdf',
    vendor: 'hart',
    officialAbstract: true,
    canvassNote: 'Hart cumulative official results (22 April 2025)',
  },
]);

/** County hosts explicitly excluded from text-layer PDF ingestion and why. */
export const EXCLUDED_IL_COUNTY_PDF_HOSTS: Readonly<Record<string, string>> = Object.freeze({
  'hancockcounty-il.gov': 'election_night_pdf_use_electionstats_feed',
  'fordcounty.illinois.gov': 'refuses_automated_requests',
  'mcg.mcdonough.il.us': 'printed_inside_mail_ballot_window',
});

const ENTRY_BY_URL: ReadonlyMap<string, IlCountyPdfEntry> = new Map(
  IL_OFFICIAL_COUNTY_PDFS.map((entry) => [entry.url, entry]),
);

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(IL_OFFICIAL_COUNTY_PDFS.map((entry) => entry.date))].sort(),
);

/** Returns all verified Illinois official county abstract PDF entries for an election date. */
export function ilCountyPdfEntriesForDate(date: string): readonly IlCountyPdfEntry[] {
  return IL_OFFICIAL_COUNTY_PDFS.filter((entry) => entry.date === date);
}

/** Validates that a PDF URL belongs to the verified Illinois text-layer registry and is not excluded. */
export function assertAllowedIlCountyPdfUrl(url: string): IlCountyPdfEntry {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, `invalid Illinois county PDF URL: ${url}`);
  }
  const excludedReason = EXCLUDED_IL_COUNTY_PDF_HOSTS[parsed.hostname.toLowerCase()];
  if (excludedReason !== undefined) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `excluded Illinois county PDF host (${excludedReason}): ${parsed.hostname}`,
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new ResultsFormatError(SOURCE_ID, `Illinois county PDF URL must use https: ${url}`);
  }
  const entry = ENTRY_BY_URL.get(url);
  if (entry === undefined) {
    throw new ResultsFormatError(SOURCE_ID, `unregistered Illinois county PDF URL: ${url}`);
  }
  return entry;
}

/** Resolves a verified Illinois county PDF entry from a stored export's URL or FIPS-prefixed key. */
export function ilCountyPdfEntryFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
): IlCountyPdfEntry | null {
  const byUrl = ENTRY_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips === undefined) return null;
  return (
    IL_OFFICIAL_COUNTY_PDFS.find(
      (entry) => entry.countyFips === fips && entry.date === stored.date,
    ) ?? null
  );
}

/** Parses one verified Illinois county abstract PDF into `CountyCanvassParseResult`. */
export async function parseIlCountyAbstractPdf(
  raw: Uint8Array,
  entry: Pick<IlCountyPdfEntry, 'county' | 'date'>,
): Promise<CountyCanvassParseResult> {
  const year = entry.date.slice(0, 4);
  return parseCountyCanvassPdf(raw, {
    sourceId: SOURCE_ID,
    jurisdictionText: entry.county,
    electionLabel: `${year} Consolidated Election`,
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });
}

export const ilCountyPdfResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return ilCountyPdfEntriesForDate(date).map((entry) => entry.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = ilCountyPdfEntriesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      try {
        const stored = await downloadExport(ctx, ilCountyPdfResults, {
          date,
          url: entry.url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.pdf`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = assertAllowedIlCountyPdfUrl(stored.url);
    const parsed = await parseIlCountyAbstractPdf(raw, entry);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const parsed = await parseIlCountyAbstractPdf(raw, { county: 'St. Clair County', date });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const entry = assertAllowedIlCountyPdfUrl(stored.url);
      const parsed = await parseIlCountyAbstractPdf(raw, entry);
      if (parsed.tallies.length === 0 || !parsed.certification.accepted) {
        return false;
      }
      return parsed.certification.certified || entry.officialAbstract;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = ilCountyPdfResults;
