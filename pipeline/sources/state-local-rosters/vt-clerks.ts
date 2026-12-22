// Vermont Secretary of State Town/City Clerks and Treasurers Excel workbooks
// (`outside.vermont.gov/dept/sos/Elections_Division/voters/`).
// Both files are published publicly by the Elections Division (`robots.txt` absent on
// `outside.vermont.gov`; Vermont state portal policies place no restriction on reuse of
// public records). All contact columns (`Email`, `Phone Number`, `Fax Number`, `Office Address`,
// `Mailing Address`, `Hours of Operation`) are discarded at parse time, and every emitted row
// passes `cleanRows`.
import { Readable } from 'node:stream';
import type { RunContext } from '../../lib/runner.ts';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const VT_TOWN_CLERKS_URL =
  'https://outside.vermont.gov/dept/sos/Elections_Division/voters/vermont_town_clerk_contact_information.xlsx';
export const VT_TOWN_TREASURERS_URL =
  'https://outside.vermont.gov/dept/sos/Elections_Division/voters/vermont_town_treasurer_contact_information.xlsx';

export const VT_CLERKS_TREASURERS: DirectorySource = {
  key: 'vt-sos-clerks-treasurers',
  state: 'VT',
  name: 'Vermont Secretary of State Town & City Clerks and Treasurers',
  publisher: 'Vermont Secretary of State',
  url: VT_TOWN_CLERKS_URL,
  hosts: ['outside.vermont.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.vermont.gov/policies',
    sentence: 'Public municipal officer records; state portal policies do not restrict reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'asOf'],
  notes:
    'Sitting Vermont town and city clerks and treasurers from the two official Elections Division Excel workbooks on outside.vermont.gov; streamed in memory with all email, phone, fax, street address and hours columns discarded at parse.',
};

const VT_CITIES: ReadonlySet<string> = new Set([
  'barre',
  'burlington',
  'essex junction',
  'montpelier',
  'newport',
  'rutland',
  'st. albans',
  'south burlington',
  'vergennes',
  'winooski',
]);

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|assistant|deputy|tbd|pending|unknown|n\/a|none|contact\s+town\s+clerk)\b/iu;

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

function cellText(value: XlsxValue): string {
  if (value === null || typeof value === 'boolean') return '';
  if (typeof value === 'string') return words(value);
  return String(value);
}

