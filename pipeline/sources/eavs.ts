// The EAC's Election Administration and Voting Survey public datasets (PIPE-registration step 2,
// D-942 O-G): registered voters per reporting jurisdiction, mapped to stage 1's counties and county
// subdivisions by the jurisdiction's code alone, never its name.
import type { Readable } from 'node:stream';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { openZipEntry } from '../lib/zip.ts';
import {
  DatasetUnavailableError,
  datasetEntry,
  datasetTempFile,
  readEditionRecord,
  requireDatasetFile,
} from './dataset.ts';
import type { DatasetUse } from './dataset.ts';
import { bucketKeys } from '../lib/bucket.ts';

export const SOURCE_IDS = ['eavs-2024', 'eavs-2022'] as const;
export type EavsDatasetId = (typeof SOURCE_IDS)[number];

/**
 * The header's first columns, the prefix every edition shares and the reader checks: the code,
 * the jurisdiction's name, the state, and the codebook's items A1a "Total Reg", A1b "Total
 * Active" and A1c "Total Inactive".
 */
export const EAVS_FIELDS = [
  'FIPSCode',
  'Jurisdiction_Name',
  'State_Full',
  'State_Abbr',
  'A1a',
  'A1b',
  'A1c',
] as const;

const CODE = EAVS_FIELDS.indexOf('FIPSCode');
const NAME = EAVS_FIELDS.indexOf('Jurisdiction_Name');
const STATE = EAVS_FIELDS.indexOf('State_Abbr');
const TOTAL = EAVS_FIELDS.indexOf('A1a');
const ACTIVE = EAVS_FIELDS.indexOf('A1b');

/** One edition of the survey: where its file is, the CSV inside it and the year of its count. */
export type EavsEdition = {
  readonly dataset: EavsDatasetId;
  readonly edition: string;
  readonly url: string;
  readonly file: string;
  readonly member: string;
  /** The year of the November general election whose registrations question A1 asks for. */
  readonly surveyYear: number;
};

/** The two editions, newest first (data/sources.yaml rows `eavs-2024` and `eavs-2022`). */
export const EAVS_EDITIONS: readonly EavsEdition[] = [
  {
    dataset: 'eavs-2024',
    edition: '2024',
    url: 'https://www.eac.gov/sites/default/files/2026-02/2024_EAVS_for_Public_Release_nolabel_V2_csv.zip',
    file: '2024_EAVS_for_Public_Release_nolabel_V2_csv.zip',
    member: '2024_EAVS_for_Public_Release_nolabel_V2.csv',
    surveyYear: 2024,
  },
  {
    dataset: 'eavs-2022',
    edition: '2022',
    url: 'https://www.eac.gov/sites/default/files/2023-12/2022_EAVS_for_Public_Release_nolabel_V1.1_CSV.zip',
    file: '2022_EAVS_for_Public_Release_nolabel_V1.1_CSV.zip',
    member: '2022_EAVS_for_Public_Release_nolabel_V1.1_CSV.csv',
    surveyYear: 2022,
  },
];

/**
 * The federal general election day of `year`: the Tuesday next after the first Monday in
 * November (2 U.S.C. 7), as `YYYY-MM-DD`.
 */
export function generalElectionDay(year: number): string {
  const weekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstMonday = 1 + ((8 - weekday) % 7);
  const day = firstMonday + 1;
  return `${String(year)}-11-${String(day).padStart(2, '0')}`;
}

/**
 * The date an edition's count is for (R2): question A1 asks for the people "registered and eligible
 * to vote in the November <year> general election", so the count is dated that election's day.
 */
export function eavsAsOf(edition: Pick<EavsEdition, 'surveyYear'>): string {
  return generalElectionDay(edition.surveyYear);
}

/** A header whose first columns differ from EAVS_FIELDS. */
export class EavsHeaderError extends Error {
  override readonly name = 'EavsHeaderError';
}

/** One jurisdiction row: its code and state as written, its name, and the two counts read. */
export type EavsRow = {
  readonly code: string;
  readonly name: string;
  readonly state: string;
  /** A1a as printed; null when the cell is blank, negative (a missing-value code) or not a count. */
  readonly registered: number | null;
  readonly registeredText: string;
  /** A1b, null on the same terms. */
  readonly active: number | null;
};

