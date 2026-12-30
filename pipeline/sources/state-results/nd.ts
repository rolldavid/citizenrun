// North Dakota's results exports (`nd-results`, PIPE-results-state): each election's Export
// Results page on the Secretary of State's results site is a WebForms form whose CSV of "All
// Contests" comes back from the form's own postback, so the export is pressed in the fetch layer's
// browser session (the source's register mode). The page is read first: its election date must be
// the one asked for (the site's default page shows its newest election), and its heading carries
// the certified label. The CSV holds one row per contest, area and candidate with the contest's
// statewide total, or, for the site's default election, one row per county as well, summed here. A
// run with no browser asks for nothing and reads the exports a run with one stored.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { createHash } from 'node:crypto';
import { BrowserExportError, openBrowserSession } from '../../lib/fetch/browser.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { FormBrowserSession } from '../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { HistorySource } from './history.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import { ContestAccumulator, countCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StoredExport } from './types.ts';

export const SOURCE_IDS = ['nd-results'] as const;

// The id is widened through `string` until ResultsSourceId names it, where the readers are registered.
const SOURCE_ID = SOURCE_IDS[0] as string as ResultsSourceId;
const HOST = 'results.sos.nd.gov';
const HOST_URL = `https://${HOST}`;

/** data/sources.yaml `certified_label` of `nd-results`: the results site's heading once official. */
export const ND_CERTIFIED_LABEL = 'Official 2022 General Election Results';

/** The official results page heading for a North Dakota election date, matching year and election kind. */
export function ndCertifiedLabel(date: string): string | null {
  const match = /^(\d{4})-\d{2}-\d{2}$/u.exec(date);
  if (match === null) return null;
  return `Official ${match[1] ?? ''} ${ndElectionLabel(date)} Election Results`;
}

/**
 * The June primaries and November generals the Secretary of State's Election Results page links on
 * this site, by date, with the site's election id; null: the site's default election
 * (data/sources.yaml `nd-results` notes). The 2026 elections are on another site
 * (`nd-enr-results`).
 */
export const ND_ELECTIONS: Readonly<Record<string, string | null>> = Object.freeze({
  '2018-06-12': 'YWxkP9oDgHk.',
  '2018-11-06': 'bdXDzl1YpEQ.',
  '2020-06-09': 'ae0__NBsfOw.',
  '2020-11-03': 'StuhWbgeuSk.',
  '2022-06-14': 'Next2sICxjI.',
  '2022-11-08': 'vxUYQ0lrpP4.',
  '2024-06-11': 'OhimOTJtayc.',
  '2024-11-05': null,
});

/** The export page's format choice and control, by their visible text. */
export const ND_FORMAT_CHOICE = 'CSV';
export const ND_EXPORT_CONTROL = 'All Contests';

/** The header of the All Contests CSV, from the saved export. */
export const ND_RESULTS_COLUMNS: readonly string[] = [
  'ContestName',
  'PartyCode',
  'AreaNum',
  'CandidateName',
  'VoteFor',
  'CandidateVotes',
  'CandidatePercentage',
  'PrecinctsReporting',
  'County',
];

/** The Export Results page of an election; null for a date with no recorded election. */
export function ndExportPageUrl(date: string): string | null {
  if (!Object.hasOwn(ND_ELECTIONS, date)) return null;
  const eid = ND_ELECTIONS[date] ?? null;
  return eid === null
    ? `${HOST_URL}/ResultsExport.aspx`
    : `${HOST_URL}/ResultsExport.aspx?eid=${encodeURIComponent(eid)}`;
}

/** The election a results page shows: its type and its date (`11/8/2022` as `2022-11-08`); null when the page names none. */
export function ndPageElection(html: string): { type: string | null; date: string } | null {
  const $ = load(html);
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(
    ($('#hidElectionDate').attr('value') ?? '').trim(),
  );
  if (date === null) return null;
  const type = ($('#hidElectionType').attr('value') ?? '').trim();
  return {
    type: type === '' ? null : type,
    date: `${date[3] ?? ''}-${(date[1] ?? '').padStart(2, '0')}-${(date[2] ?? '').padStart(2, '0')}`,
  };
}

