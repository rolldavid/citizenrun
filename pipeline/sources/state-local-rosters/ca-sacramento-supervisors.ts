// Sitting elected members of the Sacramento County Board of Supervisors (Districts 1–5) from the
// official Sacramento County Board of Supervisors homepage (`www.bos.saccounty.gov/`).
//
// Reads only each supervisor card's district heading (`District 1`–`District 5`) and sibling
// `p.sup-name` element; no contact details are read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-sacramento-supervisors'] as const;

export const CA_SACRAMENTO_SUPERVISORS_URL = 'https://www.bos.saccounty.gov/';
export const CA_SACRAMENTO_SEAT_COUNT = 5;

export const CA_SACRAMENTO_SUPERVISORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Sacramento County Board of Supervisors Directory',
  publisher: 'Sacramento County, California',
  url: CA_SACRAMENTO_SUPERVISORS_URL,
  hosts: ['www.bos.saccounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.saccounty.gov/us/en/privacy-policy.html',
    sentence:
      'The Sacramento County privacy policy notes California Public Records Act coverage and restricts only unauthorized modification or third-party graphics reuse, with no restriction on reading public official names.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Sacramento County Board of Supervisors directory covering Supervisorial Districts 1–5. Reads only district labels and supervisor names.',
};

const MAX_BYTES = 500_000;
const DISTRICT_RE = /^District\s+([1-5])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Sacramento County Board of Supervisors HTML into sitting `DirectoryRow` entries.
 */
export function parseCaSacramentoSupervisorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const nameNodes = $('p.sup-name').toArray();
  if (nameNodes.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of nameNodes) {
    const rawName = words($(el).text());
    const rawDistrict = words($(el).prev('h3').text() || $(el).parent().find('h3').first().text());
    const match = DISTRICT_RE.exec(rawDistrict);
    if (match === null) {
      unread.push(`${rawDistrict} | ${rawName}`);
      continue;
    }

    const seat = `District ${match[1] ?? ''}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: CA_SACRAMENTO_SUPERVISORS.key,
        unit: { state: 'CA', name: 'Sacramento County', kind: 'county', county: null },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Sacramento County Board of Supervisors | ${seat} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SACRAMENTO_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Reads Sacramento County Board of Supervisors sitting members through the fetcher. */
export async function readCaSacramentoSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SACRAMENTO_SUPERVISORS.key;
  const file = await fetchBody(ctx, CA_SACRAMENTO_SUPERVISORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSacramentoSupervisorsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
