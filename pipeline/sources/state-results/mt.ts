// Montana's statewide results (`mt-results`): the Secretary of State's official election results
// portal (`electionresults.mt.gov`) serves server-rendered contest pages by category (`FED`, `PSC`,
// `SCJ`, `JUD`, `SENATE`, `HOUSE`, `BQ`). Each page carries hidden election metadata
// (`hidElectionDate`, `hidElectionType`) and structured contest blocks with candidate names, party
// affiliations, and vote totals. Legislative pages beyond districts 1–25 require ASP.NET form
// postbacks and are not replayed here.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'mt-results' as const;
const COUNTY_SOURCE_ID = 'mt-county-results' as const;
export const SOURCE_IDS = [SOURCE_ID, COUNTY_SOURCE_ID] as const;

export const MT_HOST = 'https://electionresults.mt.gov';
export const MT_DEFAULT_URL = `${MT_HOST}/default.aspx`;

/** All 56 Montana counties in the portal's alphabetical `cty` numbering (`01`..`56`). */
export const MT_COUNTIES: readonly { readonly code: string; readonly name: string }[] =
  Object.freeze([
    { code: '01', name: 'Beaverhead County' },
    { code: '02', name: 'Big Horn County' },
    { code: '03', name: 'Blaine County' },
    { code: '04', name: 'Broadwater County' },
    { code: '05', name: 'Carbon County' },
    { code: '06', name: 'Carter County' },
    { code: '07', name: 'Cascade County' },
    { code: '08', name: 'Chouteau County' },
    { code: '09', name: 'Custer County' },
    { code: '10', name: 'Daniels County' },
    { code: '11', name: 'Dawson County' },
    { code: '12', name: 'Deer Lodge County' },
    { code: '13', name: 'Fallon County' },
    { code: '14', name: 'Fergus County' },
    { code: '15', name: 'Flathead County' },
    { code: '16', name: 'Gallatin County' },
    { code: '17', name: 'Garfield County' },
    { code: '18', name: 'Glacier County' },
    { code: '19', name: 'Golden Valley County' },
    { code: '20', name: 'Granite County' },
    { code: '21', name: 'Hill County' },
    { code: '22', name: 'Jefferson County' },
    { code: '23', name: 'Judith Basin County' },
    { code: '24', name: 'Lake County' },
    { code: '25', name: 'Lewis and Clark County' },
    { code: '26', name: 'Liberty County' },
    { code: '27', name: 'Lincoln County' },
    { code: '28', name: 'Madison County' },
    { code: '29', name: 'McCone County' },
    { code: '30', name: 'Meagher County' },
    { code: '31', name: 'Mineral County' },
    { code: '32', name: 'Missoula County' },
    { code: '33', name: 'Musselshell County' },
    { code: '34', name: 'Park County' },
    { code: '35', name: 'Petroleum County' },
    { code: '36', name: 'Phillips County' },
    { code: '37', name: 'Pondera County' },
    { code: '38', name: 'Powder River County' },
    { code: '39', name: 'Powell County' },
    { code: '40', name: 'Prairie County' },
    { code: '41', name: 'Ravalli County' },
    { code: '42', name: 'Richland County' },
    { code: '43', name: 'Roosevelt County' },
    { code: '44', name: 'Rosebud County' },
    { code: '45', name: 'Sanders County' },
    { code: '46', name: 'Sheridan County' },
    { code: '47', name: 'Silver Bow County' },
    { code: '48', name: 'Stillwater County' },
    { code: '49', name: 'Sweet Grass County' },
    { code: '50', name: 'Teton County' },
    { code: '51', name: 'Toole County' },
    { code: '52', name: 'Treasure County' },
    { code: '53', name: 'Valley County' },
    { code: '54', name: 'Wheatland County' },
    { code: '55', name: 'Wibaux County' },
    { code: '56', name: 'Yellowstone County' },
  ]);

const MT_COUNTY_BY_CODE = new Map<string, string>(MT_COUNTIES.map((c) => [c.code, c.name]));

const MT_NON_SEAT_CHOICE = /^(?:yes|no|for|against|retain|do not retain)$/iu;
const MT_QUESTION_HEADING =
  /\b(?:ballot\s+issue|constitutional|initiative|referendum|mill\s+levy|levy|bond|study\s+commission|local\s+government\s+review|shall\s+|question\b)\b/iu;