/**
 * A row's area as a district and a place: `District 09a` is the district `District 9A`;
 * `Benson - District 1` a county's district; `26 - McIntosh` a county by its number; any other
 * text (a county, a city, a judicial district's region) the place as written.
 */
export function ndArea(area: string): {
  readonly districtText: string | null;
  readonly jurisdictionText: string | null;
} {
  const text = area.trim().replace(/\s+/gu, ' ');
  if (text === '') return { districtText: null, jurisdictionText: null };
  const district = /^district 0*(\d{1,3})([a-z]?)$/iu.exec(text);
  if (district !== null) {
    return {
      districtText: `District ${district[1] ?? ''}${(district[2] ?? '').toUpperCase()}`,
      jurisdictionText: null,
    };
  }
  const countyDistrict = /^(.+?) - district 0*(\d{1,3})$/iu.exec(text);
  if (countyDistrict !== null) {
    return {
      districtText: `District ${countyDistrict[2] ?? ''}`,
      jurisdictionText: countyDistrict[1] ?? null,
    };
  }
  const numbered = /^\d{1,2} - (.+)$/u.exec(text);
  return { districtText: null, jurisdictionText: numbered?.[1] ?? text };
}

/** The party code of a candidate on no party's ballot: a nonpartisan contest's candidates and write-ins. */
const ND_NO_PARTY: ReadonlySet<string> = new Set(['', 'NON']);

/** The election a recorded date is: the June primary or the November general (`hidElectionType`). */
export function ndElectionLabel(date: string): 'Primary' | 'General' {
  return date.slice(5, 7) === '06' ? 'Primary' : 'General';
}

const ND_JUNE_TRAILING_MODIFIER =
  /(?:\s*[-,]\s*|\s+)(?:nonpartisan|\(nonpartisan\)|full term|\(full term\)|unexpired \d+[- ]year(?: term)?|\d+[- ]year unexpired(?: term)?|unexpired(?: term)?|\(unexpired(?: \d+[- ]year)?(?: term)?\)|\d+[- ]year(?: full)? term|\(\d+[- ]year(?: full)? term\)|short term|\(short term\))$/iu;

const ND_JUNE_MEASURE_MARKER =
  /\b(?:measure|minutes|publication|publishing|levy|bond|tax|charter|question|dissolve|increase|reduction|amend|referendum|proposition|sales|newspaper)\b/iu;

/**
 * Nonpartisan local offices whose June even-year vote is a final election rather than a primary
 * nomination: cities (N.D.C.C. § 40-21-02), park districts (§ 40-49-07), school boards
 * (§ 15.1-09-09), municipal judges (§ 40-14-01), and Southwest Water Authority (§§ 61-24.5-06,
 * 61-24.5-07). County, legislative, judicial, statewide, and Garrison Diversion contests in June
 * remain primary nominations.
 */
const ND_JUNE_FINAL_OFFICE =
  /^(?:mayor|commission president|president(?:,? | of (?:the )?)?(?:board of )?city commissions?(?:ers)?|city commission president|municipal judge|(?:(?:member(?:,?\s*|\s*-\s*))?(?:city )?(?:council ?members?|council|board of city commissioners|city commissioners?|city commission)|commissioners?|(?:city )?alderm[ae]n|(?:city )?alderpersons?|city council alderm[ae]n)(?:(?:,? | - | )?(?:at[- ]large|(?:ward|district) 0*\d{1,2}))?|(?:board of )?park (?:district |board )?(?:commissioners?|board(?: members?)?|members?)|(?:commissioners?|members?)(?:,?\s*|\s*-\s*)park (?:district|board)|(?:(?:member(?:,?\s*|\s*-\s*))?(?:(?:rural|city|at[- ]large)\s+)?(?:public )?school (?:board|district board)(?: members?| directors?)?|school (?:board )?directors?|board of education(?: members?)?)(?:\b.*)?|director(?:,?\s*|\s*-\s*)southwest water authority|southwest water authority director)$/iu;

