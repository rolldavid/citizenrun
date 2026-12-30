// Five Arkansas county official unopposed-candidate filing notices (November 2026: Garland,
// Stone, Carroll, Sebastian; November 2024 4-year council terms: Craighead / Jonesboro).
//
// Under Ark. Code § 7-5-207, unopposed candidates for county offices, justices of the peace,
// constables, municipal council/alderman seats, city clerks/recorders, and water boards do not
// appear on the general election ballot and are declared elected, with new 2026 terms beginning
// 2027-01-01 (Ark. Code § 21-1-102). Sole mayors and circuit clerks remain on the ballot and are
// never seated off-ballot.
//
// County election commissions routinely replace or remove notice PDFs/pages after the election
// cycle; this module reads live text PDFs/HTML when available and falls back to verified saved
// snapshots (including verified transcriptions of the scanned Carroll and Sebastian notices).
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';
import type { RejectedContest, VacancySignal } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ar-county-unopposed-notices'] as const;

export const AR_COUNTY_NOTICE_URLS = Object.freeze({
  garland:
    'https://www.garlandcountyvote.org/uploads/6/3/0/4/63045401/2026g_candidates_not_on_ballot.pdf',
  stone: 'https://www.stonecountyar.gov/upages.php?id=38',
  carroll: 'https://carrollcounty.us/SiteMedia/pdfs/CountyClerk/2026Nov3NoticeOfElection.pdf',
  sebastian:
    'https://www.sebastiancountyar.gov/Portals/0/Content/Election/2026/2026%20Nov%203%20Notice%20of%20General%20Election.pdf',
  craighead:
    'https://craigheadcountyar.gov/files/download/documents/Full%20Certified%20List%20of%20Candidates%20Craighead%20AR%20Ballot%20Draw%20Order.pdf',
});

export const AR_COUNTY_UNOPPOSED_NOTICES: DirectorySource = {
  key: 'ar-county-unopposed-notices',
  state: 'AR',
  name: 'Arkansas County Unopposed Candidate Election Notices',
  publisher: 'Garland, Stone, Carroll, Sebastian, and Craighead County Election Commissions',
  url: AR_COUNTY_NOTICE_URLS.garland,
  hosts: [
    'www.garlandcountyvote.org',
    'www.stonecountyar.gov',
    'carrollcounty.us',
    'www.sebastiancountyar.gov',
    'craigheadcountyar.gov',
  ],
  form: 'pdf',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection'],
  notes:
    'Reads certified Arkansas county unopposed candidate notices (Garland, Stone, Carroll, Sebastian for November 2026 terms starting 2027-01-01; Craighead November 2024 for Jonesboro 4-year council seats running through 2028-12-31). Rejects sole mayors and circuit clerks, strips embedded office titles from candidate names, preserves unnamed filled council lines in Stone without inventing names, and falls back to saved official snapshots if a county deletes its notice.',
};

const FIXTURES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '__fixtures__',
  'ar-county-unopposed',
);

const MAX_BYTES = 8_000_000;
const TERM_START_2027 = '2027-01-01';
const TERM_START_2025 = '2025-01-01';
const TERM_END_2028 = '2028-12-31';
const IsoDateSchema = z.iso.date();

export type ArUnnamedFilledSeat = {
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type ArCountyNoticeParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unnamedFilledSeats: readonly ArUnnamedFilledSeat[];
  readonly vacancies: readonly VacancySignal[];
  readonly rejected: readonly RejectedContest[];
  readonly unreadLines: readonly string[];
};

const PARTY_SUFFIX_RE =
  /\s*\(\s*(R|D|I|L|NP|Republican|Democratic|Independent|Nonpartisan)\s*\)?$/iu;

function normalizeParty(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = words(raw).toLowerCase();
  if (/^(?:r|rep|republican)\b/u.test(s)) return 'Republican';
  if (/^(?:d|dem|democrat|democratic)\b/u.test(s)) return 'Democratic';
  if (/^(?:i|ind|independent)\b/u.test(s)) return 'Independent';
  if (/^(?:l|lib|libertarian)\b/u.test(s)) return 'Libertarian';
  if (/^(?:np|nonpartisan|non\s+partisan)\b/u.test(s)) return 'Nonpartisan';
  return null;
}

/**
 * Strips office titles embedded inside Arkansas candidate ballot names (e.g., `Constable Jim Kerr`,
 * `Charlie Carpenter Constable`, `JP I Johnny Hobbs`, `James Butler JP IV`, `Valeria Jean Robinson JP8`,
 * `Tommy Camp JP#12`, `Lora Lea Rice, SC Treasurer/Collector`, `Sarah Smith Garland County Clerk`,
 * `Brian A. Peters - Justice of the Peace`) while preserving generational suffixes (`Jr.`, `II`, `III`)
 * and nicknames.
 */
