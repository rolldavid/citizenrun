// City of Los Angeles sitting elected officials from the official City Directory
// (`https://lacity.gov/directory`).
//
// Streams the directory HTML without caching because sibling columns include email and phone
// contacts. Reads ONLY the `td.views-field-title` cell of the Elected Officials table (`Mayor`,
// `City Attorney`, `City Controller`, and `Councilmember District 1` through `15`). Vacant,
// acting, or interim seats are excluded and every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const LA_CITY_DIRECTORY_URL = 'https://lacity.gov/directory';

export const CA_LA_OFFICIALS: DirectorySource = {
  key: 'ca-la-officials',
  state: 'CA',
  publisher: 'City of Los Angeles',
  name: 'City of Los Angeles Elected Officials Directory',
  url: LA_CITY_DIRECTORY_URL,
  hosts: ['lacity.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://disclaimer.lacity.gov/disclaimer.htm',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder'],
  notes:
    'Sitting Los Angeles Mayor, City Attorney, City Controller, and City Council Members (Districts 1-15) from the official City Directory; sibling email/phone columns are ignored and the page is streamed without caching.',
};

const LA_UNIT: DirectoryUnit = {
  name: 'Los Angeles city',
  kind: 'city',
  state: 'CA',
  county: null,
};

const MAX_PAGE_BYTES = 2_000_000;
const NON_SITTING =
  /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled|office of)\b/iu;

const CITYWIDE_RE = /^(Mayor|City Attorney|City Controller)\s*[-–—]\s*(.+)$/u;
const COUNCIL_RE = /^Council\s*member\s+District\s+([1-9]|1[0-5])\s*[-–—]\s*(.+)$/iu;

/** Exact office title in `data/templates/ca/municipal.yaml` for rows from this roster. */
export function laCityOfficeTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Los Angeles city') return null;
  if (officeTitle === 'Mayor') return 'Mayor of Los Angeles';
  if (officeTitle === 'City Attorney') return 'Los Angeles City Attorney';
  if (officeTitle === 'City Controller') return 'Los Angeles City Controller';
  if (officeTitle === 'City Council Member' && seat !== null) {
    return `Los Angeles City Council Member, ${seat}`;
  }
  return null;
}

export function parseLaCityDirectory(
  html: string,
  day: string,
  sourceUrl: string = LA_CITY_DIRECTORY_URL,
): DirectoryRead {
  const directory = CA_LA_OFFICIALS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const titleCells = $('td.views-field-title');
  if (titleCells.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matchedEntries = 0;
  let skippedVacant = 0;

  for (const cell of titleCells.toArray()) {
    const label = words($(cell).text());
    if (!label) continue;

    const citywide = CITYWIDE_RE.exec(label);
    if (citywide?.[1] && citywide[2]) {
      matchedEntries += 1;
      const officeTitle = citywide[1];
      const rawName = words(citywide[2]);
      const seatKey = `citywide:${officeTitle}`;
      if (seenSeats.has(seatKey)) return invalid;
      seenSeats.add(seatKey);
      if (NON_SITTING.test(rawName)) {
        skippedVacant += 1;
        continue;
      }
      const holder = holderName(rawName);
      if (!holder) continue;
      const identity = holder.full.toLowerCase();
      if (seenNames.has(identity)) return invalid;
      seenNames.add(identity);
      candidates.push(
        directoryRow({
          directory,
          unit: LA_UNIT,
          officeTitle,
          holder,
          sourceUrl,
          readOn: day,
          quote: `${officeTitle} - ${holder.full}`,
        }),
      );
      continue;
    }

    const council = COUNCIL_RE.exec(label);
    if (council?.[1] && council[2]) {
      matchedEntries += 1;
      const districtNum = council[1];
      const seat = `District ${districtNum}`;
      const rawName = words(council[2]);
      if (seenSeats.has(seat)) return invalid;
      seenSeats.add(seat);
      if (NON_SITTING.test(rawName)) {
        skippedVacant += 1;
        continue;
      }
      const holder = holderName(rawName);
      if (!holder) continue;
      const identity = holder.full.toLowerCase();
      if (seenNames.has(identity)) return invalid;
      seenNames.add(identity);
      candidates.push(
        directoryRow({
          directory,
          unit: LA_UNIT,
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat,
          holder,
          sourceUrl,
          readOn: day,
          quote: `Councilmember ${seat} - ${holder.full}`,
        }),
      );
    }
  }

  if (matchedEntries === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, skippedVacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// Sibling table cells carry email and phone details; stream so raw bytes never enter the cache.
export async function readLaCityOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_LA_OFFICIALS.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: LA_CITY_DIRECTORY_URL,
      class: 'adapter',
      state: 'CA',
      maxBytes: MAX_PAGE_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed')
    return readFailure(directory, failureOf(LA_CITY_DIRECTORY_URL, result));
  if (result.finalUrl !== LA_CITY_DIRECTORY_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: LA_CITY_DIRECTORY_URL };
  }
  return parseLaCityDirectory(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
