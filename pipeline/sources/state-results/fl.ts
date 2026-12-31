// Florida Division of Elections tab-delimited results export reader for official public
// statewide and multi-county contest returns.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { daysBefore, novemberElectionDay, rulesFor } from '@citizenrun/rules';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { choiceRole } from './aggregate.ts';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ExportSidecarSchema, EXPORT_MAX_BYTES, exportKey, verifiedAtOf } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['fl-dos-results'] as const;

const SOURCE_ID = 'fl-dos-results';

/** First even election year listed for Florida results downloads. */
export const FL_HISTORY_FROM = 2020;

/** Weekly check interval (7 days) because the host returns HTTP 500 for unpublished dates. */
export const FL_CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export const FL_DOWNLOAD_BASE_URL = 'https://results.elections.myflorida.com/downloadresults.asp';

const FlCheckMarkerSchema = z.strictObject({
  checked_at: IsoInstantSchema,
  status: z.enum(['stored', 'unpublished', 'mismatched_date']),
});

const FL_HOUSE_SEAT = {
  state: 'FL',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: 'fl_biennial',
  trackSet: 'fl_federal',
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
} as const;

/** Florida primary date for an even year (Fla. Stat. 100.061: Tuesday 11 weeks before general). */
export function flPrimaryDate(year: number): string | null {
  if (year % 2 !== 0 || year < FL_HISTORY_FROM) return null;
  let contests;
  try {
    contests = rulesFor('FL')?.contests({ office: FL_HOUSE_SEAT, year }) ?? [];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return daysBefore(novemberElectionDay(year), 77);
  }
  const dates = new Set(contests.filter((c) => c.kind === 'primary').map((c) => c.date));
  const [only] = dates;
  return dates.size === 1 && only !== undefined ? only : daysBefore(novemberElectionDay(year), 77);
}

/** Sorted Florida primary and general election dates up to `today` (`YYYY-MM-DD`). */
export function flElectionDatesUpTo(today: string): readonly string[] {
  const lastYear = Number(today.slice(0, 4));
  const dates: string[] = [];
  for (let year = FL_HISTORY_FROM; year <= lastYear; year += 2) {
    const primary = flPrimaryDate(year);
    if (primary !== null && primary <= today) dates.push(primary);
    const general = novemberElectionDay(year);
    if (general <= today) dates.push(general);
  }
  return dates.sort();
}

/** Builds Florida's downloadresults.asp URL with `ElectionDate=M/D/YYYY&DATAMODE=`. */
export function flExportUrl(date: string): string | null {
  if (!IsoDateSchema.safeParse(date).success) return null;
  const [yearPart, monthPart, dayPart] = date.split('-');
  const year = Number(yearPart);
  const month = Number(monthPart);
  const day = Number(dayPart);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  return `${FL_DOWNLOAD_BASE_URL}?ElectionDate=${String(month)}/${String(day)}/${String(year)}&DATAMODE=`;
}

function flCheckMarkerKey(date: string): string {
  return `pipeline-state/results/FL/last-checked-${date}.json`;
}

/** Extracts the embedded election date(s) from a Florida TSV results export (`YYYY-MM-DD`). */
export function extractFlExportDates(text: string): ReadonlySet<string> {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const headerLine = lines[0];
  if (headerLine === undefined) return new Set();
  const header = headerLine.split('\t');
  if (
    header.length !== FL_RESULTS_HEADER.length ||
    !header.every((cell, index) => cell === FL_RESULTS_HEADER[index])
  ) {
    return new Set();
  }
  const dates = new Set<string>();
  for (const line of lines.slice(1)) {
    const firstCell = line.split('\t', 1)[0];
    if (firstCell === undefined) continue;
    const iso = parseFlDate(cleanCell(firstCell));
    if (iso !== null) dates.add(iso);
  }
  return dates;
}

export const FL_RESULTS_HEADER = [
  'ElectionDate',
  'PartyCode',
  'PartyName',
  'RaceCode',
  'OfficeDesc',
  'CountyCode',
  'CountyName',
  'Juris1num',
  'Juris2num',
  'Precincts',
  'PrecinctsReporting',
  'CanNameLast',
  'CanNameFirst',
  'CanNameMiddle',
  'CanVotes',
] as const;

