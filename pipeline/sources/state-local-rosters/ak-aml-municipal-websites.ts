// Official Alaska municipal and borough government websites from the Alaska Municipal League's
// Member Directory (`www.akml.org/about/municipalities/`).
//
// Reads only the municipality/borough heading (`<h2>`) and the `<div data-contact="website"><dd>`
// website value for each `.akml-member-entry` card. Phone numbers (`data-contact="phone"`) and
// email addresses (`data-contact="email"`) are never read or retained (D-084).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ak-aml-municipal-websites'] as const;

export const AK_AML_MUNICIPAL_WEBSITES_URL = 'https://www.akml.org/about/municipalities/';

export const AK_AML_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'ak-aml-municipal-websites',
  state: 'AK',
  name: 'Alaska Municipal League Member Municipalities Websites Directory',
  publisher: 'Alaska Municipal League (AML)',
  url: AK_AML_MUNICIPAL_WEBSITES_URL,
  hosts: ['www.akml.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single-page Alaska Municipal League member directory; extracts only municipality/borough names and validated official websites while dropping phone and email fields at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'akml.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function unitKindOf(name: string): DirectoryUnitKind {
  if (/\bBorough\b/iu.test(name) || /\bMunicipality\s+of\b/iu.test(name)) return 'borough';
  return 'city';
}

function officialAkSite(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

/**
 * Parses the Alaska Municipal League member directory HTML into official municipal/borough website
 * `DirectoryRow` entries. Returns null if no member entries are found or `readOn` is invalid.
 */
export function parseAkAmlMunicipalWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $('.akml-member-entry').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const cardEl of cards) {
    const card = $(cardEl);
    const rawName = words(card.find('h2').first().text());
    if (rawName === '') continue;

    const rawWebsite = words(card.find('[data-contact="website"] dd').first().text());
    if (rawWebsite === '' || /^(?:none|n\/a|-|--)$/iu.test(rawWebsite)) continue;

    const unitSite = officialAkSite(rawWebsite);
    if (unitSite === null) {
      unread.push(`${rawName} -> ${rawWebsite}`);
      continue;
    }

    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AK_AML_MUNICIPAL_WEBSITES.key,
        unit: { state: 'AK', name: rawName, kind: unitKindOf(rawName), county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${rawName} -> ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Alaska Municipal League member directory page through the fetcher. */
export async function readAkAmlMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AK_AML_MUNICIPAL_WEBSITES.key;
  const file = await fetchBody(ctx, AK_AML_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AK',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAkAmlMunicipalWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
