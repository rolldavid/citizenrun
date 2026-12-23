// Tarrant County, Texas Commissioners Court and countywide elected officials from the official
// Tarrant County website (`https://www.tarrantcountytx.gov/en/commissioners-court.html`).
//
// Reads the structured elected-official navigation links on the Commissioners Court page: County
// Judge, Commissioners for Precincts 1-4, County Clerk, District Clerk, Criminal District
// Attorney, Sheriff, and Tax Assessor-Collector. Deduplicates repeated nav occurrences across
// page menus and retains zero contact data.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['tx-tarrant-officials'] as const;

export const TX_TARRANT_OFFICIALS_URL =
  'https://www.tarrantcountytx.gov/en/commissioners-court.html';

export const TX_TARRANT_OFFICIALS: DirectorySource = {
  key: 'tx-tarrant-officials',
  state: 'TX',
  name: 'Tarrant County Commissioners Court and Elected Officials Directory',
  publisher: 'Tarrant County, Texas',
  url: TX_TARRANT_OFFICIALS_URL,
  hosts: ['www.tarrantcountytx.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tarrantcountytx.gov/en/county/website-use/privacy-policy.html',
    sentence:
      'Tarrant County provides the information contained in this website as a public service.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Tarrant County page listing the sitting County Judge, Precinct 1-4 Commissioners, County Clerk, District Clerk, Criminal District Attorney, Sheriff, and Tax Assessor-Collector; zero contact data.',
};

const TARRANT_UNIT: DirectoryUnit = {
  state: 'TX',
  name: 'Tarrant County',
  kind: 'county',
  county: 'Tarrant',
};

const MAX_BYTES = 1_500_000;

const ENTRY_RE =
  /^(County\s+Judge|Commissioner\s+Precinct\s+([1-4])|County\s+Clerk|Criminal\s+District\s+Attorney|District\s+Clerk|Sheriff|Tax\s+Assessor-Collector)\s*[-–—]\s*(.+)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Maps a Tarrant County elected official row to its exact canonical TX county office title. */
export function txTarrantOfficeTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Tarrant County') return null;
  if (officeTitle === 'County Commissioner' && seat !== null && /^Precinct\s+[1-4]$/u.test(seat)) {
    return `Tarrant County Commissioner, ${seat}`;
  }
  const singleSeatTitles: Readonly<Record<string, string>> = {
    'County Judge': 'Tarrant County Judge',
    'County Clerk': 'Tarrant County Clerk',
    'District Clerk': 'Tarrant County District Clerk',
    'Criminal District Attorney': 'Tarrant County Criminal District Attorney',
    Sheriff: 'Tarrant County Sheriff',
    'Tax Assessor-Collector': 'Tarrant County Tax Assessor-Collector',
  };
  return singleSeatTitles[officeTitle] ?? null;
}

/** Parses Tarrant County Commissioners Court & countywide elected officials links from HTML. */
export function parseTarrantOfficials(
  html: string,
  day: string,
  sourceUrl: string = TX_TARRANT_OFFICIALS_URL,
): DirectoryRead {
  const directory = TX_TARRANT_OFFICIALS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const bySlot = new Map<string, { readonly holderName: string; readonly row: DirectoryRow }>();
  const unread: string[] = [];

  for (const el of $('a').toArray()) {
    const label = words($(el).text());
    const match = ENTRY_RE.exec(label);
    if (match === null || !match[1] || !match[3]) continue;

    const rawOffice = words(match[1]);
    const precinct = match[2] ?? null;
    const rawName = words(match[3]);

    const officeTitle = precinct !== null ? 'County Commissioner' : rawOffice;
    const bodyName =
      precinct !== null || rawOffice.toLowerCase() === 'county judge'
        ? 'Commissioners Court'
        : null;
    const seat = precinct !== null ? `Precinct ${precinct}` : null;
    const slotKey = `${officeTitle}|${seat ?? ''}`;

    if (BLOCKED_NAME.test(rawName)) {
      if (!bySlot.has(slotKey)) unread.push(`${rawOffice} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      if (!bySlot.has(slotKey)) unread.push(`${rawOffice} | ${rawName}`);
      continue;
    }

    const existing = bySlot.get(slotKey);
    if (existing !== undefined) {
      if (existing.holderName.toLowerCase() !== holder.full.toLowerCase()) {
        return invalid;
      }
      continue;
    }

    bySlot.set(slotKey, {
      holderName: holder.full,
      row: directoryRow({
        directory,
        unit: TARRANT_UNIT,
        officeTitle,
        bodyName,
        seat,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${rawOffice} - ${holder.full}`,
        readOn: day,
      }),
    });
  }

  if (bySlot.size === 0) return invalid;
  const candidates = [...bySlot.values()]
    .map((entry) => entry.row)
    .sort((a, b) =>
      byteOrder(`${a.officeTitle ?? ''}|${a.seat ?? ''}`, `${b.officeTitle ?? ''}|${b.seat ?? ''}`),
    );

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

export async function readTarrantOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_TARRANT_OFFICIALS.key;
  const res = await fetchBody(ctx, TX_TARRANT_OFFICIALS_URL, {
    class: 'adapter',
    state: 'TX',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseTarrantOfficials(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: TX_TARRANT_OFFICIALS_URL };
  }
}