const NON_PARTY_CODES: ReadonlySet<string> = new Set(['', 'NOP', 'NPA', 'WRI']);

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'YES FOR APPROVAL',
  'NO FOR REJECTION',
]);

function parseFlDate(value: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(value);
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isNovemberGeneral(electionDate: string): boolean {
  const iso = parseFlDate(electionDate);
  if (iso === null) return false;
  const year = Number(iso.slice(0, 4));
  return year % 2 === 0 && novemberElectionDay(year) === iso;
}

function flPartyText(partyCode: string, partyName: string): string | null {
  if (NON_PARTY_CODES.has(partyCode.toUpperCase()) || partyName === '') return null;
  return partyName;
}

function flDistrictText(juris1: string, juris2: string): string | null {
  if (juris1 !== '' && juris2 !== '') return `${juris1}-${juris2}`;
  if (juris1 !== '') return juris1;
  if (juris2 !== '') return juris2;
  return null;
}

function flCandidateName(first: string, middle: string, last: string): string {
  return [first, middle, last].filter(Boolean).join(' ').replace(/\s+/gu, ' ');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses a Florida Division of Elections tab-delimited results export into contest tallies.
 * County rows are summed per contest; ballot measures and YES/NO retention questions are skipped.
 */
export function parseFlText(text: string): readonly ContestTally[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const headerLine = lines[0];
  if (headerLine === undefined) {
    throw new ResultsFormatError(SOURCE_ID, 'the results file is empty');
  }
  const header = headerLine.split('\t');
  if (
    header.length !== FL_RESULTS_HEADER.length ||
    !header.every((cell, index) => cell === FL_RESULTS_HEADER[index])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the results file has an unexpected header');
  }

  const contests = new Map<string, { contest: ContestAccumulator; choices: Set<string> }>();
  for (const line of lines.slice(1)) {
    const cells = line.split('\t');
    if (cells.length !== FL_RESULTS_HEADER.length) {
      throw new ResultsFormatError(SOURCE_ID, 'a row does not match the header column count');
    }
    const electionDate = cleanCell(cells[0]);
    const partyCode = cleanCell(cells[1]);
    const partyName = cleanCell(cells[2]);
    const raceCode = cleanCell(cells[3]);
    const officeDesc = cleanCell(cells[4]);
    const countyName = cleanCell(cells[6]);
    const juris1 = cleanCell(cells[7]);
    const juris2 = cleanCell(cells[8]);
    const canLast = cleanCell(cells[11]);
    const canFirst = cleanCell(cells[12]);
    const canMiddle = cleanCell(cells[13]);
    const votes = countCell(SOURCE_ID, cells[14]) ?? 0;

    if (officeDesc === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    // Constitutional amendments carry an AM* race code and are not candidate contests.
    if (/^AM\d*$/iu.test(raceCode)) continue;

    const general = isNovemberGeneral(electionDate);
    const partyKey = general ? '' : partyCode.toUpperCase();
    const contestParty = general ? null : flPartyText(partyCode, partyName);
    const candidateParty = flPartyText(partyCode, partyName);
    const districtText = flDistrictText(juris1, juris2);

    const key = `${raceCode}\u0000${officeDesc}\u0000${partyKey}\u0000${juris1}\u0000${juris2}`;
    let entry = contests.get(key);
    if (entry === undefined) {
      entry = {
        contest: new ContestAccumulator(officeDesc, {
          districtText,
          partyText: contestParty,
          electionLabel: null,
        }),
        choices: new Set<string>(),
      };
      contests.set(key, entry);
    }

    const name = flCandidateName(canFirst, canMiddle, canLast);
    if (name !== '') {
      entry.choices.add(name.toUpperCase());
    }
    const isNamedWriteIn =
      partyCode.toUpperCase() === 'WRI' && name !== '' && choiceRole(name) === 'candidate';
    entry.contest.add({
      choice: name,
      namedWriteIn: isNamedWriteIn ? name : null,
      partyText: candidateParty,
      votes,
      place: countyName || null,
      magnitude: null,
    });
  }

  const tallies: ContestTally[] = [];
  for (const { contest, choices } of contests.values()) {
    if (choices.size > 0 && [...choices].every((choice) => QUESTION_CHOICES.has(choice))) {
      continue;
    }
    tallies.push(contest.tally(SOURCE_ID));
  }
  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'FL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    return Promise.resolve(flElectionDatesUpTo(ctx.today));
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const url = flExportUrl(date);
    if (url === null) return null;

    // Enforce weekly check cadence (skip refetch when checked within the last 7 days).
    const nowMs = ctx.now.getTime();
    if (previous !== null && nowMs - Date.parse(verifiedAtOf(previous)) < FL_CHECK_INTERVAL_MS) {
      return null;
    }
    const markerKey = flCheckMarkerKey(date);
    const marker = await ctx.bucket.getJson(markerKey, FlCheckMarkerSchema);
    if (marker !== null && nowMs - Date.parse(marker.checked_at) < FL_CHECK_INTERVAL_MS) {
      return null;
    }

    const condPrev = previous !== null && previous.url === url ? previous : null;
    const fetched = await ctx.fetcher.fetch({
      url,
      class: 'adapter',
      state: 'FL',
      maxBytes: EXPORT_MAX_BYTES,
      ...(condPrev === null
        ? {}
        : { conditional: { etag: condPrev.etag, lastModified: condPrev.lastModified } }),
    });

    const recordCheck = async (status: 'stored' | 'unpublished' | 'mismatched_date') => {
      await ctx.bucket.putJson(
        markerKey,
        { checked_at: ctx.now.toISOString(), status },
        FlCheckMarkerSchema,
      );
    };

    switch (fetched.kind) {
      case 'not_modified': {
        if (condPrev !== null) {
          const verifiedAt = ctx.now.toISOString();
          const sidecarKey = `${condPrev.objectKey}.json`;
          const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
          if (existingSidecar !== null) {
            await ctx.bucket.putJson(
              sidecarKey,
              { ...existingSidecar, verified_at: verifiedAt },
              ExportSidecarSchema,
            );
          }
        }
        await recordCheck('stored');
        return null;
      }
      case 'error': {
        // Florida returns HTTP 500 (or 404) for unpublished dates: handle gracefully without crashing.
        if (fetched.status === 404 || fetched.status === 500) {
          await recordCheck('unpublished');
          return null;
        }
        throw new ResultsFetchError(SOURCE_ID, fetched.reason);
      }
      case 'disallowed':
        throw new ResultsFetchError(SOURCE_ID, fetched.reason);
      case 'challenge':
        throw new ResultsFetchError(SOURCE_ID, 'challenge');
      case 'ok': {
        const raw = await ctx.bucket.getBytes(fetched.cacheKey);
        if (raw === null) {
          throw new ResultsFetchError(SOURCE_ID, 'cache_missing');
        }
        const text = decodeText(raw);
        const embeddedDates = extractFlExportDates(text);
        if (embeddedDates.size === 0) {
          // Empty export or HTML error page served with HTTP 200: treat as unpublished.
          await recordCheck('unpublished');
          return null;
        }
        if (embeddedDates.size !== 1 || !embeddedDates.has(date)) {
          await recordCheck('mismatched_date');
          return null;
        }
        const key = exportKey(SOURCE, date, ctx.today, `fl-${date}.txt`);
        const fetchedAt = ctx.now.toISOString();
        await ctx.bucket.putBytes(key, raw, 'text/tab-separated-values; charset=utf-8');
        await ctx.bucket.putJson(
          `${key}.json`,
          {
            url,
            fetched_at: fetchedAt,
            sha256: fetched.sha256,
            etag: fetched.etag,
            last_modified: fetched.lastModified,
            bytes: raw.byteLength,
          },
          ExportSidecarSchema,
        );
        await recordCheck('stored');
        return {
          date,
          objectKey: key,
          url,
          sha256: fetched.sha256,
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          fetchedAt,
        };
      }
    }
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseFlText(decodeText(raw)));
  },
};