const COUNT = /^\d{1,9}$/;

/**
 * Independent city election boards reported on separate rows in EAVS, mapped from their ten-digit
 * place-based EAVS code to their parent five-digit county FIPS code so county registration covers
 * the entire county.
 */
export const EAVS_SPLIT_COUNTY_BOARDS: ReadonlyMap<string, string> = new Map([
  ['1714000000', '17031'], // Chicago -> Cook County, IL
  ['1706613000', '17113'], // Bloomington -> McLean County, IL
  ['1718563000', '17183'], // Danville -> Vermilion County, IL
  ['1722255000', '17163'], // East St. Louis -> St. Clair County, IL
  ['1728326000', '17095'], // Galesburg -> Knox County, IL
  ['1765000000', '17201'], // Rockford -> Winnebago County, IL
  ['2938000000', '29095'], // Kansas City -> Jackson County, MO
]);

/** Parent `tiger:county:<fips>` keys whose EAVS county total is split across county and city board rows. */
export const EAVS_SPLIT_COUNTY_KEYS: ReadonlySet<string> = new Set(
  [...EAVS_SPLIT_COUNTY_BOARDS.values()].map((fips) => `tiger:county:${fips}`),
);

/**
 * Parent county district key (`tiger:county:<5 digits>`) when `code` is one of the seven
 * independent city election boards in `stateFips`, else null.
 */
export function eavsSplitBoardCountyKey(code: string, stateFips: string): string | null {
  const padded = /^\d{9}$/.test(code) ? `0${code}` : code;
  const countyFips = EAVS_SPLIT_COUNTY_BOARDS.get(padded);
  if (countyFips === undefined || !countyFips.startsWith(stateFips)) {
    return null;
  }
  return `tiger:county:${countyFips}`;
}

/** Expected ten-digit city board codes for a split `tiger:county:<fips>` key. */
export function eavsSplitBoardsForCounty(countyKey: string): readonly string[] {
  const fips = countyKey.startsWith('tiger:county:') ? countyKey.slice('tiger:county:'.length) : '';
  const boards: string[] = [];
  for (const [boardCode, parentFips] of EAVS_SPLIT_COUNTY_BOARDS) {
    if (parentFips === fips) boards.push(boardCode);
  }
  return boards;
}

/** A non-negative integer count, or null: the survey codes missing data as -88 and -99. */
export function eavsCount(text: string): number | null {
  const value = text.trim();
  return COUNT.test(value) ? Number(value) : null;
}