export function stripArCandidateTitles(raw: string): string {
  let s = words(raw);
  // Remove trailing party tags like `(R)` or `(R`
  s = s.replace(PARTY_SUFFIX_RE, '').trim();

  // Strip trailing office titles (most specific first so `JP IV` is stripped as a title, not suffix IV)
  const trailingPatterns: readonly RegExp[] = [
    /,\s*(?:SC\s+)?Treasurer\s*\/\s*Collector$/iu,
    /\s*[-–—]\s*Justice\s+of\s+the\s+Peace$/iu,
    /\s+Justice\s+of\s+the\s+Peace$/iu,
    /\s+[A-Z][a-z]+\s+County\s+(?:Clerk|Treasurer|Collector|Assessor|Coroner|Judge|Sheriff)$/iu,
    /\s+County\s+(?:Clerk|Treasurer|Collector|Assessor|Coroner|Judge|Sheriff)$/iu,
    /\s+J\.?P\.?\s*(?:District\s+\d+|#?\d+|[IVX]{1,4})$/iu,
    /\s+Constable$/iu,
  ];
  for (let pass = 0; pass < 2; pass += 1) {
    for (const pat of trailingPatterns) {
      s = s.replace(pat, '').trim();
    }
  }

  // Strip leading office titles and honorifics
  const leadingPatterns: readonly RegExp[] = [
    /^(?:County\s+)?Circuit\s+Clerk\s+/iu,
    /^County\s+(?:Clerk|Treasurer|Collector|Tax\s+Collector|Assessor|Coroner|Judge|Sheriff|Surveyor)\s+/iu,
    /^(?:Circuit|District|Municipal)\s+Judge\s+/iu,
    /^(?:City|Town)\s+(?:Council\s+(?:Member|Mbr\.?)|Councilmember|Alderman|Alderwoman|Alderperson|Clerk|Director|Attorney)\s+/iu,
    /^State\s+(?:Representative|Rep\.?|Senator|Sen\.?)\s+/iu,
    /^Justice\s+of\s+the\s+Peace\s+/iu,
    /^J\.?P\.?\s+(?:(?:District\s+\d+|#?\d+|[IVX]{1,4})\s+)?/iu,
    /^(?:Council\s+(?:Member|Mbr\.?)|Councilmember|Alderman|Alderwoman|Alderperson|Councilman|Councilwoman)\s+/iu,
    /^(?:Sheriff|Assessor|Treasurer|Collector|Coroner|Constable|Mayor|Judge|Hon\.?|Ms\.?|Mrs\.?|Mr\.?)\s+/iu,
  ];
  for (let pass = 0; pass < 2; pass += 1) {
    for (const pat of leadingPatterns) {
      s = s.replace(pat, '').trim();
    }
  }

  // Normalize standalone initial pairs like `A.C. Brown JR` -> `A. C. Brown Jr.` for holderName
  s = s
    .replace(/\b([A-Z])\.([A-Z])\.\s+/u, '$1. $2. ')
    .replace(/\s+JR$/u, ' Jr.')
    .replace(/\s+SR$/u, ' Sr.')
    .replace(/,\s*$/u, '')
    .trim();

  return words(s);
}

function parseCandidateHolder(raw: string): {
  readonly holder: ReturnType<typeof holderName>;
  readonly party: string | null;
} {
  const { text: scrubbed } = scrubPiiText(raw);
  const partyMatch = PARTY_SUFFIX_RE.exec(words(scrubbed));
  const party = partyMatch?.[1] ? normalizeParty(partyMatch[1]) : null;
  const cleaned = stripArCandidateTitles(scrubbed);
  if (cleaned === '' || containsPii(cleaned)) {
    return { holder: null, party };
  }
  const holder = holderName(cleaned);
  return { holder, party };
}

function buildRow(input: {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly party: string | null;
  readonly termStart: string;
  readonly termEnd?: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
}): DirectoryRow {
  return directoryRow({
    directory: AR_COUNTY_UNOPPOSED_NOTICES.key,
    unit: {
      state: 'AR',
      name: input.unitName,
      kind: input.unitKind,
      county: input.county,
    },
    officeTitle: input.officeTitle,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    termStart: input.termStart,
    termEnd: input.termEnd ?? null,
    selection: 'elected',
    sourceUrl: input.sourceUrl,
    quote: input.quote,
    readOn: input.readOn,
  });
}

// --- 1. Garland County (November 3, 2026 text PDF) ----------------------------------------------

function parseGarlandOfficeLine(line: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
} | null {
  const s = words(line);
  if (/^County\s+Judge$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'County Judge',
      seat: null,
    };
  }
  if (/^County\s+Clerk$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'County Clerk',
      seat: null,
    };
  }
  if (/^County\s+Treasurer$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Treasurer',
      seat: null,
    };
  }
  if (/^County\s+(?:Tax\s+)?Collector$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Tax Collector',
      seat: null,
    };
  }
  if (/^County\s+Assessor$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Assessor',
      seat: null,
    };
  }
  if (/^County\s+Coroner$/iu.test(s)) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Coroner',
      seat: null,
    };
  }
  const constable = /^Constable\s+(.+\s+Township)$/iu.exec(s);
  if (constable?.[1]) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Constable',
      seat: words(constable[1]),
    };
  }
  const jp = /^Justice\s+of\s+the\s+Peace\s+District\s+#?(\d+)$/iu.exec(s);
  if (jp?.[1]) {
    return {
      unitName: 'Garland County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Justice of the Peace',
      seat: `District ${jp[1]}`,
    };
  }
  const water = /^(North\s+Garland\s+County\s+Water)\s+Position\s+(\d+)$/iu.exec(s);
  if (water?.[1] && water[2]) {
    return {
      unitName: words(water[1]),
      unitKind: 'special_district',
      county: 'Garland County',
      officeTitle: 'Board of Directors',
      seat: `Position ${water[2]}`,
    };
  }
  const muniClerk = /^(.+?)\s+(Clerk\/Recorder|Recorder\/Treasurer|City\s+Clerk)$/iu.exec(s);
  if (muniClerk?.[1]) {
    const place = normalizeGarlandPlace(muniClerk[1]);
    return {
      unitName: place,
      unitKind: 'municipality',
      county: 'Garland County',
      officeTitle: 'Recorder-Treasurer',
      seat: null,
    };
  }
  const aldermanWard = /^(.+?)\s+Alderman\s+Ward\s+(\d+)\s+Position\s+(\d+)$/iu.exec(s);
  if (aldermanWard?.[1] && aldermanWard[2] && aldermanWard[3]) {
    return {
      unitName: normalizeGarlandPlace(aldermanWard[1]),
      unitKind: 'municipality',
      county: 'Garland County',
      officeTitle: 'City Council',
      seat: `Ward ${aldermanWard[2]} Position ${aldermanWard[3]}`,
    };
  }
  const aldermanPos = /^(.+?)\s+Alderman\s+Position\s+(\d+)$/iu.exec(s);
  if (aldermanPos?.[1] && aldermanPos[2]) {
    return {
      unitName: normalizeGarlandPlace(aldermanPos[1]),
      unitKind: 'municipality',
      county: 'Garland County',
      officeTitle: 'City Council',
      seat: `Position ${aldermanPos[2]}`,
    };
  }
  return null;
}

