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

// ============================================================================
// CR-62: PULASKI COUNTY CLERK REGISTER, BALLOT DRAW, ELIGIBILITY, MULTI-COLUMN
// UNOPPOSED NOTICE, DIVI ARCHIVE TARGETS, AND MULTI-STAGE EVENT LINKING
// ============================================================================

export {
  classifyPulaskiHistoricalTermCheck,
  evaluateArBodyCollision,
  evaluateArDistrictSeparationVote,
  LR_CITY_DIRECTOR_SLOT_COUNT,
  LR_CITY_EXPLICIT_2028_ELECTION_DATE,
  LRSD_CURRENT_ZONE_COUNT,
  LRSD_HISTORICAL_ZONE_COUNT,
  normalizeArBoardProfileName,
  reconcileLittleRockCityDirectors,
  reconcileLrsdBoardTransition,
} from './ar-little-rock-versioning.ts';
export type {
  ArBodyCollisionEvaluation,
  ArBodyCollisionKind,
  ArSeparationVoteDecision,
  ArSeparationVoteInput,
  LittleRockCityDirectorReconciled,
  LittleRockCityDirectorSlotInput,
  LittleRockCityDirectorStatus,
  LittleRockCityReconciliation,
  LrsdCurrentZone,
  LrsdHistoricalZoneRecord,
  LrsdSupersededZone,
  LrsdSwornDirectorRecord,
  LrsdTransitionResult,
  PulaskiHistoricalTermBucket,
} from './ar-little-rock-versioning.ts';

export const PULASKI_ELECTION_URLS = Object.freeze({
  clerkCandidateFiling: 'https://pulaskiclerkar.gov/departments/elections/candidate-filing/',
  clerkCampaignRegister2025:
    'https://pulaskiclerkar.gov/departments/elections/campaign-filings/2025-campaign-filings-2/',
  commissionMinutes2025: 'https://votepulaskiar.gov/about/meeting-minutes/commission-minutes-2025/',
  commissionMinutes2026: 'https://votepulaskiar.gov/about/meeting-minutes/commission-minutes-2026/',
  electionArchive2026: 'https://votepulaskiar.gov/election-results/election-archive-2026/',
  marchNotice2026:
    'https://votepulaskiar.gov/wp-content/uploads/03032026_Notice-of-Election_v1.pdf',
});

export type PulaskiSeatKind =
  'zone' | 'at_large_position' | 'ward' | 'district' | 'position' | 'other';

export type PulaskiClerkRegisterRow = {
  readonly sourceDisplay: string;
  readonly normalizedName: string;
  readonly titleStrippedName: string;
  readonly hadTitlePrefix: boolean;
  readonly positionRaw: string;
  readonly seatKind: PulaskiSeatKind;
  readonly seatNumber: string | null;
  readonly positionReviewFlag: 'jp_position_vs_district' | null;
  readonly attachmentCount: number;
  readonly firstSeen: string;
  readonly sourceCycle: string;
  readonly evidenceType: 'clerk_register';
  readonly ballotQualified: false;
};

const PULASKI_TITLE_PREFIX_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Justice\s+of\s+the\s+Peace|Justice|Judge|J\.?\s*P\.?|Constable|Mayor|Alder(?:man|woman|person)|Council(?:man|woman|member)|Senator|Representative|Rep\.?|Sen\.?|Dr\.?|Rev\.?|Sheriff|Coroner|Assessor|Treasurer|Clerk)\s+/iu;

/**
 * Normalizes a Pulaski clerk register candidate display name (`Last, First` -> `First Last`)
 * while preserving the raw source display separately and providing a title-stripped comparison
 * label without reassigning the candidate's sought office.
 */
