// The FEC adapter (PIPE-adapter-fec, P8-51): the all-candidates file of the current two-year cycle,
// read for its House and Senate candidates. Every row is a registered campaign committee
// (`committee_registered`, R-002), never a filing for office. The file holds no address, phone or
// email; no money column is read here (D-324). The adapter reads no environment variable and makes no
// request but the bulk file's, which needs no key: no FEC API request is made.
import { novemberElectionDay } from '@citizenrun/rules';
import { localDateTimeIn, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { loadSources } from '../../../lib/data-files.ts';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { listZip, openZipEntry } from '../../../lib/zip.ts';
import type { DatasetFileResult } from '../../../sources/dataset.ts';
import { datasetTempFile, ensureDatasetFile } from '../../../sources/dataset.ts';
import { FEC_WEBALL_DATASET, parseWeballFullLine } from '../../../sources/fec.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FetchFailureReason,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { resolveFecOffice } from './contest-map.ts';
import { FEC_STATUS, fecParty } from './status-map.ts';

export const FEC_SOURCE_ID = 'fec';

/** The zone whose calendar date is the matcher's today: the last zone where a day ends. */
export const FEC_TODAY_ZONE = 'Pacific/Pago_Pago';

/** The candidate's page on the FEC's site (P8-24). */
export function fecCandidateUrl(candId: string): string {
  return `https://www.fec.gov/data/candidate/${candId}/`;
}

/**
 * The two-year cycle whose file is read: Y = year(today) when even, else year(today) + 1; Y + 2 once
 * today is after the general election of Y. `today` is the Pacific/Pago_Pago calendar date of the
 * run's `now`, the matcher's today, never the UTC date (PIPE-adapter-fec, "Cycle").
 */
export function fecCycle(today: string): number {
  const year = Number(today.slice(0, 4));
  const even = year % 2 === 0 ? year : year + 1;
  return today > novemberElectionDay(even) ? even + 2 : even;
}

/** The URL and file name of a cycle's file from the `fec` entry's `url_template`. */
export function fecFile(urlTemplate: string, cycle: number): { url: string; file: string } {
  const yy = String(cycle % 100).padStart(2, '0');
  return {
    url: urlTemplate.replaceAll('{yyyy}', String(cycle)).replaceAll('{yy}', yy),
    file: `weball${yy}.zip`,
  };
}

/** The 50 states and the District of Columbia; territories are not loaded (R-013). */
const LOADED_STATES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((state) => state.code));

const DISALLOWED: ReadonlySet<string> = new Set([
  'robots',
  'robots_unavailable',
  'blocked_host',
  'daily_cap',
  'election_night',
  'not_https',
  'retry_later',
]);

/** The FilingFetchError of a dataset file the run could not get. */
function fetchFailure(result: Exclude<DatasetFileResult, { key: string }>): FilingFetchError {
  if ('needsSeed' in result) {
    return new FilingFetchError('fetch_failed', 'the answer was a page, not the file');
  }
  let reason: FetchFailureReason = 'fetch_failed';
  if (result.failed === 'challenge') {
    reason = 'challenge';
  } else if (DISALLOWED.has(result.failed)) {
    reason = 'disallowed';
  }
  return new FilingFetchError(reason);
}

async function urlTemplateOfSource(): Promise<string> {
  const entry = (await loadSources()).find((source) => source.id === FEC_SOURCE_ID);
  if (entry?.url_template === undefined) {
    throw new FilingFetchError('fetch_failed', 'the fec source has no url template');
  }
  return entry.url_template;
}

