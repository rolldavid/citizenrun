// Louisiana sitting elected Parish Sheriffs from the Louisiana Sheriffs' Association (LSA)
// public Sheriffs Directory (`lsa.org/sheriffs-directory/`). Under La. Const. art. V, § 27,
// each of Louisiana's 64 parishes elects a Sheriff for a four-year term.
//
// Reads only the parish heading (`h2.directorist-listing-title`) and sheriff name item
// (`li.directorist-listing-card-text`) from each card; phone numbers, addresses, and emails
// are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeLaParish } from './la-lcca-clerks.ts';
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

export const SOURCE_IDS = ['la-lsa-sheriffs'] as const;

export const LA_LSA_SHERIFFS_URL = 'https://lsa.org/sheriffs-directory/';
export const LA_LSA_MIN_PARISHES = 60;

export const LA_LSA_SHERIFFS: DirectorySource = {
  key: 'la-lsa-sheriffs',
  state: 'LA',
  name: "Louisiana Sheriffs' Association Sheriffs Directory",
  publisher: "Louisiana Sheriffs' Association",
  url: LA_LSA_SHERIFFS_URL,
  hosts: ['lsa.org'],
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
    'Single-page public directory of all 64 elected Louisiana parish sheriffs published by the Louisiana Sheriffs Association. Reads only the parish title and sheriff name from each listing card; phone numbers and contact links are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const SHERIFF_PREFIX_RE = /^(?:Sheriff|Hon(?:orable)?\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|parish|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Louisiana Parish Sheriff template title (`<Parish> Parish Sheriff`). */
export function laLsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} Parish$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeParishIncludingOrleans(raw: string): string | null {
  const cleaned = words(raw);
  if (/^orleans\s+parish$/iu.test(cleaned)) return 'Orleans Parish';
  return normalizeLaParish(cleaned);
}

/** Parses the LSA Sheriffs Directory HTML into `DirectoryRow` entries. */
export function parseLaLsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.directorist-listing-single__content').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const parishRaw = words(card.find('h2.directorist-listing-title').first().text());
    const parishName = normalizeParishIncludingOrleans(parishRaw);
    if (parishName === null) {
      unread.push(`invalid_parish:${parishRaw}`);
      continue;
    }

    const rawSheriff = words(card.find('li.directorist-listing-card-text').first().text());
    const rawName = words(rawSheriff.replace(SHERIFF_PREFIX_RE, ''));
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
    if (seen.has(key)) return null;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: LA_LSA_SHERIFFS.key,
        unit: { state: 'LA', name: parishName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${parishName} | Sheriff ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the LSA Louisiana Parish Sheriffs directory through the fetcher. */
export async function readLaLsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_LSA_SHERIFFS.key;
  const file = await fetchBody(ctx, LA_LSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLaLsaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < LA_LSA_MIN_PARISHES) {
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