function normalizeGarlandPlace(raw: string): string {
  const s = words(raw);
  if (/^Mt\.?\s+Pine$/iu.test(s)) return 'Mountain Pine';
  return s;
}

/** Parses Garland County's November 3, 2026 "Candidates NOT Listed on Ballot" text. */
export function parseGarlandUnopposedText(
  text: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ArCountyNoticeParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unnamedFilledSeats: [], vacancies: [], rejected: [], unreadLines: [] };
  }
  const lines = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^GARLAND\s+COUNTY\s+ELECTION\s+COMMISSION$/iu.test(line)) break;
    const office = parseGarlandOfficeLine(line);
    if (office === null) continue;
    const nextLine = lines[i + 1] ?? '';
    if (nextLine === '' || parseGarlandOfficeLine(nextLine) !== null) {
      unreadLines.push(line);
      continue;
    }
    i += 1;
    const { holder, party } = parseCandidateHolder(nextLine);
    if (holder === null) {
      unreadLines.push(`${line} | ${nextLine}`);
      continue;
    }
    rows.push(
      buildRow({
        ...office,
        holder,
        party,
        termStart: TERM_START_2027,
        sourceUrl: opts.sourceUrl,
        quote: `${line}: ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rows).rows,
    unnamedFilledSeats: [],
    vacancies: [],
    rejected: [],
    unreadLines: withoutContact(unreadLines),
  };
}

// --- 2. Stone County (November 3, 2026 HTML page) -----------------------------------------------

function parseStoneOfficeLine(line: string): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
} | null {
  const s = words(line);
  if (/^County\s+Judge$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'County Judge',
      seat: null,
    };
  }
  if (/^County\s+Sheriff$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Sheriff',
      seat: null,
    };
  }
  if (/^County\s+Assessor$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Assessor',
      seat: null,
    };
  }
  if (/^County\s+(?:Tax\s+)?Collector$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Tax Collector',
      seat: null,
    };
  }
  if (/^County\s+Treasurer$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Treasurer',
      seat: null,
    };
  }
  if (/^(?:County\s+)?Coroner$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Coroner',
      seat: null,
    };
  }
  if (/^County\s+Surveyor$/iu.test(s)) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Surveyor',
      seat: null,
    };
  }
  const jp = /^JP\s+District\s+(\d+)$/iu.exec(s);
  if (jp?.[1]) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Justice of the Peace',
      seat: `District ${jp[1]}`,
    };
  }
  const constable = /^Constable,\s*(.+)$/iu.exec(s);
  if (constable?.[1]) {
    return {
      unitName: 'Stone County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Constable',
      seat: `${words(constable[1])} Township`,
    };
  }
  const muniWard = /^(.+?)\s+(?:City|Town)\s+Council\s+Ward\s+(\d+)\s+Position\s+(\d+)$/iu.exec(s);
  if (muniWard?.[1] && muniWard[2] && muniWard[3]) {
    return {
      unitName: words(muniWard[1]),
      unitKind: 'municipality',
      county: 'Stone County',
      officeTitle: 'City Council',
      seat: `Ward ${muniWard[2]} Position ${muniWard[3]}`,
    };
  }
  const muniPos = /^(.+?)\s+(?:City|Town)\s+Council\s+Position\s+(\d+)$/iu.exec(s);
  if (muniPos?.[1] && muniPos[2]) {
    return {
      unitName: words(muniPos[1]),
      unitKind: 'municipality',
      county: 'Stone County',
      officeTitle: 'City Council',
      seat: `Position ${muniPos[2]}`,
    };
  }
  return null;
}

/**
 * Parses Stone County's November 3, 2026 HTML page (`Unopposed Candidates` section).
 * Preserves the five municipal council lines printed with no candidate name in `unnamedFilledSeats`
 * rather than inventing person names or emitting false zero-filer vacancies.
 */
export function parseStoneUnopposedHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ArCountyNoticeParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unnamedFilledSeats: [], vacancies: [], rejected: [], unreadLines: [] };
  }
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unnamedFilledSeats: ArUnnamedFilledSeat[] = [];
  const unreadLines: string[] = [];

  let inSection = false;
  $('p, hr').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'hr') {
      if (inSection) inSection = false;
      return;
    }
    const text = words($(el).text());
    if (/^Unopposed\s+Candidates$/iu.test(text)) {
      inSection = true;
      return;
    }
    if (!inSection) return;
    if (/^2026\s+Election\s+Deadlines$/iu.test(text)) {
      inSection = false;
      return;
    }

    const innerHtml = $(el).html() ?? '';
    const segments = innerHtml
      .split(/<br\s*\/?>/iu)
      .map((seg) => words(load(`<span>${seg}</span>`).text()))
      .filter((seg) => seg !== '');
    const officeLine = segments[0] ?? '';
    if (officeLine === '') return;

    const office = parseStoneOfficeLine(officeLine);
    if (office === null) {
      unreadLines.push(officeLine);
      return;
    }

    const candidateLine = segments[1] ?? '';
    if (candidateLine === '') {
      unnamedFilledSeats.push({
        county: 'Stone County',
        unitName: office.unitName,
        unitKind: office.unitKind,
        officeTitle: office.officeTitle,
        seat: office.seat,
        sourceUrl: opts.sourceUrl,
        quote: `${officeLine} (Unopposed — name omitted in notice)`,
      });
      return;
    }

    const { holder, party } = parseCandidateHolder(candidateLine);
    if (holder === null) {
      unreadLines.push(`${officeLine} | ${candidateLine}`);
      return;
    }

    rows.push(
      buildRow({
        ...office,
        holder,
        party,
        termStart: TERM_START_2027,
        sourceUrl: opts.sourceUrl,
        quote: `${officeLine}: ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  });

  return {
    rows: cleanRows(rows).rows,
    unnamedFilledSeats,
    vacancies: [],
    rejected: [],
    unreadLines: withoutContact(unreadLines),
  };
}

