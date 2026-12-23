// Iowa sitting elected County Recorders from the Iowa Land Records / Iowa County Recorders
// Association directory (`iowalandrecords.org/recorder-directory/`). Under Iowa Code § 39.17,
// Iowa's 99 counties elect a County Recorder for a four-year term (Marshall and Woodbury
// counties combine the Auditor and Recorder offices).
//
// Reads only `.rec-name` and `.rec-role` from each `.rec-card`; street addresses, phone
// numbers, and email addresses in `.rec-contacts` are never parsed or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ia-ilr-recorders'] as const;

export const IA_ILR_RECORDERS_URL = 'https://iowalandrecords.org/recorder-directory/';
export const IA_ILR_MIN_COUNTIES = 92;

export const IA_ILR_RECORDERS: DirectorySource = {
  key: 'ia-ilr-recorders',
  state: 'IA',
  name: 'Iowa Land Records County Recorder Directory',
  publisher: 'Iowa County Recorders Association (Iowa Land Records)',
  url: IA_ILR_RECORDERS_URL,
  hosts: ['iowalandrecords.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page public directory of Iowa county recorders published by Iowa Land Records. Reads only the recorder name and county role from each .rec-card; street addresses, phones, and emails are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const ROLE_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County\s+(?:Auditor-)?Recorder$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|recorder|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Iowa County Recorder template title (`<County> County Recorder`). */
export function iaIlrRecorderTitle(unitName: string, role: string): string | null {
  if (role !== 'Recorder') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Recorder`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the Iowa Land Records County Recorder Directory HTML into `DirectoryRow` entries. */
export function parseIaIlrRecordersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.rec-card').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawRole = words(card.find('div.rec-role').first().text());
    const rawName = words(card.find('div.rec-name').first().text());
    const roleMatch = ROLE_RE.exec(rawRole);
    if (roleMatch?.[1] === undefined) {
      unread.push(`invalid_role:${rawRole}`);
      continue;
    }
    const countyName = `${words(roleMatch[1])} County`;

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: IA_ILR_RECORDERS.key,
        unit: { state: 'IA', name: countyName, kind: 'county', county: null },
        officeTitle: 'Recorder',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${rawRole} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Iowa Land Records County Recorder Directory through the fetcher. */
export async function readIaIlrRecorders(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IA_ILR_RECORDERS.key;
  const file = await fetchBody(ctx, IA_ILR_RECORDERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIaIlrRecordersHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < IA_ILR_MIN_COUNTIES) {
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
    unreadLines: withoutContact(parsed.unread),
  };
}
