// South Dakota's official statewide and legislative election results (`sd-sos-results` and
// `sd-sos-results-leg`): the Secretary of State's results portal (`electionresults.sd.gov`), whose
// historical election IDs (`eid`) are listed on `sdsos.gov/elections-voting/election-resources/
// election-history/`. Statewide races live at `/resultsSW.aspx?type=SWR&map=CTY[&eid=<id>]` and
// legislative races at `/resultsSW.aspx?type=LEG&map=DIST[&eid=<id>]`, each server-rendered as
// structured contest cards with candidate names, parties, and vote totals.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export type SdPart = 'statewide' | 'legislative';

const PART_IDS: Readonly<Record<SdPart, string>> = {
  statewide: 'sd-sos-results',
  legislative: 'sd-sos-results-leg',
};

export const SOURCE_IDS = [PART_IDS.statewide, PART_IDS.legislative] as const;

const HOST_URL = 'https://electionresults.sd.gov';

/**
 * Verified South Dakota elections by ISO date: `eid` is the portal's election ID, or `null` for
 * the portal's active default election (verified by checking the rendered election-date heading).
 */
export const SD_ELECTIONS: Readonly<
  Record<string, { readonly eid: string | null; readonly hasLeg: boolean }>
> = Object.freeze({
  '2018-06-05': { eid: '290', hasLeg: true },
  '2018-11-06': { eid: '291', hasLeg: true },
  '2020-06-02': { eid: '362', hasLeg: true },
  '2020-11-03': { eid: '422', hasLeg: true },
  '2022-06-07': { eid: '470', hasLeg: true },
  '2022-11-08': { eid: '471', hasLeg: true },
  '2024-06-04': { eid: '651', hasLeg: true },
  '2024-11-05': { eid: '684', hasLeg: true },
  '2026-06-02': { eid: '773', hasLeg: true },
  '2026-07-28': { eid: '801', hasLeg: false },
  '2026-11-03': { eid: null, hasLeg: true },
});

/** Builds the server-rendered results URL for a South Dakota election date and part. */
export function sdResultsUrl(date: string, part: SdPart): string | null {
  const entry = SD_ELECTIONS[date];
  if (entry === undefined) return null;
  if (part === 'legislative' && !entry.hasLeg) return null;
  const query = part === 'statewide' ? 'type=SWR&map=CTY' : 'type=LEG&map=DIST';
  return entry.eid === null
    ? `${HOST_URL}/resultsSW.aspx?${query}`
    : `${HOST_URL}/resultsSW.aspx?${query}&eid=${entry.eid}`;
}

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const HEADING_DATE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/iu;
const DISTRICT_SUFFIX = /\s+-\s+(District\s+\d+[A-Z]?)$/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;

/** Extracts the ISO election date from a South Dakota results heading (`General Election November 5, 2024`). */
export function parseSdHeadingDate(heading: string): string | null {
  const match = HEADING_DATE.exec(heading);
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  if (month === undefined) return null;
  const day = (match[2] ?? '').padStart(2, '0');
  const year = match[3] ?? '';
  return `${year}-${month}-${day}`;
}

function parseVotes(sourceId: string, raw: string): number {
  const stripped = cleanCell(raw).replace(/,(?=\d{3}(?:\D|$))/gu, '');
  const count = countCell(sourceId, stripped);
  if (count === null) {
    throw new ResultsFormatError(sourceId, 'a candidate card has no vote total');
  }
  return count;
}

/**
 * Parses one South Dakota `resultsSW.aspx` HTML page into contest tallies. Validates that the
 * page's election-date heading matches `date` when a heading date is printed, preventing a default
 * portal URL from silently attributing a future election to an earlier date.
 */