function parseLastUpdated(line: string): string | null {
  const match = /Last\s+Updated:\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/iu.exec(line);
  if (!match) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  const year = match[3];
  if (!month || !year) return null;
  const day = String(Number(match[2])).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Normalizes a Vermont municipality cell into canonical Census-style name + kind. */
export function parseVtMunicipality(
  rawName: string,
  rawTitle: string,
): { readonly name: string; readonly kind: 'city' | 'township' } | null {
  let base = words(rawName).replace(/^Saint\s+/iu, 'St. ');
  if (base === '') return null;

  let explicitCity = false;
  let explicitTown = false;
  if (/\s+City$/iu.test(base)) {
    explicitCity = true;
    base = words(base.replace(/\s+City$/iu, ''));
  } else if (/\s+Town$/iu.test(base)) {
    explicitTown = true;
    base = words(base.replace(/\s+Town$/iu, ''));
  }
  if (base === '') return null;

  const isCity =
    explicitCity ||
    (!explicitTown && (/^City\s+Clerk$/iu.test(rawTitle) || VT_CITIES.has(base.toLowerCase())));

  return isCity
    ? { name: `${base} city`, kind: 'city' }
    : { name: `${base} town`, kind: 'township' };
}

/** Maps a Vermont clerk/treasurer row to the exact canonical office title in `vt/municipal.yaml`. */
export function vtClerkTreasurerTitle(unitName: string, role: string): string | null {
  if (unitName.endsWith(' town')) {
    if (role === 'Town Clerk') return `Town clerk, ${unitName}`;
    if (role === 'Town Treasurer') return `Town treasurer, ${unitName}`;
    return null;
  }
  if (unitName.endsWith(' city')) {
    if (role === 'City Treasurer') return `City Treasurer, ${unitName}`;
    return null;
  }
  return null;
}

export type VtWorkbookKind = 'clerk' | 'treasurer';

/**
 * Parses one Vermont Secretary of State Clerk or Treasurer Excel workbook into `DirectoryRow`
 * records. Returns `null` when the expected header columns are absent.
 */
export async function parseVtWorkbook(
  bytes: Uint8Array,
  workbookKind: VtWorkbookKind,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): Promise<{
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null> {
  let asOf: string | null = null;
  let colCounty = -1;
  let colTown = -1;
  let colTitle = -1;
  let colFirst = -1;
  let colLast = -1;
  let foundHeader = false;

  const rawRows: DirectoryRow[] = [];
  const seenUnits = new Set<string>();
  let unread = 0;

  try {
    for await (const sheetRow of readXlsxSheets(Readable.from([Buffer.from(bytes)]), {})) {
      const cells = sheetRow.values.map(cellText);
      if (!foundHeader) {
        for (const text of cells) {
          if (asOf === null && /Last\s+Updated:/iu.test(text)) {
            asOf = parseLastUpdated(text);
          }
        }
        const idxTown = cells.findIndex((c) => c === 'Town Name');
        const idxTitle = cells.findIndex((c) => c === 'Title');
        const idxFirst = cells.findIndex((c) => c === 'First Name');
        const idxLast = cells.findIndex((c) => c === 'Last Name');
        if (idxTown >= 0 && idxTitle >= 0 && idxFirst >= 0 && idxLast >= 0) {
          colCounty = cells.findIndex((c) => c === 'County');
          colTown = idxTown;
          colTitle = idxTitle;
          colFirst = idxFirst;
          colLast = idxLast;
          foundHeader = true;
        }
        continue;
      }

      // Only read County, Town Name, Title, First Name, Last Name — ignore all contact columns.
      const countyRaw = colCounty >= 0 ? (cells[colCounty] ?? '') : '';
      const townRaw = cells[colTown] ?? '';
      const titleRaw = cells[colTitle] ?? '';
      const firstRaw = cells[colFirst] ?? '';
      const lastRaw = cells[colLast] ?? '';

      if (townRaw === '') continue;
      if (
        firstRaw === '' ||
        lastRaw === '' ||
        NON_INCUMBENT.test(titleRaw) ||
        NON_INCUMBENT.test(`${firstRaw} ${lastRaw}`)
      ) {
        unread += 1;
        continue;
      }

      const muni = parseVtMunicipality(townRaw, titleRaw);
      if (muni === null) {
        unread += 1;
        continue;
      }

      const officeTitle =
        workbookKind === 'clerk'
          ? muni.kind === 'city'
            ? 'City Clerk'
            : 'Town Clerk'
          : muni.kind === 'city'
            ? 'City Treasurer'
            : 'Town Treasurer';

      const full = words(`${firstRaw} ${lastRaw}`);
      const holder = holderName(full);
      if (holder === null || holder.first === null || holder.last === null) {
        unread += 1;
        continue;
      }

      const dedupKey = `${muni.kind}|${muni.name.toLowerCase()}|${officeTitle}`;
      if (seenUnits.has(dedupKey)) continue;
      seenUnits.add(dedupKey);

      const quoteParts = [townRaw, officeTitle, holder.full];
      if (asOf !== null) quoteParts.push(`Updated ${asOf}`);

      rawRows.push(
        directoryRow({
          directory: VT_CLERKS_TREASURERS.key,
          unit: {
            state: 'VT',
            name: muni.name,
            kind: muni.kind,
            county: countyRaw === '' ? null : countyRaw,
          },
          officeTitle,
          holder,
          asOf,
          sourceUrl: opts.sourceUrl,
          quote: quoteParts.join(' … '),
          readOn: opts.readOn,
        }),
      );
    }
  } catch (err) {
    if (err instanceof XlsxFormatError) return null;
    return null;
  }

  if (!foundHeader) return null;
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

async function streamXlsx(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly bytes: Uint8Array }
  | { readonly kind: 'failure'; readonly outcome: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'VT',
      maxBytes: 2_000_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') {
    return {
      kind: 'failure',
      outcome: readFailure(VT_CLERKS_TREASURERS.key, failureOf(url, response)),
    };
  }
  if (response.aborted || response.status !== 200 || response.finalUrl !== url) {
    return {
      kind: 'failure',
      outcome: { kind: 'fetch_error', directory: VT_CLERKS_TREASURERS.key, url },
    };
  }
  return { kind: 'ok', bytes: Buffer.concat(chunks) };
}

/** Reads both Vermont Town/City Clerk and Treasurer workbooks in memory. */
export async function readVtClerksTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_CLERKS_TREASURERS.key;
  const targets: readonly { readonly url: string; readonly kind: VtWorkbookKind }[] = [
    { url: VT_TOWN_CLERKS_URL, kind: 'clerk' },
    { url: VT_TOWN_TREASURERS_URL, kind: 'treasurer' },
  ];

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const target of targets) {
    const fetched = await streamXlsx(ctx, target.url);
    if (fetched.kind !== 'ok') {
      if (fetched.outcome.kind === 'deferred' && documents === 0) return fetched.outcome;
      if (fetched.outcome.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }

    const parsed = await parseVtWorkbook(fetched.bytes, target.kind, {
      sourceUrl: target.url,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(target.url);
      continue;
    }

    documents += 1;
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? VT_TOWN_CLERKS_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? VT_TOWN_CLERKS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
