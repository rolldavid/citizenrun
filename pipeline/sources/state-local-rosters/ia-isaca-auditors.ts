// Iowa sitting elected County Auditors across all 99 counties from the Iowa State Association of
// County Auditors (ISACA) directory (`www.iowaauditors.org/find/directory/`). Under Iowa Code
// § 39.17, each of Iowa's 99 counties elects a County Auditor for a four-year term.
//
// Reads only the `<h2>` county heading, auditor name, and party affiliation icon inside each
// `.auditorListing` card; courthouse street addresses and phone numbers are dropped at parse.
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

export const SOURCE_IDS = ['ia-isaca-auditors'] as const;

export const IA_ISACA_DIRECTORY_URL = 'https://www.iowaauditors.org/find/directory/';
export const IA_COUNTY_COUNT = 99;

export const IA_ISACA_AUDITORS: DirectorySource = {
  key: 'ia-isaca-auditors',
  state: 'IA',
  name: 'Iowa State Association of County Auditors Directory',
  publisher: 'Iowa State Association of County Auditors',
  url: IA_ISACA_DIRECTORY_URL,
  hosts: ['www.iowaauditors.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'No restrictive terms of use or privacy policy are published on www.iowaauditors.org.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party', 'selection'],
  notes:
    'Single-page statewide directory covering all 99 elected Iowa County Auditors with party affiliation where displayed. Courthouse addresses and phone numbers are dropped at parse.',
};

const MAX_BYTES = 1_500_000;
const MIN_COUNTIES = 85;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|auditor|deputy|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Iowa ISACA auditor row to its canonical IA county template title. */
export function iaIsacaAuditorTitle(unitName: string, role: string): string | null {
  if (role !== 'Auditor') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Auditor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the ISACA County Auditor Directory HTML into sitting elected `DirectoryRow` entries.
 * Returns null on invalid date, missing `.auditorListing` cards, or duplicate counties.
 */
export function parseIaIsacaAuditorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.auditorListing').toArray();
  if (cards.length < minCounties) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawCounty = words(card.find('h2').first().text()).replace(/\s+County$/iu, '');
    if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(rawCounty)) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const nameBlock = card.find('.contentDetails').first().find('b').first();
    const partyIconClass = (nameBlock.find('i').first().attr('class') ?? '').toLowerCase();
    const party = partyIconClass.includes('fa-republican')
      ? 'Republican'
      : partyIconClass.includes('fa-democrat')
        ? 'Democratic'
        : null;

    const rawName = words(nameBlock.text());
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: IA_ISACA_AUDITORS.key,
        unit: { state: 'IA', name: countyName, kind: 'county', county: null },
        officeTitle: 'Auditor',
        holder,
        party,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | Auditor | ${rawName}${party === null ? '' : ` (${party})`}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minCounties) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Iowa ISACA County Auditors directory through the fetcher. */
export async function readIaIsacaAuditors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IA_ISACA_AUDITORS.key;
  const file = await fetchBody(ctx, IA_ISACA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIaIsacaAuditorsHtml(html, {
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