/** True when a June North Dakota contest elects its winner outright rather than nominating for November. */
export function isNdJuneFinalContest(contestName: string, partyCode?: string | null): boolean {
  const party = (partyCode ?? '').trim();
  if (party !== '' && !ND_NO_PARTY.has(party)) return false;
  let text = contestName.trim().replace(/\s+/gu, ' ');
  if (text === '' || ND_JUNE_MEASURE_MARKER.test(text)) return false;
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(ND_JUNE_TRAILING_MODIFIER, '').trim();
    if (next === text) break;
    text = next;
  }
  return ND_JUNE_FINAL_OFFICE.test(text);
}

/**
 * The election kind label of one North Dakota contest: November is always General; in June, city,
 * park, school, municipal judge, and Southwest Water Authority contests are final (General), while
 * federal, statewide, legislative, court, county, and Garrison Diversion contests are Primary.
 */
export function ndContestElectionLabel(
  date: string,
  contestName: string,
  partyCode?: string | null,
): 'Primary' | 'General' {
  if (ndElectionLabel(date) === 'General') return 'General';
  return isNdJuneFinalContest(contestName, partyCode) ? 'General' : 'Primary';
}

/**
 * The tallies of one All Contests CSV: one contest per name, area and vote-for count, its rows
 * already totals. In a primary each party's candidates for an office are that party's contest (the
 * row's party code); a nonpartisan contest's candidates carry no party.
 */
export function parseNdText(text: string, date: string): readonly ContestTally[] {
  const label = ndElectionLabel(date);
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...cells] = rows;
  if (
    header === undefined ||
    header.length !== ND_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cell.trim() !== ND_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  // A county breakdown's rows end with an empty cell after the county (a trailing comma).
  const body = cells.map((row) => {
    const extra = row.length - ND_RESULTS_COLUMNS.length;
    if (extra === 0) return row;
    if (extra === 1 && (row.at(-1) ?? '').trim() === '') return row.slice(0, -1);
    throw new ResultsFormatError(SOURCE_ID, 'a row has more or fewer cells than the header');
  });
  // The All Contests export gives statewide totals, or, for the site's default election, each
  // county's votes of every contest (the county column), which are summed: never the two mixed.
  const breakdowns = new Set(body.map((row) => (row[8] ?? '').trim() !== ''));
  if (breakdowns.size > 1) {
    throw new ResultsFormatError(SOURCE_ID, 'totals and county rows are mixed');
  }
  const contests = new Map<string, ContestAccumulator>();
  for (const [contestCell, party, areaCell, candidate, voteFor, votes] of body) {
    const contestName = (contestCell ?? '').trim().replace(/\s+/gu, ' ');
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const area = (areaCell ?? '').trim().replace(/\s+/gu, ' ');
    const { districtText, jurisdictionText } = ndArea(area);
    const partyCode = (party ?? '').trim();
    const primaryParty = label === 'Primary' && !ND_NO_PARTY.has(partyCode) ? partyCode : null;
    const contestLabel = ndContestElectionLabel(date, contestName, partyCode);
    // A city's or park district's regular seats and an unexpired seat on one ballot share the
    // contest's name and area and differ in their vote-for counts: each is a contest of its own.
    const key = [contestName, area, primaryParty ?? '', (voteFor ?? '').trim()].join('\u0000');
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText,
        partyText: primaryParty,
        electionLabel: contestLabel,
      });
      contests.set(key, contest);
    }
    contest.add({
      choice: (candidate ?? '').trim().replace(/\s+/gu, ' '),
      namedWriteIn: null,
      partyText: partyCode || null,
      votes: countCell(SOURCE_ID, votes) ?? 0,
      place: jurisdictionText,
      magnitude: countCell(SOURCE_ID, voteFor),
    });
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID)));
}

/** A browser session for one export: the form steps and its close. */
export type NdResultsSession = Pick<FormBrowserSession, 'exportAfterChoices' | 'close'>;

/**
 * What the reader's fetch needs from outside: whether the run has a browser, and a browser session
 * of the fetch layer, only the results host reached. Its route decision records robots.txt and
 * refuses nothing for it (D-982); a challenge stops the host.
 */