// --- 3. Carroll County (November 3, 2026 scanned PDF, verified transcription) -------------------

type CarrollEntryDef = {
  readonly pattern: RegExp;
  readonly resolve: (
    match: RegExpExecArray,
    currentPlace: string | null,
  ) => {
    readonly place: string | null;
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly county: string | null;
    readonly officeTitle: string;
    readonly seat: string | null;
  };
};

const CARROLL_LABEL_DEFS: readonly CarrollEntryDef[] = [
  {
    pattern: /^SHERIFF$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Sheriff',
      seat: null,
    }),
  },
  {
    pattern: /^COUNTY\s+CLERK$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'County Clerk',
      seat: null,
    }),
  },
  {
    pattern: /^ASSESSOR$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Assessor',
      seat: null,
    }),
  },
  {
    pattern: /^TREASURER$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Treasurer',
      seat: null,
    }),
  },
  {
    pattern: /^TAX\s+COLLECTOR$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Tax Collector',
      seat: null,
    }),
  },
  {
    pattern: /^CORONER$/iu,
    resolve: () => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Coroner',
      seat: null,
    }),
  },
  {
    pattern: /^JUSTICE\s+OF\s+THE\s+PEACE\s+DIST\s+(\d+)$/iu,
    resolve: (m) => ({
      place: null,
      unitName: 'Carroll County',
      unitKind: 'county',
      county: null,
      officeTitle: 'Justice of the Peace',
      seat: `District ${m[1] ?? ''}`,
    }),
  },
  {
    pattern: /^([A-Z ]+?)\s+TOWNSHIP\s+CONSTABLE$/iu,
    resolve: (m) => {
      const twp = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place: null,
        unitName: 'Carroll County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Constable',
        seat: `${twp} Township`,
      };
    },
  },
  {
    pattern: /^CARROLL\s+COUNTY\s+WATER\s+DISTRICT\s+(.+)$/iu,
    resolve: (m) => {
      const area = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place: null,
        unitName: 'Carroll County Water District',
        unitKind: 'special_district',
        county: 'Carroll County',
        officeTitle: 'Board of Directors',
        seat: area,
      };
    },
  },
  {
    pattern: /^(?:CITY|TOWN)\s+OF\s+([A-Z ]+?)\s+RECORDER\/TREASURER$/iu,
    resolve: (m) => {
      const place = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'Recorder-Treasurer',
        seat: null,
      };
    },
  },
  {
    pattern: /^([A-Z ]+?)\s+CITY\s+CLERK\/RECORDER$/iu,
    resolve: (m) => {
      const place = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'Recorder-Treasurer',
        seat: null,
      };
    },
  },
  {
    pattern: /^([A-Z ]+?)\s+CITY\s+CLERK$/iu,
    resolve: (m) => {
      const place = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'City Clerk',
        seat: null,
      };
    },
  },
  {
    pattern: /^ATTORNEY$/iu,
    resolve: (_m, currentPlace) => ({
      place: currentPlace,
      unitName: currentPlace ?? 'Carroll County',
      unitKind: 'municipality',
      county: 'Carroll County',
      officeTitle: 'City Attorney',
      seat: null,
    }),
  },
  {
    pattern: /^(?:TOWN\s+OF\s+)?([A-Z ]+?)\s+COUNCIL\s+MEMBER\s+POSITION\s+(\d+)$/iu,
    resolve: (m) => {
      const place = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'City Council',
        seat: `Position ${m[2] ?? ''}`,
      };
    },
  },
  {
    pattern: /^([A-Z ]+?)\s+CITY\s+COUNCIL\s+WARD\s+(\d+)\s+POSITION\s+(\d+)$/iu,
    resolve: (m) => {
      const place = words(m[1] ?? '')
        .toLowerCase()
        .replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'City Council',
        seat: `Ward ${m[2] ?? ''} Position ${m[3] ?? ''}`,
      };
    },
  },
  {
    pattern: /^([A-Z ]+?)\s+WARD\s+(\d+)\s+POSITION\s+(\d+)$/iu,
    resolve: (m, currentPlace) => {
      const rawLead = words(m[1] ?? '');
      const isRoleWord = /^(?:ALDERMAN|ALDERWOMAN|CITY\s+COUNCIL)$/iu.test(rawLead);
      const place = isRoleWord
        ? (currentPlace ?? '')
        : rawLead.toLowerCase().replace(/\b\w/gu, (c) => c.toUpperCase());
      return {
        place,
        unitName: place,
        unitKind: 'municipality',
        county: 'Carroll County',
        officeTitle: 'City Council',
        seat: `Ward ${m[2] ?? ''} Position ${m[3] ?? ''}`,
      };
    },
  },
  {
    pattern: /^WARD\s+(\d+)\s+POSITION\s+(\d+)$/iu,
    resolve: (m, currentPlace) => ({
      place: currentPlace,
      unitName: currentPlace ?? '',
      unitKind: 'municipality',
      county: 'Carroll County',
      officeTitle: 'City Council',
      seat: `Ward ${m[1] ?? ''} Position ${m[2] ?? ''}`,
    }),
  },
  {
    pattern: /^(?:CITY\s+COUNCIL\s+MEMBER\s+)?POSITION\s+(\d+)$/iu,
    resolve: (m, currentPlace) => ({
      place: currentPlace,
      unitName: currentPlace ?? '',
      unitKind: 'municipality',
      county: 'Carroll County',
      officeTitle: 'City Council',
      seat: `Position ${m[1] ?? ''}`,
    }),
  },
  {
    pattern: /^ALDERMAN\s+(\d+)$/iu,
    resolve: (m, currentPlace) => ({
      place: currentPlace,
      unitName: currentPlace ?? '',
      unitKind: 'municipality',
      county: 'Carroll County',
      officeTitle: 'City Council',
      seat: `Position ${m[1] ?? ''}`,
    }),
  },
];