/** The one `.txt` member of a stored zip, as bytes. */
async function textMember(ctx: AdapterContext, key: string): Promise<Uint8Array> {
  const temp = await datasetTempFile(ctx.run, key, '.zip');
  try {
    const members = (await listZip(temp.path)).filter((entry) =>
      entry.name.toLowerCase().endsWith('.txt'),
    );
    const [member] = members;
    if (members.length !== 1 || member === undefined) {
      throw new FilingFetchError('fetch_failed', 'the archive has not exactly one text member');
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openZipEntry(temp.path, member.name)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  } finally {
    await temp.remove();
  }
}

/**
 * The adapter's fetch: the cycle's zip through the shared dataset download (one download serves this
 * adapter and the cash step), its text member archived under raw/filings/US/ as the file `parse` reads.
 */
async function fetchFec(
  ctx: AdapterContext,
  deps: { urlTemplate: () => Promise<string> },
): Promise<RawSnapshot> {
  const today = localDateTimeIn(FEC_TODAY_ZONE, ctx.run.now).date;
  const { url, file } = fecFile(await deps.urlTemplate(), fecCycle(today));
  const result = await ensureDatasetFile(ctx.run, {
    dataset: FEC_WEBALL_DATASET,
    edition: ctx.run.today,
    url,
    file,
    // www.fec.gov is a dataset host (PIPE-host-registry): the file is fetched in that class, as the cash step fetches it.
    class: 'dataset',
  });
  if (!('key' in result)) {
    throw fetchFailure(result);
  }
  const body = await textMember(ctx, result.key);
  return putRawSnapshot(ctx.run.bucket, {
    state: 'US',
    source: FEC_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url,
    status: 200,
  });
}

/**
 * The cycle `parse` reads its rows into, from its context only: in a live run (`today` is the UTC
 * date of `checkedAt`) the Pago Pago date of `checkedAt`, as `fetch` computes it; in a replay, whose
 * `today` is the replayed day, `today`.
 */
export function parseCycle(parse: ParseContext): number {
  if (parse.today === parse.checkedAt.slice(0, 10)) {
    return fecCycle(localDateTimeIn(FEC_TODAY_ZONE, new Date(parse.checkedAt)).date);
  }
  return fecCycle(parse.today);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Two rows of one key that agree on every field but the candidate page (two committee ids of one candidate). */
function sameCandidacy(a: AllowedFilingRow, b: AllowedFilingRow): boolean {
  return JSON.stringify({ ...a, source_url: '' }) === JSON.stringify({ ...b, source_url: '' });
}

/** Pure: the text of the all-candidates file to House and Senate rows of the 50 states and DC. */
export function parseFec(raw: Uint8Array, parse: ParseContext): ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not the all-candidates file');
  }
  const cycle = parseCycle(parse);
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      continue;
    }
    const parsed = parseWeballFullLine(line);
    if (!parsed.ok) {
      // A line with another field count fails the file (PIPE-results-money).
      throw new FilingFormatError('a line of the file does not have 30 fields');
    }
    const cells = parsed.row;
    const candId = cells.CAND_ID.trim();
    const kind = candId.charAt(0);
    const state = cells.CAND_OFFICE_ST.trim();
    if ((kind !== 'H' && kind !== 'S') || !LOADED_STATES.has(state)) {
      continue;
    }
    const code = cells.CAND_PTY_AFFILIATION.trim();
    if (code !== '') {
      partyLabels.add(code);
    }
    const name = cells.CAND_NAME.trim();
    const district = cells.CAND_OFFICE_DISTRICT.trim();
    if (name === '' || !/^[A-Z0-9]{9}$/u.test(candId)) {
      errors++;
      continue;
    }
    const party = fecParty(code);
    const contest = resolveFecOffice({ kind, state, district, cycle, party }, parse);
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'last_first'),
      office_text: `${kind}|${state}|${district}`,
      district_text: district === '' ? null : district,
      jurisdiction_text: state,
      party,
      filed_on: null,
      status: FEC_STATUS,
      election_date: contest.electionDate,
      source_url: fecCandidateUrl(candId),
    };
    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      // A cell that carries contact data (a phone number typed into a name) never leaves the parser (D-084).
      errors++;
      continue;
    }
    const key = filingKey({
      state,
      source: FEC_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, {
        row,
        electionKind: contest.electionKind,
        officeHint: contest.officeSlug,
        facts: [],
      });
    } else if (!sameCandidacy(seen.row, row)) {
      // One key, two different rows: the first is kept and the copy that disagrees is counted.
      errors++;
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** The adapter with its own source of the URL template, or `data/sources.yaml`'s `fec` entry when null. */
export function createFec(deps: { urlTemplate: (() => Promise<string>) | null }): FilingAdapter {
  const urlTemplate = deps.urlTemplate ?? urlTemplateOfSource;
  return {
    id: FEC_SOURCE_ID,
    state: 'US',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchFec(ctx, { urlTemplate }),
    parse: parseFec,
  };
}

/** The FEC adapter; its fetch reads the URL template of the `fec` entry of `data/sources.yaml`. */
export const fecAdapter: FilingAdapter = createFec({ urlTemplate: null });