export type NdResultsDeps = {
  readonly hasBrowser: (ctx: RunContext) => boolean;
  readonly openSession: (ctx: RunContext) => Promise<NdResultsSession>;
};

/** The run's fetcher when it is the pipeline's (it is for every command that fetches), else null. */
function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

export const ND_LIVE_DEPS: NdResultsDeps = {
  // The results workflow's browser job runs with it (PIPELINE_BROWSER, D-1005); the other jobs read
  // what that job stored.
  hasBrowser: (ctx) => ctx.env.PIPELINE_BROWSER === true,
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.fetcher);
    if (fetcher === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_pipeline_fetcher');
    }
    return openBrowserSession(fetcher, ctx.log, { hosts: [HOST] });
  },
};

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The export pressed in the session; a refusal or a failed press is a ResultsFetchError. */
async function pressExport(
  ctx: RunContext,
  deps: NdResultsDeps,
  pageUrl: string,
): Promise<Uint8Array> {
  let session: NdResultsSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    // A refused host is the source's refusal (the window path counts it, D-331), not a failure.
    if (error instanceof ResultsFetchError || error instanceof ForbiddenHostError) throw error;
    throw new ResultsFetchError(SOURCE_ID, 'browser_unavailable');
  }
  try {
    const result = await session.exportAfterChoices({
      pageUrl,
      state: 'ND',
      choices: [],
      presses: [ND_FORMAT_CHOICE],
      buttonText: ND_EXPORT_CONTROL,
    });
    return result.bytes;
  } catch (error) {
    if (error instanceof BrowserExportError) {
      throw new ResultsFetchError(SOURCE_ID, `${error.result}:${error.reason}`);
    }
    throw error;
  } finally {
    await session.close();
  }
}

/** The North Dakota reader with its own browser session dependency. */
export function createNdResults(deps: NdResultsDeps): HistorySource {
  const source: HistorySource = {
    id: SOURCE_ID,
    state: 'ND',
    status: 'export',
    certifiedLabel: ND_CERTIFIED_LABEL,
    backfillListedDates: true,
    // 4: classify June city, park, school, municipal judge, and Southwest Water contests as General.
    parserVersion: 4,

    listDates(): Promise<readonly string[] | null> {
      // The elections recorded from the Secretary of State's results page: no request.
      return Promise.resolve(Object.keys(ND_ELECTIONS).sort());
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const pageUrl = ndExportPageUrl(date);
      if (pageUrl === null) return null;
      // The export comes back only in a browser session: a run with none asks for nothing, and the
      // date's stored export, if any, is read.
      if (!deps.hasBrowser(ctx)) {
        ctx.log.warn('results_export.no_browser', {
          state: 'ND',
          source: SOURCE_ID,
          election_date: date,
          reason: 'no_browser',
          host: HOST,
        });
        return null;
      }
      const page = await fetchPage(ctx, source, pageUrl);
      if (page === null) return null;
      if (ndPageElection(decodeText(page.bytes))?.date !== date) {
        throw new ResultsFetchError(SOURCE_ID, 'election_not_on_page', HOST);
      }
      const bytes = await pressExport(ctx, deps, pageUrl);
      const sha256 = sha256Of(bytes);
      // A postback has no validators: an unchanged answer is not stored again.
      if (previous !== null && previous.sha256 === sha256 && previous.url === pageUrl) return null;
      const key = exportKey(source, date, ctx.today, storedFileName(`all-contests-${date}.csv`));
      const written = await ctx.bucket.putBytes(key, bytes, 'text/csv');
      const fetchedAt = ctx.now.toISOString();
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: pageUrl,
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        date,
        objectKey: key,
        url: pageUrl,
        sha256: written.sha256,
        etag: null,
        lastModified: null,
        fetchedAt,
      };
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseNdText(decodeText(raw), date));
    },

    certifiedLabelFor(stored: StoredExport): string | null {
      return ndCertifiedLabel(stored.date);
    },

    certifiedLabelUrl(stored: StoredExport): string {
      // The export page's heading carries the label.
      return stored.url;
    },
  };
  return source;
}

export const ndResults: HistorySource = createNdResults(ND_LIVE_DEPS);