const MT_NON_ELECTED_POST = /^(?:county\s+)?elections?\s+administrator$/iu;
const MT_TERM_TAIL =
  /(?<tail>\s*(?:\((?:(?:\d+[- ]year\s+)?unexpired\s+term|partial\s+term|short\s+term|\d+[- ]year\s+term)\)|(?:-|–|—)?\s*(?:(?:\d+[- ]year\s+)?unexpired\s+term|partial\s+term|short\s+term)))$/iu;
const MT_CLERK_AND_RECORDER = /\b(county\s+)?clerk\s+(?:and|&)\s+recorder\b/giu;
const MT_ELECTED_POST_HINT =
  /\b(?:sheriff|coroner|attorney|clerk|recorder|treasurer|assessor|surveyor|auditor|public\s+administrator|superintendent|supt\.?|commissioner|justice\s+of\s+the\s+peace)\b/iu;

/**
 * Splits a Montana consolidated county ballot heading (such as
 * `COUNTY CLERK & RECORDER/AUDITOR/SURVEYOR` or `COUNTY TREASURER & SUPT OF SCHOOLS`) into its
 * constituent elected office headings. Preserves `CLERK & RECORDER` / `CLERK AND RECORDER` as one
 * post, drops non-elected `ELECTION ADMINISTRATOR` suffixes, and re-attaches any term qualifier
 * (such as `(UNEXPIRED TERM)`) to each split office.
 */
export function splitMtJoinedCountyTitle(contestName: string): readonly string[] {
  const cleaned = contestName.replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || (!cleaned.includes('/') && !cleaned.includes('&'))) {
    return [cleaned];
  }
  const tailMatch = MT_TERM_TAIL.exec(cleaned);
  const tail = tailMatch?.groups?.['tail'] ?? '';
  const body = tail !== '' ? cleaned.slice(0, cleaned.length - tail.length).trim() : cleaned;

  const placeholders: string[] = [];
  const protectedBody = body.replace(MT_CLERK_AND_RECORDER, (match) => {
    const idx = placeholders.push(match) - 1;
    return `__MT_CAR_${String(idx)}__`;
  });
  const restore = (text: string): string =>
    text.replace(/__MT_CAR_(\d+)__/gu, (_, rawIdx: string) => placeholders[Number(rawIdx)] ?? '');

  const slashParts = protectedBody
    .split(/\s*\/\s*/u)
    .map((part) => part.trim())
    .filter((part) => part !== '');

  const rawParts: string[] = [];
  for (const part of slashParts) {
    if (part.includes('&')) {
      const ampParts = part
        .split(/\s*&\s*/u)
        .map((piece) => piece.trim())
        .filter((piece) => piece !== '');
      if (
        ampParts.length >= 2 &&
        ampParts.every((piece) => MT_ELECTED_POST_HINT.test(restore(piece)))
      ) {
        rawParts.push(...ampParts);
        continue;
      }
    }
    rawParts.push(part);
  }

  const expanded: string[] = [];
  const seen = new Set<string>();
  for (const part of rawParts) {
    const restored = restore(part).replace(/\s+/gu, ' ').trim();
    if (restored === '' || MT_NON_ELECTED_POST.test(restored)) continue;
    const withTail = `${restored}${tail}`.replace(/\s+/gu, ' ').trim();
    const key = withTail.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      expanded.push(withTail);
    }
  }
  return expanded.length > 0 ? expanded : [cleaned];
}

/** The county-all results URL for one Montana county (`cty=01`..`56`). */
export function mtCountyUrl(code: string): string {
  return `${MT_HOST}/ResultsSW.aspx?type=CTYALL&cty=${code}&map=CTY`;
}

/** Extracts the Montana county name from a stored county results URL or file name. */
export function mtCountyNameFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): string | null {
  const fromUrl = /[?&]cty=(\d{2})\b/iu.exec(stored.url)?.[1];
  if (fromUrl !== undefined) return MT_COUNTY_BY_CODE.get(fromUrl) ?? null;
  const fromKey = /mt-cty-(\d{2})\.html$/iu.exec(stored.objectKey)?.[1];
  if (fromKey !== undefined) return MT_COUNTY_BY_CODE.get(fromKey) ?? null;
  return null;
}