export function normalizePulaskiRegisterName(rawDisplay: string): {
  readonly sourceDisplay: string;
  readonly normalizedName: string;
  readonly titleStrippedName: string;
  readonly hadTitlePrefix: boolean;
} {
  const sourceDisplay = words(scrubPiiText(rawDisplay).text);
  let reordered = sourceDisplay;
  const commaParts = sourceDisplay.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    reordered = words(`${commaParts[1]} ${commaParts[0]}`);
  }

  let stripped = reordered;
  let hadTitlePrefix = false;
  while (PULASKI_TITLE_PREFIX_RE.test(stripped)) {
    stripped = words(stripped.replace(PULASKI_TITLE_PREFIX_RE, ''));
    hadTitlePrefix = true;
  }

  const fold = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/gu, '')
      .replace(/[.,'"’`]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .toLowerCase();

  return {
    sourceDisplay,
    normalizedName: fold(reordered),
    titleStrippedName: fold(stripped),
    hadTitlePrefix,
  };
}

function classifyPulaskiSeat(positionRaw: string): {
  readonly seatKind: PulaskiSeatKind;
  readonly seatNumber: string | null;
  readonly positionReviewFlag: 'jp_position_vs_district' | null;
} {
  const p = words(positionRaw);
  const jpPos = /\b(?:jp|justice\s+of\s+the\s+peace)\b[^,;]*\bposition\s*#?\s*(\d+)\b/iu.exec(p);
  if (jpPos?.[1]) {
    return {
      seatKind: 'position',
      seatNumber: jpPos[1],
      positionReviewFlag: 'jp_position_vs_district',
    };
  }
  const zoneMatch = /\bzone\s*#?\s*(\d+[A-Z]?)\b/iu.exec(p);
  if (zoneMatch?.[1]) {
    return { seatKind: 'zone', seatNumber: zoneMatch[1], positionReviewFlag: null };
  }
  const atLargePos =
    /\bat[\s-]*large\b[^,;]*\bposition\s*#?\s*(\d+)\b|\bposition\s*#?\s*(8|9|10)\b/iu.exec(p);
  if (atLargePos) {
    const num = atLargePos[1] ?? atLargePos[2] ?? null;
    if (
      /\b(?:little\s+rock|north\s+little\s+rock|jacksonville\s+north\s+pulaski|at[\s-]*large)\b/iu.test(
        p,
      )
    ) {
      return { seatKind: 'at_large_position', seatNumber: num, positionReviewFlag: null };
    }
  }
  const wardMatch = /\bward\s*#?\s*(\d+)\b/iu.exec(p);
  if (wardMatch?.[1]) {
    return { seatKind: 'ward', seatNumber: wardMatch[1], positionReviewFlag: null };
  }
  const distMatch = /\bdistrict\s*#?\s*(\d+[A-Z]?)\b/iu.exec(p);
  if (distMatch?.[1]) {
    return { seatKind: 'district', seatNumber: distMatch[1], positionReviewFlag: null };
  }
  const posMatch = /\bposition\s*#?\s*(\d+)\b/iu.exec(p);
  if (posMatch?.[1]) {
    return { seatKind: 'position', seatNumber: posMatch[1], positionReviewFlag: null };
  }
  return { seatKind: 'other', seatNumber: null, positionReviewFlag: null };
}

/**
 * Parses the Pulaski County Clerk campaign filings HTML table.
 * - Retains rows with 0 Statement of Financial Interest (SFI) links (never drops unattached rows).
 * - Drops all SFI attachment paths/URLs and never opens financial statements.
 * - Preserves `sourceDisplay` separately from normalized `First Last` and title-stripped name.
 * - Never moves a sought office based on a candidate's incumbent title prefix.
 * - Keeps `JP Position N` under review vs `District N`, and keeps `Zone N` separate from at-large `Position N`.
 */
export function parsePulaskiClerkRegisterHtml(
  html: string,
  meta: { readonly firstSeen: string; readonly sourceCycle: string },
): readonly PulaskiClerkRegisterRow[] {
  const $ = load(html);
  const rows: PulaskiClerkRegisterRow[] = [];

  $('table tr').each((_idx, tr) => {
    const cells = $(tr).find('td');
    if (cells.length < 2) return;
    const rawName = words($(cells[0]).text());
    const rawPos = words($(cells[1]).text());
    if (
      rawName === '' ||
      rawPos === '' ||
      /^candidate\s+name$/iu.test(rawName) ||
      /^position$/iu.test(rawPos)
    ) {
      return;
    }
    if (containsPii(rawName)) return;

    // Count SFI attachment links ONLY — intentionally discard hrefs and never follow/open them.
    let attachmentCount = 0;
    if (cells.length >= 3) {
      attachmentCount = $(cells[2]).find('a[href]').length;
    }

    const nameInfo = normalizePulaskiRegisterName(rawName);
    const seatInfo = classifyPulaskiSeat(rawPos);

    rows.push({
      sourceDisplay: nameInfo.sourceDisplay,
      normalizedName: nameInfo.normalizedName,
      titleStrippedName: nameInfo.titleStrippedName,
      hadTitlePrefix: nameInfo.hadTitlePrefix,
      positionRaw: rawPos,
      seatKind: seatInfo.seatKind,
      seatNumber: seatInfo.seatNumber,
      positionReviewFlag: seatInfo.positionReviewFlag,
      attachmentCount,
      firstSeen: meta.firstSeen,
      sourceCycle: meta.sourceCycle,
      evidenceType: 'clerk_register',
      ballotQualified: false,
    });
  });

  return rows;
}

export type PulaskiBallotDrawLink = {
  readonly label: string;
  readonly url: string;
  readonly minutesYear: number;
};

/**
 * Extracts public `Ballot Draw` document links from Pulaski County Election Commission minutes
 * index pages (both prior-year and current-year indices), restricting to `votepulaskiar.gov`.
 */
export function extractPulaskiBallotDrawLinks(
  html: string,
  meta: { readonly baseUrl: string; readonly minutesYear: number },
): readonly PulaskiBallotDrawLink[] {
  const $ = load(html);
  const out: PulaskiBallotDrawLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const label = words($(el).text());
    const href = words($(el).attr('href') ?? '');
    if (!/ballot\s*draw/iu.test(label) && !/ballot[-_]?draw/iu.test(href)) return;
    try {
      const resolved = new URL(href, meta.baseUrl);
      if (resolved.hostname.toLowerCase() !== 'votepulaskiar.gov') return;
      const url = resolved.toString();
      if (seen.has(url)) return;
      seen.add(url);
      out.push({ label, url, minutesYear: meta.minutesYear });
    } catch {
      // Ignore malformed hrefs
    }
  });

  return out;
}