export function parseSdHtml(html: string, date: string, part: SdPart): readonly ContestTally[] {
  const sourceId = PART_IDS[part];
  const $ = load(html);

  const heading = $('h2')
    .toArray()
    .map((el) => {
      const text = cleanCell($(el).text()).replace(/\s+/gu, ' ');
      return { label: text, date: parseSdHeadingDate(text) };
    })
    .find((item) => item.date !== null);
  const electionLabel: string | null = heading?.label ?? null;
  const headingDate: string | null = heading?.date ?? null;

  if (headingDate !== null && headingDate !== date) {
    throw new ResultsFormatError(
      sourceId,
      'the page election date does not match the requested date',
    );
  }

  const cards = $('div.wrapper-inside.wrapper-border');
  if (cards.length === 0) {
    throw new ResultsFormatError(sourceId, 'the page holds no contest result cards');
  }

  const isPrimary = electionLabel !== null && PRIMARY_LABEL.test(electionLabel);
  const tallies: ContestTally[] = [];

  cards.each((_, card) => {
    const titleNode = $(card).find('.display-results-box-a h1').first().clone();
    titleNode.find('.recount-text').remove();
    const rawTitle = cleanCell(titleNode.text()).replace(/\s+/gu, ' ');
    if (rawTitle === '') return;

    let contestName = rawTitle;
    let districtText: string | null = null;
    const distMatch = DISTRICT_SUFFIX.exec(rawTitle);
    if (distMatch?.[1] !== undefined) {
      districtText = distMatch[1].trim();
      contestName = rawTitle.slice(0, distMatch.index).trim();
    }

    const buttonParty = cleanCell($(card).find('input.export-button[party]').first().attr('party'));
    const candidateRows: { name: string; party: string | null; votes: number }[] = [];

    $(card)
      .find('.section.group')
      .each((__, group) => {
        const nameBox = $(group).find('.display-results-box-d');
        const voteBox = $(group).find('.display-results-box-f');
        if (nameBox.length === 0 || voteBox.length === 0) return;
        const name = cleanCell(nameBox.find('h1').first().text()).replace(/\s+/gu, ' ');
        if (name === '') return;
        const party = cleanCell(nameBox.find('h2').first().text()).replace(/\s+/gu, ' ') || null;
        const votes = parseVotes(sourceId, voteBox.find('h1').first().text());
        candidateRows.push({ name, party, votes });
      });

    if (candidateRows.length === 0) return;

    let partyText: string | null = null;
    if (isPrimary) {
      if (buttonParty !== '') {
        partyText = buttonParty;
      } else {
        const parties = new Set(
          candidateRows.map((c) => c.party).filter((p): p is string => p !== null),
        );
        const [only] = parties;
        if (parties.size === 1 && only !== undefined) partyText = only;
      }
    }

    const accumulator = new ContestAccumulator(contestName, {
      districtText,
      partyText,
      electionLabel,
    });
    for (const candidate of candidateRows) {
      accumulator.add({
        choice: candidate.name,
        namedWriteIn: null,
        partyText: candidate.party,
        votes: candidate.votes,
        place: null,
        magnitude: null,
      });
    }
    tallies.push(accumulator.tally(sourceId));
  });

  if (tallies.length === 0) {
    throw new ResultsFormatError(sourceId, 'the page held no readable candidate contests');
  }
  return sortTallies(tallies);
}

function sdSource(part: SdPart): StateResultsSource {
  const source: StateResultsSource = {
    id: PART_IDS[part] as ResultsSourceId,
    state: 'SD',
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: null,
    parserVersion: 1,

    listDates(): Promise<readonly string[] | null> {
      const dates = Object.entries(SD_ELECTIONS)
        .filter(([, meta]) => part === 'statewide' || meta.hasLeg)
        .map(([date]) => date)
        .sort();
      return Promise.resolve(dates);
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const url = sdResultsUrl(date, part);
      if (url === null) return null;
      return downloadExport(ctx, source, {
        date,
        url,
        fileName: `sd-${date}-${part}.html`,
        previous,
      });
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseSdHtml(decodeText(raw), date, part));
    },
  };
  return source;
}

/** Statewide races first, then legislative district races. */
export const SD_SOURCES: readonly StateResultsSource[] = [
  sdSource('statewide'),
  sdSource('legislative'),
];

export const SOURCE: StateResultsSource = SD_SOURCES[0] ?? sdSource('statewide');