/** The jurisdiction rows of an edition's CSV, after an exact check of the first header columns. */
export async function* readEavsRows(csv: Readable): AsyncIterable<EavsRow> {
  let headed = false;
  for await (const { record } of readDelimited(csv, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (!headed) {
      EAVS_FIELDS.forEach((name, i) => {
        const found = (record[i] ?? '').trim();
        if (found !== name) {
          throw new EavsHeaderError(
            `EAVS header column ${String(i + 1)} is ${JSON.stringify(found)}, expected ${name}`,
          );
        }
      });
      headed = true;
      continue;
    }
    const registeredText = (record[TOTAL] ?? '').trim();
    yield {
      code: (record[CODE] ?? '').trim(),
      name: (record[NAME] ?? '').trim(),
      state: (record[STATE] ?? '').trim(),
      registered: eavsCount(registeredText),
      registeredText,
      active: eavsCount(record[ACTIVE] ?? ''),
    };
  }
}

/**
 * The stage 1 district key a jurisdiction code names in the state of `stateFips` (A2 step 2): ten
 * digits of state, county and `00000` is `tiger:county:<5 digits>`; ten digits whose last five are
 * a county subdivision is `tiger:cousub:<10 digits>`. A nine-digit code is a ten-digit code whose
 * leading zero the file dropped. Any other code (Wisconsin's five-digit municipal numbers, a
 * statewide row, another state's code, a county part of `000`) maps to nothing. With `crosswalk`
 * (Connecticut's former-county codes to its planning-region codes), a ten-digit code it holds is
 * read as the code it gives.
 */
export function eavsDistrictKey(
  code: string,
  stateFips: string,
  crosswalk?: ReadonlyMap<string, string>,
): string | null {
  const padded = /^\d{9}$/.test(code) ? `0${code}` : code;
  const digits = crosswalk?.get(padded) ?? padded;
  if (!/^\d{10}$/.test(digits) || digits.slice(0, 2) !== stateFips) {
    return null;
  }
  if (digits.slice(2, 5) === '000') {
    return null;
  }
  return digits.endsWith('00000') ? `tiger:county:${digits.slice(0, 5)}` : `tiger:cousub:${digits}`;
}

/** An edition read for the run: its rows by `State_Abbr`, its proof and its use for `_meta.json`. */
export type EavsEditionRows = {
  readonly edition: EavsEdition;
  readonly byState: ReadonlyMap<string, readonly EavsRow[]>;
  readonly dataset: DatasetUse;
};

/** An edition the run could not read, with the reason. */
export type EavsUnavailable = { readonly edition: EavsEdition; readonly reason: string };

const ZIP_TYPE = /^application\/(zip|x-zip-compressed|x-zip|octet-stream)\b/i;

/**
 * The key of the edition's stored zip: with `fetch`, after a conditional request (falling back to
 * the stored copy when the request fails); without it, the stored copy only. Null with the reason
 * when there is none.
 */
async function editionFile(
  ctx: RunContext,
  edition: EavsEdition,
  fetch: boolean,
): Promise<{ key: string } | { reason: string }> {
  const opts = {
    dataset: edition.dataset,
    edition: edition.edition,
    url: edition.url,
    file: edition.file,
    expectContentType: ZIP_TYPE,
  };
  if (fetch) {
    try {
      return { key: await requireDatasetFile(ctx, opts) };
    } catch (error) {
      if (error instanceof DatasetUnavailableError) {
        return { reason: error.reason };
      }
      throw error;
    }
  }
  const record = await readEditionRecord(ctx, edition.dataset, edition.edition);
  const key = bucketKeys.dataset(edition.dataset, edition.edition, edition.file);
  if (
    record?.files.some((file) => file.name === edition.file) !== true ||
    (await ctx.bucket.head(key)) === null
  ) {
    return { reason: 'not_fetched' };
  }
  return { key };
}

async function readEdition(
  ctx: RunContext,
  edition: EavsEdition,
  fetch: boolean,
): Promise<EavsEditionRows | EavsUnavailable> {
  const found = await editionFile(ctx, edition, fetch);
  if ('reason' in found) {
    ctx.log.warn('eavs.unavailable', { dataset: edition.dataset, reason: found.reason });
    return { edition, reason: found.reason };
  }
  const temp = await datasetTempFile(ctx, found.key, '.zip');
  const byState = new Map<string, EavsRow[]>();
  let rows = 0;
  try {
    for await (const row of readEavsRows(await openZipEntry(temp.path, edition.member))) {
      rows += 1;
      const list = byState.get(row.state) ?? [];
      list.push(row);
      byState.set(row.state, list);
    }
  } finally {
    await temp.remove();
  }
  ctx.log.info('eavs.read', { dataset: edition.dataset, rows, states: byState.size });
  return {
    edition,
    byState,
    dataset: datasetEntry(ctx, edition.dataset, edition.edition),
  };
}

const runEditions = new WeakMap<
  RunContext,
  Map<string, Promise<EavsEditionRows | EavsUnavailable>>
>();

/**
 * Every edition of EAVS_EDITIONS, each read once per run (the file is national; every state of the
 * run reads its own rows from it). `fetch` is the first call's.
 */
export function loadEavs(
  ctx: RunContext,
  fetch: boolean,
): Promise<readonly (EavsEditionRows | EavsUnavailable)[]> {
  let cache = runEditions.get(ctx);
  if (cache === undefined) {
    cache = new Map();
    runEditions.set(ctx, cache);
  }
  const editions = cache;
  return Promise.all(
    EAVS_EDITIONS.map((edition) => {
      let read = editions.get(edition.dataset);
      if (read === undefined) {
        read = readEdition(ctx, edition, fetch);
        editions.set(edition.dataset, read);
      }
      return read;
    }),
  );
}