export type PulaskiBallotDrawRow = {
  readonly drawDate: string | null;
  readonly electionDate: string | null;
  readonly phase: string;
  readonly officeRaw: string;
  readonly ballotLane: string | null;
  readonly personalParty: string | null;
  readonly candidateName: string;
  readonly normalizedName: string;
  readonly drawSequence: number;
  readonly ballotPosition: number;
  readonly infersVictory: false;
};

const PULASKI_MONTH_MAP: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function parsePulaskiDateToken(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw);
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(cleaned);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (named?.[1] && named[2] && named[3]) {
    const mm = PULASKI_MONTH_MAP[named[1].toLowerCase()];
    if (mm) return `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
  }
  return null;
}

/**
 * Parses Pulaski County Ballot Draw text. Uses the internal printed election date (overriding
 * mismatched index link text such as `03/06/2026` vs internal `March 3, 2026`), keeps
 * `drawSequence` separate from `ballotPosition`, never infers victory from draw order, and
 * keeps `IND` / `Independent` ballot lane distinct from personal party affiliation.
 */
export function parsePulaskiBallotDrawText(text: string): {
  readonly drawDate: string | null;
  readonly electionDate: string | null;
  readonly phase: string;
  readonly rows: readonly PulaskiBallotDrawRow[];
} {
  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter(Boolean);

  let drawDate: string | null = null;
  let electionDate: string | null = null;
  let phase = 'general';

  for (const line of lines.slice(0, 12)) {
    if (drawDate === null && /\bdraw(?:ing)?\s+date\b/iu.test(line)) {
      drawDate = parsePulaskiDateToken(line);
    }
    if (electionDate === null && /\belection\b/iu.test(line)) {
      electionDate = parsePulaskiDateToken(line);
      if (/special\s+primary/iu.test(line)) phase = 'special_primary';
      else if (/special\s+general/iu.test(line)) phase = 'special_general';
      else if (/runoff/iu.test(line)) phase = 'runoff';
      else if (/primary/iu.test(line)) phase = 'primary';
      else if (/general/iu.test(line)) phase = 'general';
    }
  }

  const rows: PulaskiBallotDrawRow[] = [];
  let currentOffice = '';
  let currentLane: string | null = null;
  let seq = 0;

  for (const line of lines) {
    if (/\b(?:draw(?:ing)?\s+date|ballot\s+draw\s+results|page\s+\d+)\b/iu.test(line)) continue;
    const laneHeader = /^(Republican|Democratic|Nonpartisan|Independent|Municipal)\b/iu.exec(line);
    if (laneHeader && !/^\d+[.)]\s+/u.test(line) && !/\t|\|/u.test(line)) {
      if (
        /\b(?:District|Ward|Zone|Position|Judge|House|Justice|Mayor|Council|Clerk|Sheriff|Assessor|Treasurer|Coroner|Constable|Director|School)\b/iu.test(
          line,
        )
      ) {
        currentLane = laneHeader[1] ?? null;
        currentOffice = words(
          line.replace(/^(?:Republican|Democratic|Nonpartisan|Independent)\s*[-–—:]?\s*/iu, ''),
        );
        seq = 0;
        continue;
      }
      currentLane = laneHeader[1] ?? null;
      continue;
    }

    const rowMatch =
      /^(\d+)[.)]\s+(.+?)(?:\s*\((R|D|IND|NP|Republican|Democratic|Independent|Nonpartisan)\))?$/iu.exec(
        line,
      );
    if (rowMatch?.[1] && rowMatch[2] && currentOffice !== '') {
      seq += 1;
      const ballotPosition = Number(rowMatch[1]);
      const rawCand = words(rowMatch[2]);
      const rawLane = rowMatch[3] ?? currentLane;
      const normParty = normalizeParty(rawLane);
      // IND / Independent in municipal or draw results NEVER becomes a personal party affiliation.
      const personalParty =
        normParty === 'Republican' || normParty === 'Democratic' ? normParty : null;
      const ballotLane = rawLane ? words(rawLane) : null;
      const normName = normalizePulaskiRegisterName(rawCand).normalizedName;
      rows.push({
        drawDate,
        electionDate,
        phase,
        officeRaw: currentOffice,
        ballotLane,
        personalParty,
        candidateName: rawCand,
        normalizedName: normName,
        drawSequence: seq,
        ballotPosition,
        infersVictory: false,
      });
      continue;
    }

    if (
      /\b(?:House\s+District|Justice\s+of\s+the\s+Peace|JP\s+District|Ward|Zone|Position|Mayor|Council|Director|Circuit\s+Judge|District\s+Judge|Sheriff|Clerk|Assessor|Treasurer|Coroner|Constable)\b/iu.test(
        line,
      )
    ) {
      currentOffice = line;
      seq = 0;
    }
  }

  return { drawDate, electionDate, phase, rows };
}

export type PulaskiEligibilityAction = {
  readonly officeRaw: string;
  readonly candidateLabel: string;
  readonly normalizedName: string;
  readonly disposition: 'court_order_ineligible';
  readonly suppressVoteTotals: boolean;
  readonly promotesOpponentToWinner: false;
  readonly requiresLegalReview: true;
  readonly minuteDate: string | null;
};

/**
 * Extracts court-ordered ineligibility / vote-suppression actions from Pulaski County Election
 * Commission minutes (e.g., February 9, 2026 JP District 10 order). Keeps court-order
 * ineligibility strictly distinct from withdrawal or vacancy and never promotes an opponent.
 */
export function parsePulaskiEligibilityMinute(
  text: string,
  minuteDate: string | null = null,
): readonly PulaskiEligibilityAction[] {
  const out: PulaskiEligibilityAction[] = [];
  const sentences = text
    .split(/(?:\r?\n){2,}|(?<=[.;])\s+/u)
    .map((s) => words(s))
    .filter(Boolean);

  for (const s of sentences) {
    if (
      !/\b(?:ineligib(?:le|ility)|disqualif(?:ied|ication)|court\s+order|order\s+of\s+the\s+court)\b/iu.test(
        s,
      )
    ) {
      continue;
    }
    const officeMatch =
      /\b((?:Justice\s+of\s+the\s+Peace|JP)\s+(?:District|Position)\s+\d+|Ward\s+\d+(?:\s+Position\s+\d+)?|Zone\s+\d+|House\s+District\s+\d+)\b/iu.exec(
        s,
      );
    const candMatch =
      /\b(?:candidate|regarding|for|naming|that)\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3})\b(?=\s+(?:is|was|be|has\s+been|for\s+|ineligible|disqualified|,|\())/u.exec(
        s,
      ) ??
      /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+(?:is|was|has\s+been)\s+(?:declared\s+|ruled\s+|found\s+)?(?:ineligible|disqualified)\b/u.exec(
        s,
      );
    if (!candMatch?.[1]) continue;
    const candidateLabel = words(candMatch[1]);
    out.push({
      officeRaw: officeMatch?.[1] ? words(officeMatch[1]) : 'Unknown Office',
      candidateLabel,
      normalizedName: normalizePulaskiRegisterName(candidateLabel).normalizedName,
      disposition: 'court_order_ineligible',
      suppressVoteTotals:
        /\b(?:suppress|not\s+count|do\s+not\s+tabulate|not\s+be\s+counted)\b/iu.test(s),
      promotesOpponentToWinner: false,
      requiresLegalReview: true,
      minuteDate,
    });
  }
  return out;
}

export type PulaskiPdfTextItem = {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly page: number;
};

export type PulaskiUnopposedNoticeRow = {
  readonly section: 'republican_primary' | 'democratic_primary' | 'nonpartisan_judicial' | 'school';
  readonly partyLane: 'Republican' | 'Democratic' | 'Nonpartisan';
  readonly districtOrUnit: string | null;
  readonly officeTitle: string;
  readonly zone: string | null;
  readonly position: string | null;
  readonly candidateName: string;
  readonly normalizedName: string;
  readonly isPrimaryNomination: boolean;
  readonly promotesToSittingOfficial: false;
  readonly page: number;
  readonly xLeft: number;
  readonly yBaseline: number;
};

const PULASKI_MILLAGE_OR_AGG_RE =
  /\b(?:millage|mills?\b|total\s+mills|unopposed\s+candidates?\s+vote|all\s+unopposed\s+candidates|referendum|ordinance|ballot\s+question)\b/iu;

/**
 * Parses Pulaski County's multi-column March Election Notice PDF using coordinate-sorted left,
 * center, and right columns.
 * - Carries Republican/Democratic party headings across continuations and stops at the next heading.
 * - Joins wrapped judicial office titles before reading the candidate name.
 * - Pairs school district headings with right-hand unopposed blocks, preserving both zone and position.
 * - Marks primary unopposed nominees with `isPrimaryNomination: true` and `promotesToSittingOfficial: false`.
 * - Excludes millage measures and aggregate unopposed headings (never turned into a person).
 */
export function parsePulaskiUnopposedNoticeColumns(
  items: readonly PulaskiPdfTextItem[],
  opts: { readonly col2MinX?: number; readonly col3MinX?: number } = {},
): readonly PulaskiUnopposedNoticeRow[] {
  const col2MinX = opts.col2MinX ?? 200;
  const col3MinX = opts.col3MinX ?? 400;

  const bucketOf = (x: number): 0 | 1 | 2 => (x < col2MinX ? 0 : x < col3MinX ? 1 : 2);

  // Group items by page + column, sorted top-to-bottom (higher y first in PDF coords, or lower y if top-down).
  // We accept top-down y (ascending) as standard coordinate fixtures.
  const pages = [...new Set(items.map((i) => i.page))].sort((a, b) => a - b);
  const rows: PulaskiUnopposedNoticeRow[] = [];

  let activeSection: PulaskiUnopposedNoticeRow['section'] = 'republican_primary';
  let activeParty: PulaskiUnopposedNoticeRow['partyLane'] = 'Republican';
  let currentDistrict: string | null = null;
  let pendingOffice = '';

  const flushEntry = (
    office: string,
    cand: string,
    item: PulaskiPdfTextItem,
    section: PulaskiUnopposedNoticeRow['section'],
    party: PulaskiUnopposedNoticeRow['partyLane'],
    district: string | null,
  ): void => {
    const cleanOffice = words(office);
    const cleanCand = words(cand);
    if (cleanOffice === '' || cleanCand === '') return;
    if (PULASKI_MILLAGE_OR_AGG_RE.test(cleanOffice) || PULASKI_MILLAGE_OR_AGG_RE.test(cleanCand)) {
      return;
    }
    const zoneMatch = /\bZone\s*#?\s*(\d+[A-Z]?)\b/iu.exec(cleanOffice);
    const posMatch = /\bPosition\s*#?\s*(\d+)\b/iu.exec(cleanOffice);
    rows.push({
      section,
      partyLane: party,
      districtOrUnit: district,
      officeTitle: cleanOffice,
      zone: zoneMatch?.[1] ?? null,
      position: posMatch?.[1] ?? null,
      candidateName: cleanCand,
      normalizedName: normalizePulaskiRegisterName(cleanCand).normalizedName,
      isPrimaryNomination: section === 'republican_primary' || section === 'democratic_primary',
      promotesToSittingOfficial: false,
      page: item.page,
      xLeft: item.x,
      yBaseline: item.y,
    });
  };

  for (const page of pages) {
    const pageItems = items.filter((i) => i.page === page);
    for (const col of [0, 1, 2] as const) {
      const colItems = pageItems
        .filter((i) => bucketOf(i.x) === col)
        .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

      for (const item of colItems) {
        const line = words(item.text);
        if (line === '' || PULASKI_MILLAGE_OR_AGG_RE.test(line)) {
          pendingOffice = '';
          continue;
        }
        if (/^REPUBLICAN\s+(?:PARTY\s+)?UNOPPOSED\b/iu.test(line)) {
          activeSection = 'republican_primary';
          activeParty = 'Republican';
          currentDistrict = null;
          pendingOffice = '';
          continue;
        }
        if (/^DEMOCRATIC\s+(?:PARTY\s+)?UNOPPOSED\b/iu.test(line)) {
          activeSection = 'democratic_primary';
          activeParty = 'Democratic';
          currentDistrict = null;
          pendingOffice = '';
          continue;
        }
        if (/^NONPARTISAN\s+JUDICIAL\b/iu.test(line)) {
          activeSection = 'nonpartisan_judicial';
          activeParty = 'Nonpartisan';
          currentDistrict = null;
          pendingOffice = '';
          continue;
        }
        if (/^(?:ANNUAL\s+)?SCHOOL\s+(?:BOARD\s+)?(?:ELECTION|UNOPPOSED)\b/iu.test(line)) {
          activeSection = 'school';
          activeParty = 'Nonpartisan';
          pendingOffice = '';
          continue;
        }
        if (/\bSchool\s+District\b/iu.test(line) && !/[-–—:]\s*[A-Z][a-z]+\s+[A-Z]/u.test(line)) {
          activeSection = 'school';
          activeParty = 'Nonpartisan';
          currentDistrict = line.replace(/[:\-–—]+$/u, '').trim();
          pendingOffice = '';
          continue;
        }

        // Single-line "Office: Candidate" or "Office - Candidate"
        const inline =
          /^(.+?)\s*(?::|—|–|\s-\s)\s*([A-Z][A-Za-z'.-]+(?:\s+[A-Za-z'.-]+){1,4})$/u.exec(line);
        if (inline?.[1] && inline[2]) {
          const fullOffice = pendingOffice !== '' ? `${pendingOffice} ${inline[1]}` : inline[1];
          flushEntry(fullOffice, inline[2], item, activeSection, activeParty, currentDistrict);
          pendingOffice = '';
          continue;
        }

        // Office-header line (including wrapped judicial/assessor titles)
        if (
          /\b(?:Judge|Division|Subdistrict|Circuit|District|Justice\s+of\s+the\s+Peace|JP|Constable|Sheriff|Assessor|Clerk|Treasurer|Coroner|County\s+Judge|Zone|Position|At[\s-]*Large|Director|State\s+Representative|State\s+Senator)\b/iu.test(
            line,
          )
        ) {
          pendingOffice = pendingOffice !== '' ? `${pendingOffice} ${line}` : line;
          continue;
        }

        // Candidate name line following pending office heading
        if (pendingOffice !== '') {
          flushEntry(pendingOffice, line, item, activeSection, activeParty, currentDistrict);
          pendingOffice = '';
        }
      }
    }
  }

  return rows;
}

export type PulaskiArchiveTarget = {
  readonly moduleClass: string;
  readonly datedHeading: string;
  readonly electionDate: string | null;
  readonly visibleText: string;
  readonly targetUrl: string;
  readonly isSummaryReport: boolean;
  readonly contentSha256?: string | null;
};

/**
 * Extracts visible Divi `et_clickable` election-report targets from Pulaski County's static
 * archive HTML without executing page scripts. Requires a unique visible module per class, a
 * single enclosing dated election heading (tolerant of odd casing like `dECEMBER 01, 2026`),
 * and same-host `votepulaskiar.gov` links. Deduplicates identical SHA-256 content hashes when
 * provided.
 */
export function extractPulaskiArchiveTargets(
  html: string,
  meta: {
    readonly baseUrl: string;
    readonly sha256ByUrl?: Readonly<Record<string, string>>;
  },
): readonly PulaskiArchiveTarget[] {
  const $ = load(html);
  const linkMap = new Map<string, string>();

  // Parse static Divi `et_link_options_data = [...]` JSON array without eval()
  const jsonMatch = /et_link_options_data\s*=\s*(\[[\s\S]*?\])\s*;/u.exec(html);
  if (jsonMatch?.[1]) {
    try {
      const parsed = JSON.parse(jsonMatch[1]) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (
            typeof entry === 'object' &&
            entry !== null &&
            typeof (entry as Record<string, unknown>)['class'] === 'string' &&
            typeof (entry as Record<string, unknown>)['url'] === 'string'
          ) {
            const cls = words(String((entry as Record<string, unknown>)['class'])).replace(
              /^\./u,
              '',
            );
            const url = words(String((entry as Record<string, unknown>)['url']));
            if (cls !== '' && url !== '') linkMap.set(cls, url);
          }
        }
      }
    } catch {
      // Ignore unparseable script JSON
    }
  }

  const out: PulaskiArchiveTarget[] = [];
  const seenUrls = new Set<string>();
  const seenHashes = new Set<string>();

  const register = (
    moduleClass: string,
    datedHeading: string,
    visibleText: string,
    rawUrl: string,
  ): void => {
    try {
      const resolved = new URL(rawUrl, meta.baseUrl);
      if (resolved.hostname.toLowerCase() !== 'votepulaskiar.gov') return;
      const targetUrl = resolved.toString();
      if (seenUrls.has(targetUrl)) return;
      const hash = meta.sha256ByUrl?.[targetUrl] ?? null;
      if (hash !== null && seenHashes.has(hash)) return;
      seenUrls.add(targetUrl);
      if (hash !== null) seenHashes.add(hash);
      out.push({
        moduleClass,
        datedHeading,
        electionDate: parsePulaskiDateToken(datedHeading),
        visibleText,
        targetUrl,
        isSummaryReport: /\bsummary\s+report\b/iu.test(visibleText),
        contentSha256: hash,
      });
    } catch {
      // Ignore malformed URLs
    }
  };

  // 1. Divi et_clickable modules paired with enclosing election section heading
  $('.et_clickable').each((_idx, el) => {
    const classes = ($(el).attr('class') ?? '').split(/\s+/u).filter(Boolean);
    const matchedClass = classes.find((c) => linkMap.has(c));
    if (!matchedClass) return;
    // Require unique visible module for that class
    if ($(`.${matchedClass}`).length !== 1) return;
    const section = $(el).closest('section, .et_pb_section, .et_pb_row');
    const headings = section
      .find('h1, h2, h3, h4, .election-heading')
      .toArray()
      .map((h) => words($(h).text()))
      .filter((t) => parsePulaskiDateToken(t) !== null);
    if (headings.length !== 1 || !headings[0]) return;
    const rawUrl = linkMap.get(matchedClass);
    if (!rawUrl) return;
    register(matchedClass, headings[0], words($(el).text()), rawUrl);
  });

  // 2. Ordinary same-host report links (e.g., first special primary report set)
  $('a[href]').each((_idx, el) => {
    const visibleText = words($(el).text());
    if (!/\b(?:summary|canvass|precincts?)\s+report\b/iu.test(visibleText)) return;
    const href = words($(el).attr('href') ?? '');
    const section = $(el).closest('section, .et_pb_section, .et_pb_row');
    const headings = section
      .find('h1, h2, h3, h4, .election-heading')
      .toArray()
      .map((h) => words($(h).text()))
      .filter((t) => parsePulaskiDateToken(t) !== null);
    if (headings.length !== 1 || !headings[0]) return;
    register('anchor', headings[0], visibleText, href);
  });

  return out;
}

export type PulaskiEventObservation = {
  readonly eventId: string;
  readonly electionDate: string;
  readonly stage:
    | 'special_primary'
    | 'special_general'
    | 'primary'
    | 'primary_runoff'
    | 'general'
    | 'general_runoff';
  readonly officeKey: string;
  readonly partyLane: string | null;
  readonly candidateName: string;
  readonly normalizedName: string;
  readonly totalVotes: number;
  readonly modeVotes?: {
    readonly early: number;
    readonly electionDay: number;
    readonly absentee: number;
    readonly provisional: number;
  } | null;
  readonly spansMultipleCounties?: boolean;
  readonly allCountiesReported?: boolean;
};

export type PulaskiLinkedEventResult = {
  readonly eventId: string;
  readonly electionDate: string;
  readonly stage: PulaskiEventObservation['stage'];
  readonly officeKey: string;
  readonly partyLane: string | null;
  readonly candidateName: string;
  readonly totalVotes: number;
  readonly modeSumMatches: boolean | null;
  readonly crossCountyHold: boolean;
  readonly canDeclareWinner: boolean;
  readonly linkedFromPriorStageEventId: string | null;
};

/**
 * Links Pulaski County election observations across stages (primary -> runoff -> general) by
 * explicit `eventId`, keeping distinct same-day contests separate (e.g., March 3 House 70 Special
 * General vs March 3 House 70 Regular Democratic Primary), verifying mode-vote reconciliation,
 * and suppressing winner declarations whenever a multi-county jurisdiction (e.g., Alexander Ward 4
 * Position 2 with 3 Pulaski votes) lacks full county returns.
 */
export function linkPulaskiElectionEvents(
  observations: readonly PulaskiEventObservation[],
): readonly PulaskiLinkedEventResult[] {
  const priorStageOf: Readonly<
    Partial<Record<PulaskiEventObservation['stage'], PulaskiEventObservation['stage']>>
  > = {
    primary_runoff: 'primary',
    general_runoff: 'general',
  };

  const results: PulaskiLinkedEventResult[] = [];

  for (const obs of observations) {
    const modeSumMatches =
      obs.modeVotes != null
        ? obs.modeVotes.early +
            obs.modeVotes.electionDay +
            obs.modeVotes.absentee +
            obs.modeVotes.provisional ===
          obs.totalVotes
        : null;

    const crossCountyHold = obs.spansMultipleCounties === true && obs.allCountiesReported !== true;

    const priorStage = priorStageOf[obs.stage];
    let linkedFromPriorStageEventId: string | null = null;
    if (priorStage) {
      const priorMatch = observations.find(
        (p) =>
          p.stage === priorStage &&
          p.officeKey === obs.officeKey &&
          (p.partyLane ?? '') === (obs.partyLane ?? '') &&
          p.normalizedName === obs.normalizedName,
      );
      linkedFromPriorStageEventId = priorMatch?.eventId ?? null;
    }

    results.push({
      eventId: obs.eventId,
      electionDate: obs.electionDate,
      stage: obs.stage,
      officeKey: obs.officeKey,
      partyLane: obs.partyLane,
      candidateName: obs.candidateName,
      totalVotes: obs.totalVotes,
      modeSumMatches,
      crossCountyHold,
      canDeclareWinner: !crossCountyHold && modeSumMatches !== false,
      linkedFromPriorStageEventId,
    });
  }

  return results;
}