export const MT_RESULT_CATEGORIES: readonly {
  readonly code: string;
  readonly map: 'CTY' | 'DIST';
}[] = [
  { code: 'FED', map: 'CTY' },
  { code: 'PSC', map: 'CTY' },
  { code: 'SCJ', map: 'CTY' },
  { code: 'JUD', map: 'CTY' },
  { code: 'SENATE', map: 'DIST' },
  { code: 'HOUSE', map: 'DIST' },
  { code: 'BQ', map: 'CTY' },
];

/** The results URL for one Montana statewide/district category. */
export function mtCategoryUrl(code: string, map: 'CTY' | 'DIST'): string {
  return `${MT_HOST}/resultsSW.aspx?type=${code}&map=${map}`;
}

/** Extracts the active election's ISO date (`YYYY-MM-DD`) from the portal's `hidElectionDate` input. */
export function parseMtElectionDate(html: string): string | null {
  const $ = load(html);
  const raw = ($('#hidElectionDate').attr('value') ?? '').trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(raw);
  if (match === null) return null;
  return `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
}

/** Parses one Montana `resultsSW.aspx` HTML page into contest tallies. */
export function parseMtHtml(
  html: string,
  options?: {
    readonly sourceId?: string;
    readonly countyName?: string | null;
    readonly skipQuestionsAndRetention?: boolean;
  },
): readonly ContestTally[] {
  const sourceId = options?.sourceId ?? SOURCE_ID;
  const countyName = options?.countyName ?? null;
  const skipQuestions = options?.skipQuestionsAndRetention ?? false;
  const $ = load(html);
  const boxes = $('.display-results-box-wrapper');
  const hasElectionDate = parseMtElectionDate(html) !== null;
  if (!hasElectionDate && boxes.length === 0) {
    throw new ResultsFormatError(sourceId, 'the export is not a Montana election results page');
  }
  const electionType = cleanCell($('#hidElectionType').attr('value'));
  const headerYear = cleanCell($('.header-title h1').first().text());
  const headerSubtitle = cleanCell($('.header-title h2').first().text());
  const electionLabel =
    [headerYear, headerSubtitle].filter((s) => s !== '').join(' ') ||
    (electionType !== '' ? `${electionType} Election` : null);
  const isPrimary = /\bprimary\b/iu.test(electionType) || /\bprimary\b/iu.test(electionLabel ?? '');

  const tallies: ContestTally[] = [];
  boxes.each((_, box) => {
    const contestName = cleanCell($(box).find('.display-results-box-a h1').first().text()).replace(
      /\s+/gu,
      ' ',
    );
    if (contestName === '') {
      throw new ResultsFormatError(sourceId, 'a contest block has no heading');
    }
    if (skipQuestions && MT_QUESTION_HEADING.test(contestName)) {
      return;
    }
    const nestedRows = $(box)
      .find('.section.group')
      .filter((__, row) => $(row).find('.display-results-box-d').length > 0);
    const rows =
      nestedRows.length > 0
        ? nestedRows
        : $(box)
            .nextUntil('.display-results-box-wrapper')
            .filter(
              (_, el) =>
                $(el).is('.section.group') && $(el).find('.display-results-box-d').length > 0,
            );
    const byParty = new Map<string, ContestAccumulator>();
    const rawChoices = new Set<string>();
    rows.each((__, row) => {
      const candidateName = cleanCell($(row).find('.display-results-box-d h1').first().text());
      const rawParty = cleanCell($(row).find('.display-results-box-d h2').first().text());
      const votesText = cleanCell($(row).find('.display-results-box-f h1').first().text());
      if (candidateName === '' || votesText === '') {
        throw new ResultsFormatError(sourceId, 'a candidate row is missing name or vote total');
      }
      const votes = countCell(sourceId, votesText.replaceAll(',', ''));
      if (votes === null) {
        throw new ResultsFormatError(sourceId, 'a candidate row has no vote count');
      }
      rawChoices.add(candidateName);
      const partyText = rawParty === '' || /^non-?partisan$/iu.test(rawParty) ? null : rawParty;
      const contestParty = isPrimary ? partyText : null;
      const key = contestParty ?? '';
      let contest = byParty.get(key);
      if (contest === undefined) {
        contest = new ContestAccumulator(contestName, {
          districtText: null,
          partyText: contestParty,
          electionLabel,
        });
        byParty.set(key, contest);
      }
      contest.add({
        choice: candidateName,
        namedWriteIn: null,
        partyText,
        votes,
        place: countyName,
        magnitude: null,
      });
    });
    if (
      skipQuestions &&
      rawChoices.size > 0 &&
      [...rawChoices].every((choice) => MT_NON_SEAT_CHOICE.test(choice))
    ) {
      return;
    }
    const expandedTitles =
      countyName !== null ? splitMtJoinedCountyTitle(contestName) : [contestName];
    const isJointSplit = expandedTitles.length > 1;
    for (const contest of byParty.values()) {
      const base = contest.tally(sourceId, countyName);
      for (const title of expandedTitles) {
        tallies.push(
          isJointSplit
            ? { ...base, contestName: title, jointContestKey: contestName }
            : title !== base.contestName
              ? { ...base, contestName: title }
              : base,
        );
      }
    }
  });
  return sortTallies(tallies);
}

/** Parses one Montana county `CTYALL` results page, scoping contests to that county and skipping judge retention and ballot questions. */
export function parseMtCountyHtml(html: string, countyName: string): readonly ContestTally[] {
  return parseMtHtml(html, {
    sourceId: COUNTY_SOURCE_ID,
    countyName,
    skipQuestionsAndRetention: true,
  });
}

const activeDateByRun = new WeakMap<RunContext, Promise<string | null>>();

function runActiveDate(ctx: RunContext): Promise<string | null> {
  let promise = activeDateByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, MT_DEFAULT_URL).then((page) =>
      page === null ? null : parseMtElectionDate(decodeText(page.bytes)),
    );
    activeDateByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MT',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  parserVersion: 2,

  expectedExportUrls(): readonly string[] {
    return MT_RESULT_CATEGORIES.map((cat) => mtCategoryUrl(cat.code, cat.map));
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const date = await runActiveDate(ctx);
      return date === null ? null : [date];
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'MT',
        source: SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const active = await runActiveDate(ctx);
    if (active !== date) return null;
    let first: StoredExport | null = null;
    for (const cat of MT_RESULT_CATEGORIES) {
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url: mtCategoryUrl(cat.code, cat.map),
        fileName: `mt-${cat.code.toLowerCase()}.html`,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseMtHtml(decodeText(raw)));
  },
};

export const mtResults: StateResultsSource = SOURCE;

/** County-level results across all 56 Montana counties (`ResultsSW.aspx?type=CTYALL&cty=01..56`). */
export const mtCountyResults: StateResultsSource = {
  id: COUNTY_SOURCE_ID,
  state: 'MT',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  parserVersion: 2,

  expectedExportUrls(): readonly string[] {
    return MT_COUNTIES.map((county) => mtCountyUrl(county.code));
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const date = await runActiveDate(ctx);
      return date === null ? null : [date];
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'MT',
        source: COUNTY_SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const active = await runActiveDate(ctx);
    if (active !== date) return null;
    let first: StoredExport | null = null;
    for (const county of MT_COUNTIES) {
      const stored = await downloadExport(ctx, mtCountyResults, {
        date,
        url: mtCountyUrl(county.code),
        fileName: `mt-cty-${county.code}.html`,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => {
      const countyName = mtCountyNameFromStored(stored);
      if (countyName === null) {
        throw new ResultsFormatError(
          COUNTY_SOURCE_ID,
          'cannot determine Montana county for export',
        );
      }
      return parseMtCountyHtml(decodeText(raw), countyName);
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() =>
      parseMtHtml(decodeText(raw), {
        sourceId: COUNTY_SOURCE_ID,
        countyName: null,
        skipQuestionsAndRetention: true,
      }),
    );
  },
};

export const MT_SOURCES: readonly StateResultsSource[] = [mtResults, mtCountyResults];