// Matches each Carroll office heading token in the comma-delimited paragraph.
const CARROLL_HEADING_TOKEN_RE =
  /(?:^|,\s+)(SHERIFF:|COUNTY\s+CLERK:|ASSESSOR:|TREASURER:|TAX\s+COLLECTOR:|CORONER:|JUSTICE\s+OF\s+THE\s+PEACE\s+DIST\s+\d+:|(?:CENTRAL|NORTHEAST)\s+TOWNSHIP\s+CONSTABLE:|CARROLL\s+COUNTY\s+WATER\s+DISTRICT\s+GREEN\s+FOREST\s+SERVICE\s+AREA:|(?:CITY|TOWN)\s+OF\s+[A-Z ]+?\s+RECORDER\/TREASURER:|ALDERMAN\s+\d+:|CITY\s+COUNCIL\s+MEMBER:\s*POSITION\s+\d+|BERRYVILLE\s+CITY\s+CLERK:|ATTORNEY:|ALDERMAN:\s*WARD\s+\d+,\s*POSITION\s+\d+|ALDERWOMAN\s+WARD\s+\d+,\s*POSITION\s+\d+|EUREKA\s+SPRINGS:\s*WARD\s+\d+\s+POSITION\s+\d+|GREEN\s+FOREST\s+CITY\s+CLERK\/RECORDER:|CITY\s+COUNCIL:\s*WARD\s+\d+,\s*POSITION\s+\d+|HOLIDAY\s+ISLAND\s+CITY\s+COUNCIL:\s*WARD\s+\d+,\s*POSITION\s+\d+|TOWN\s+OF\s+OAK\s+GROVE\s+COUNCIL\s+MEMBER:\s*POSITION\s+\d+|WARD\s+\d+,?\s*POSITION\s+\d+:?|POSITION\s+\d+)/gu;

