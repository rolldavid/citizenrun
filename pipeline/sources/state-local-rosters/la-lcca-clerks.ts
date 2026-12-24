// Louisiana sitting elected Parish Clerks of Court from the Louisiana Clerks of Court
// Association (LCCA) public directory (`www.laclerksofcourt.org/clerks-of-court`). Under
// La. Const. art. V, § 28, each Louisiana parish outside Orleans elects a Clerk of Court for a
// four-year term (Orleans Parish elects separate Civil and Criminal District Court Clerks,
// which are skipped along with appellate courts).
//
// Reads only the parish name (`.parish-name`) and clerk name (`.person-name`, stripping the
// parenthetical `(MM/YY)` year-took-office note) from each `.cms-item` card; mailing addresses,
// physical addresses, phone numbers, and emails are never parsed or retained.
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

export const SOURCE_IDS = ['la-lcca-clerks'] as const;

export const LA_LCCA_CLERKS_URL = 'https://www.laclerksofcourt.org/clerks-of-court';
export const LA_LCCA_MIN_PARISHES = 58;

export const LA_LCCA_CLERKS: DirectorySource = {
  key: 'la-lcca-clerks',
  state: 'LA',
  name: 'Louisiana Clerks of Court Association Directory',
  publisher: 'Louisiana Clerks of Court Association',
  url: LA_LCCA_CLERKS_URL,
  hosts: ['www.laclerksofcourt.org'],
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
    'Single-page public directory of sitting elected Louisiana parish Clerks of Court published by LCCA. Reads only the parish name and clerk name from each card; skips Orleans separate city/district courts and appellate courts; never parses addresses, phones, or emails.',
};

const MAX_BYTES = 1_500_000;
const PARISH_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+PARISH$/iu;
const PAREN_DATE_RE = /\s*\(\d{1,2}\/\d{2,4}\)\s*$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|parish|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

const LA_PARISH_OVERRIDES: ReadonlyMap<string, string> = new Map([
  ['desoto', 'De Soto'],
  ['de soto', 'De Soto'],
  ['lasalle', 'LaSalle'],
  ['la salle', 'LaSalle'],
  ['st. john the baptist', 'St. John the Baptist'],
  ['st john the baptist', 'St. John the Baptist'],
  ['east baton rouge', 'East Baton Rouge'],
  ['west baton rouge', 'West Baton Rouge'],
  ['east carroll', 'East Carroll'],
  ['west carroll', 'West Carroll'],
  ['east feliciana', 'East Feliciana'],
  ['west feliciana', 'West Feliciana'],
  ['jefferson davis', 'Jefferson Davis'],
  ['pointe coupee', 'Pointe Coupee'],
  ['red river', 'Red River'],
  ['st. bernard', 'St. Bernard'],
  ['st. charles', 'St. Charles'],
  ['st. helena', 'St. Helena'],
  ['st. james', 'St. James'],
  ['st. landry', 'St. Landry'],
  ['st. martin', 'St. Martin'],
  ['st. mary', 'St. Mary'],
  ['st. tammany', 'St. Tammany'],
]);

/** Normalizes an uppercase or mixed-case Louisiana parish label to canonical Census title case. */
export function normalizeLaParish(raw: string): string | null {
  const m = PARISH_RE.exec(words(raw));
  if (m?.[1] === undefined) return null;
  const stem = words(m[1]).toLowerCase();
  if (stem === 'orleans') return null;
  const override = LA_PARISH_OVERRIDES.get(stem);
  if (override !== undefined) return `${override} Parish`;
  const titled = stem
    .split(' ')
    .map((word) => (word === 'the' ? word : `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`))
    .join(' ');
  return `${titled} Parish`;
}

/** Canonical Louisiana Clerk of Court template title (`<Parish> Parish Clerk of Court`). */
export function laLccaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of Court') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} Parish$/u.test(unitName)) return null;
  return `${unitName} Clerk of Court`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the LCCA Clerks of Court HTML page into `DirectoryRow` entries. */
export function parseLaLccaClerksHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.cms-item[data-parish-name]').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const parishRaw = words(
      card.find('div.parish-name').first().text() || card.attr('data-parish-name') || '',
    );
    const parishName = normalizeLaParish(parishRaw);
    if (parishName === null) {
      unread.push(`skipped_court:${parishRaw}`);
      continue;
    }

    const rawPerson = words(card.find('div.person-name').first().text());
    const rawName = words(rawPerson.replace(PAREN_DATE_RE, ''));
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${parishName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${parishName} | invalid_name:${rawName}`);
      continue;
    }

    const key = parishName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: LA_LCCA_CLERKS.key,
        unit: { state: 'LA', name: parishName, kind: 'county', county: null },
        officeTitle: 'Clerk of Court',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${parishName} | Clerk of Court: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the LCCA Louisiana Parish Clerks of Court directory through the fetcher. */
export async function readLaLccaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_LCCA_CLERKS.key;
  const file = await fetchBody(ctx, LA_LCCA_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLaLccaClerksHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < LA_LCCA_MIN_PARISHES) {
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
