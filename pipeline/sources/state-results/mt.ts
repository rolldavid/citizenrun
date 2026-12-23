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
export const SOURCE_IDS = [SOURCE_ID] as const;

export const MT_HOST = 'https://electionresults.mt.gov';
export const MT_DEFAULT_URL = `${MT_HOST}/default.aspx`;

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
export function parseMtHtml(html: string): readonly ContestTally[] {
  const $ = load(html);
  const boxes = $('.display-results-box-wrapper');
  const hasElectionDate = parseMtElectionDate(html) !== null;
  if (!hasElectionDate && boxes.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a Montana election results page');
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
      throw new ResultsFormatError(SOURCE_ID, 'a contest block has no heading');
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
    rows.each((__, row) => {
      const candidateName = cleanCell($(row).find('.display-results-box-d h1').first().text());
      const rawParty = cleanCell($(row).find('.display-results-box-d h2').first().text());
      const votesText = cleanCell($(row).find('.display-results-box-f h1').first().text());
      if (candidateName === '' || votesText === '') {
        throw new ResultsFormatError(SOURCE_ID, 'a candidate row is missing name or vote total');
      }
      const votes = countCell(SOURCE_ID, votesText.replaceAll(',', ''));
      if (votes === null) {
        throw new ResultsFormatError(SOURCE_ID, 'a candidate row has no vote count');
      }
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
        place: null,
        magnitude: null,
      });
    });
    for (const contest of byParty.values()) {
      tallies.push(contest.tally(SOURCE_ID, null));
    }
  });
  return sortTallies(tallies);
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