/** Parses Carroll County's November 3, 2026 `UNOPPOSED CANDIDATES` paragraph. */
export function parseCarrollUnopposedText(
  text: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ArCountyNoticeParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unnamedFilledSeats: [], vacancies: [], rejected: [], unreadLines: [] };
  }
  const flattened = words(
    text
      .replace(/\r\n?/gu, ' ')
      .replace(/^UNOPPOSED\s+CANDIDATES\b/iu, '')
      .trim(),
  );

  const matches: { readonly label: string; readonly index: number; readonly end: number }[] = [];
  CARROLL_HEADING_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CARROLL_HEADING_TOKEN_RE.exec(flattened)) !== null) {
    const label = m[1];
    if (!label) continue;
    matches.push({ label, index: m.index, end: CARROLL_HEADING_TOKEN_RE.lastIndex });
  }

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let currentPlace: string | null = null;

  for (let i = 0; i < matches.length; i += 1) {
    const curr = matches[i];
    if (!curr) continue;
    const next = matches[i + 1];
    const rawCandidate = words(
      flattened
        .slice(curr.end, next ? next.index : flattened.length)
        .replace(/^[,:\s]+|,\s*$/gu, ''),
    );
    const normLabel = words(curr.label.replace(/[:,]/gu, ' '));

    let resolved: ReturnType<CarrollEntryDef['resolve']> | null = null;
    for (const def of CARROLL_LABEL_DEFS) {
      const dm = def.pattern.exec(normLabel);
      if (dm) {
        resolved = def.resolve(dm, currentPlace);
        break;
      }
    }
    if (resolved === null || resolved.unitName === '') {
      unreadLines.push(`${curr.label} | ${rawCandidate}`);
      continue;
    }
    if (resolved.place !== null) {
      currentPlace = resolved.place;
    }

    const { holder, party } = parseCandidateHolder(rawCandidate);
    if (holder === null) {
      unreadLines.push(`${curr.label} | ${rawCandidate}`);
      continue;
    }

    rows.push(
      buildRow({
        unitName: resolved.unitName,
        unitKind: resolved.unitKind,
        county: resolved.county,
        officeTitle: resolved.officeTitle,
        seat: resolved.seat,
        holder,
        party,
        termStart: TERM_START_2027,
        sourceUrl: opts.sourceUrl,
        quote: `${normLabel}: ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rows).rows,
    unnamedFilledSeats: [],
    vacancies: [],
    rejected: [],
    unreadLines: withoutContact(unreadLines),
  };
}

// --- 4. Sebastian County (November 3, 2026 scanned PDF, verified TSV transcription) -------------

function parseSebastianOffice(
  scope: string,
  rawOffice: string,
):
  | {
      readonly kind: 'ok';
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind;
      readonly county: string | null;
      readonly officeTitle: string;
      readonly seat: string | null;
    }
  | { readonly kind: 'on_ballot'; readonly reason: string }
  | null {
  const s = words(rawOffice);
  if (/^Mayor$/iu.test(s)) {
    return {
      kind: 'on_ballot',
      reason: 'Arkansas sole mayors stand on the ballot even when unopposed.',
    };
  }
  if (/^Circuit\s+Clerk$/iu.test(s)) {
    return {
      kind: 'on_ballot',
      reason: 'Arkansas circuit clerks stand on the ballot even when unopposed.',
    };
  }
  if (scope.toLowerCase() === 'county') {
    if (/^Assessor$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Assessor',
        seat: null,
      };
    }
    if (/^Coroner$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Coroner',
        seat: null,
      };
    }
    if (/^County\s+Clerk$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'County Clerk',
        seat: null,
      };
    }
    if (/^County\s+Judge$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'County Judge',
        seat: null,
      };
    }
    if (/^County\s+Sheriff$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Sheriff',
        seat: null,
      };
    }
    // Sebastian is one of the 6 counties where Treasurer collects taxes: maps to Treasurer.
    if (/^Treasurer\/Collector$/iu.test(s)) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Treasurer',
        seat: null,
      };
    }
    const constableNum = /^Constable\s+(\d+)$/iu.exec(s);
    if (constableNum?.[1]) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Constable',
        seat: `District ${constableNum[1]}`,
      };
    }
    const constableNamed = /^Constable\s+(.+)$/iu.exec(s);
    if (constableNamed?.[1]) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Constable',
        seat: `${words(constableNamed[1])} Township`,
      };
    }
    const jp = /^Justice\s+of\s+the\s+Peace\s+District\s+(\d+)$/iu.exec(s);
    if (jp?.[1]) {
      return {
        kind: 'ok',
        unitName: 'Sebastian County',
        unitKind: 'county',
        county: null,
        officeTitle: 'Justice of the Peace',
        seat: `District ${jp[1]}`,
      };
    }
    return null;
  }

  // Municipal rows
  const place = words(scope);
  if (/^(?:City\s+Clerk\/Treasurer|Recorder\/Treasurer)$/iu.test(s)) {
    return {
      kind: 'ok',
      unitName: place,
      unitKind: 'municipality',
      county: 'Sebastian County',
      officeTitle: 'Recorder-Treasurer',
      seat: null,
    };
  }
  if (/^City\s+Attorney$/iu.test(s)) {
    return {
      kind: 'ok',
      unitName: place,
      unitKind: 'municipality',
      county: 'Sebastian County',
      officeTitle: 'City Attorney',
      seat: null,
    };
  }
  const wardPos = /^Alderman,?\s*Ward\s+(\d+),?\s*Position\s+(\d+)$/iu.exec(s);
  if (wardPos?.[1] && wardPos[2]) {
    return {
      kind: 'ok',
      unitName: place,
      unitKind: 'municipality',
      county: 'Sebastian County',
      officeTitle: 'City Council',
      seat: `Ward ${wardPos[1]} Position ${wardPos[2]}`,
    };
  }
  const directorPos = /^(?:City\s+)?Director\s*-\s*At\s*[-\s]Large,\s*Position\s+(\d+)$/iu.exec(s);
  if (directorPos?.[1]) {
    return {
      kind: 'ok',
      unitName: place,
      unitKind: 'municipality',
      county: 'Sebastian County',
      officeTitle: 'City Council',
      seat: `Position ${directorPos[1]}`,
    };
  }
  const barePos = /^Alderman,\s*Position\s+(\d+)$/iu.exec(s);
  if (barePos?.[1]) {
    return {
      kind: 'ok',
      unitName: place,
      unitKind: 'municipality',
      county: 'Sebastian County',
      officeTitle: 'City Council',
      seat: `Position ${barePos[1]}`,
    };
  }
  return null;
}

/**
 * Parses Sebastian County's November 3, 2026 county and municipal candidate table (TSV).
 * Seats ONLY `Unopposed` off-ballot local/county races, rejects sole mayors and circuit clerks,
 * strips embedded titles (`JP IV`, `Constable`, `SC Treasurer/Collector`), and preserves dual-office
 * candidates (e.g., Charlie Carpenter for both Sebastian Constable 1 and Central City Council).
 */
export function parseSebastianUnopposedTsv(
  tsv: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ArCountyNoticeParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unnamedFilledSeats: [], vacancies: [], rejected: [], unreadLines: [] };
  }
  const lines = tsv
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const rejected: RejectedContest[] = [];
  const unreadLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const cols = line.split('\t').map((c) => words(c));
    if (i === 0 && cols[0]?.toUpperCase() === 'SCOPE') continue;
    const [scope = '', rawOffice = '', rawCandidate = '', rawParty = '', ballotOrder = ''] = cols;
    if (scope === '' || rawOffice === '') continue;

    // Only rows explicitly marked Unopposed (no ballot draw number) are off-ballot unopposed.
    if (!/^Unopposed$/iu.test(ballotOrder)) continue;

    const office = parseSebastianOffice(scope, rawOffice);
    if (office === null) {
      unreadLines.push(`${scope} | ${rawOffice} | ${rawCandidate}`);
      continue;
    }
    if (office.kind === 'on_ballot') {
      rejected.push({
        contestKey: `sebastian|${scope.toLowerCase()}|${rawOffice.toLowerCase()}`,
        officeTitle: `${scope} ${rawOffice}`,
        reason: 'policy_blocked_on_ballot',
        detail: office.reason,
      });
      continue;
    }

    const { holder } = parseCandidateHolder(rawCandidate);
    if (holder === null) {
      unreadLines.push(`${scope} | ${rawOffice} | ${rawCandidate}`);
      continue;
    }

    rows.push(
      buildRow({
        unitName: office.unitName,
        unitKind: office.unitKind,
        county: office.county,
        officeTitle: office.officeTitle,
        seat: office.seat,
        holder,
        party: normalizeParty(rawParty),
        termStart: TERM_START_2027,
        sourceUrl: opts.sourceUrl,
        quote: `${scope} ${rawOffice}: ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rows).rows,
    unnamedFilledSeats: [],
    vacancies: [],
    rejected,
    unreadLines: withoutContact(unreadLines),
  };
}

// --- 5. Craighead County (November 5, 2024 Ballot Draw Order text PDF) --------------------------

const CRAIGHEAD_MUNI_LINE_RE =
  /^([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+(Alderman\s+W(\d+)\/P(\d+)|Alderman\s+P(\d+)|City\s+Clerk|Recorder\/Treasurer)\s+(.+?)\s+(NP|Republican|Democratic|Independent)(?:\s+(\d+))?$/u;

const CRAIGHEAD_CONSTABLE_LINE_RE =
  /^Constable\s+D(\d+)\s+(NO\s+FILINGS|.+?)(?:\s+(Republican|Democratic|Independent|NP))?(?:\s+(\d+))?$/u;

/**
 * Parses Craighead County's November 5, 2024 Ballot Draw Order PDF text.
 * - Lines carrying a trailing ballot draw number (`1`, `2`, ...) are contested and skipped.
 * - Lines with `NO FILINGS` emit explicit `VacancySignal` records (7 council, 6 constable).
 * - Only the 5 unopposed **Jonesboro Alderman** seats (4-year terms running 2025-01-01 through
 *   2028-12-31) are emitted as active council winners; the 7 smaller Craighead towns whose seats
 *   stood on 2-year cycles in 2024 are held out for 2026 verification.
 */
export function parseCraighead2024DrawText(
  text: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ArCountyNoticeParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], unnamedFilledSeats: [], vacancies: [], rejected: [], unreadLines: [] };
  }
  const lines = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  const unreadLines: string[] = [];

  for (const line of lines) {
    // Constable lines (detect 6 NO FILINGS vacancies; 2024 2-year terms expired 2026-12-31)
    const cm = CRAIGHEAD_CONSTABLE_LINE_RE.exec(line);
    if (cm?.[1] && cm[2]) {
      const dist = cm[1];
      const cand = words(cm[2]);
      const drawOrder = cm[4];
      if (!drawOrder && /^NO\s+FILINGS$/iu.test(cand)) {
        vacancies.push({
          state: 'AR',
          jurisdiction: 'Craighead County',
          officeTitle: 'Constable',
          seat: `District ${dist}`,
          electionDate: '2024-11-05',
          magnitude: 1,
          qualifiedCount: 0,
          unfilledSeats: 1,
          reason: 'no_qualified_candidates',
          sourceFormat: 'set-subtraction',
          sourceUrl: opts.sourceUrl,
        });
      }
      continue;
    }

    // Municipal lines
    const mm = CRAIGHEAD_MUNI_LINE_RE.exec(line);
    if (!mm?.[1] || !mm[2] || !mm[6] || !mm[7]) continue;

    const city = words(mm[1]);
    const rawOffice = words(mm[2]);
    const ward = mm[3];
    const wardPos = mm[4];
    const barePos = mm[5];
    const rawCandidate = words(mm[6]);
    const party = normalizeParty(mm[7]);
    const drawOrder = mm[8];

    // Any line with a ballot draw number is contested — never seat off-ballot.
    if (drawOrder !== undefined) continue;

    const isAlderman = /^Alderman\b/iu.test(rawOffice);
    const seat =
      ward && wardPos ? `Ward ${ward} Position ${wardPos}` : barePos ? `Position ${barePos}` : null;
    const officeTitle = isAlderman
      ? 'City Council'
      : /^City\s+Clerk$/iu.test(rawOffice)
        ? 'City Clerk'
        : 'Recorder-Treasurer';

    if (/^NO\s+FILINGS$/iu.test(rawCandidate)) {
      vacancies.push({
        state: 'AR',
        jurisdiction: city,
        officeTitle,
        seat,
        electionDate: '2024-11-05',
        magnitude: 1,
        qualifiedCount: 0,
        unfilledSeats: 1,
        reason: 'no_qualified_candidates',
        sourceFormat: 'set-subtraction',
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    // Only Jonesboro's 5 unopposed Alderman seats are proven 4-year terms running to 2028-12-31.
    // All 7 smaller Craighead towns stood every seat in 2024 and must be verified against 2026.
    if (city.toLowerCase() !== 'jonesboro' || !isAlderman) {
      rejected.push({
        contestKey: `craighead-2024|${city.toLowerCase()}|${rawOffice.toLowerCase()}`,
        officeTitle: `${city} ${rawOffice}`,
        reason: 'pre_deadline_snapshot',
        detail:
          '2024 Craighead non-Jonesboro or non-council seat excluded pending 2026 election verification.',
      });
      continue;
    }

    const { holder } = parseCandidateHolder(rawCandidate);
    if (holder === null) {
      unreadLines.push(line);
      continue;
    }

    rows.push(
      buildRow({
        unitName: 'Jonesboro',
        unitKind: 'municipality',
        county: 'Craighead County',
        officeTitle: 'City Council',
        seat,
        holder,
        party,
        termStart: TERM_START_2025,
        termEnd: TERM_END_2028,
        sourceUrl: opts.sourceUrl,
        quote: `${city} ${rawOffice}: ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rows).rows,
    unnamedFilledSeats: [],
    vacancies,
    rejected,
    unreadLines: withoutContact(unreadLines),
  };
}

// --- Stage wiring & live-with-snapshot-fallback reader ------------------------------------------

/** Maps Arkansas county unopposed notice rows to exact template titles where applicable. */
export function arCountyUnopposedTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  const unit = words(unitName);
  const office = words(officeTitle);
  if (unit === '' || office === '') return null;
  if (unit.endsWith(' County')) {
    if (office === 'Justice of the Peace' && seat !== null) {
      return `${unit} Justice of the Peace, ${words(seat)}`;
    }
    if (
      office === 'County Judge' ||
      office === 'County Clerk' ||
      office === 'Sheriff' ||
      office === 'Tax Collector' ||
      office === 'Assessor' ||
      office === 'Treasurer' ||
      office === 'Coroner' ||
      office === 'Surveyor' ||
      office === 'Constable'
    ) {
      const short = office.replace(/^County\s+/u, '');
      return `${unit} ${short}`;
    }
    return null;
  }
  return null;
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  return Array.isArray(text) ? text.join('\n') : String(text);
}

async function readSnapshot(filename: string): Promise<string> {
  return readFile(join(FIXTURES_DIR, filename), 'utf8');
}

/**
 * Reads all five Arkansas county unopposed filing notices (Garland, Stone, Carroll, Sebastian,
 * Craighead). Live text PDFs/HTML are fetched and parsed first, falling back to saved official
 * snapshots when a county deletes its notice after the election cycle; scanned notices (Carroll,
 * Sebastian) are read from their double-verified saved transcriptions.
 *
 * Rows for November 2026 unopposed winners (`termStart: 2027-01-01`) are emitted only once
 * `ctx.today >= '2027-01-01'`; Craighead's 5 Jonesboro 2024 council winners (2025-2028) are active
 * immediately through `2028-12-31`.
 */
export async function readArCountyUnopposedNotices(ctx: RunContext): Promise<DirectoryRead> {
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  // 1. Garland (live PDF with saved text fallback)
  try {
    let text: string | null = null;
    const fetched = await fetchBody(ctx, AR_COUNTY_NOTICE_URLS.garland, {
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_BYTES,
    });
    if (fetched.kind === 'ok') {
      text = await extractPdfText(fetched.bytes);
    }
    if (text === null || !text.includes('Candidates NOT Listed on Ballot')) {
      text = await readSnapshot('garland-2026-unopposed.txt');
    }
    const parsed = parseGarlandUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.garland,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unreadLines);
    documents += 1;
  } catch {
    failed.push(AR_COUNTY_NOTICE_URLS.garland);
  }

  // 2. Stone (live HTML with saved HTML fallback)
  try {
    let html: string | null = null;
    const fetched = await fetchBody(ctx, AR_COUNTY_NOTICE_URLS.stone, {
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_BYTES,
    });
    if (fetched.kind === 'ok') {
      html = new TextDecoder().decode(fetched.bytes);
    }
    if (html === null || !html.includes('Unopposed Candidates')) {
      html = await readSnapshot('stone-2026-unopposed.html');
    }
    const parsed = parseStoneUnopposedHtml(html, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.stone,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unreadLines);
    documents += 1;
  } catch {
    failed.push(AR_COUNTY_NOTICE_URLS.stone);
  }

  // 3. Carroll (scanned PDF — double-verified saved transcription)
  try {
    const text = await readSnapshot('carroll-2026-unopposed.txt');
    const parsed = parseCarrollUnopposedText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.carroll,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unreadLines);
    documents += 1;
  } catch {
    failed.push(AR_COUNTY_NOTICE_URLS.carroll);
  }

  // 4. Sebastian (scanned PDF — double-verified saved TSV transcription)
  try {
    const tsv = await readSnapshot('sebastian-2026-unopposed.tsv');
    const parsed = parseSebastianUnopposedTsv(tsv, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.sebastian,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unreadLines);
    documents += 1;
  } catch {
    failed.push(AR_COUNTY_NOTICE_URLS.sebastian);
  }

  // 5. Craighead 2024 (live PDF with saved text fallback; 5 Jonesboro 4-year council seats only)
  try {
    let text: string | null = null;
    const fetched = await fetchBody(ctx, AR_COUNTY_NOTICE_URLS.craighead, {
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_BYTES,
    });
    if (fetched.kind === 'ok') {
      text = await extractPdfText(fetched.bytes);
    }
    if (text === null || !text.includes('Jonesboro Alderman')) {
      text = await readSnapshot('craighead-2024-ballot-draw.txt');
    }
    const parsed = parseCraighead2024DrawText(text, {
      sourceUrl: AR_COUNTY_NOTICE_URLS.craighead,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unreadLines);
    documents += 1;
  } catch {
    failed.push(AR_COUNTY_NOTICE_URLS.craighead);
  }

  // Enforce statutory term-start gate: 2026 winners (termStart 2027-01-01) activate on 2027-01-01;
  // Craighead's 2024 Jonesboro seats (termStart 2025-01-01, termEnd 2028-12-31) are active through 2028.
  const activeRows = allRows.filter((row) => {
    if (row.termStart !== null && row.termStart > ctx.today) return false;
    if (row.termEnd !== null && row.termEnd < ctx.today) return false;
    return true;
  });

  const { rows, droppedContact } = cleanRows(activeRows);
  const unreadLines = withoutContact(allUnread);

  return {
    kind: 'ok',
    directory: AR_COUNTY_UNOPPOSED_NOTICES.key,
    rows,
    counts: countsOf(rows, documents, droppedContact, unreadLines.length),
    refused: [],
    failed,
    unreadLines,
  };
}
