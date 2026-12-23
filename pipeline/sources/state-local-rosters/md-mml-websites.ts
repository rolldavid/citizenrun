// Official Maryland municipal government websites from the Maryland Municipal League (MML)
// Member Cities and Towns directory (`www.mdmunicipal.org/member-cities-and-towns`).
// Covers Maryland's incorporated cities and towns in a single HTML request. Contains no personal
// contact data; every emitted row passes `cleanRows`.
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-mml-municipal-websites'] as const;

export const MD_MML_WEBSITES_URL = 'https://www.mdmunicipal.org/member-cities-and-towns';

export const MD_MML_WEBSITES: DirectorySource = {
  key: 'md-mml-municipal-websites',
  state: 'MD',
  name: 'Maryland Municipal League Member Cities and Towns Websites',
  publisher: 'Maryland Municipal League (MML)',
  url: MD_MML_WEBSITES_URL,
  hosts: ['www.mdmunicipal.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mdmunicipal.org/privacy-policy',
    sentence:
      'The Maryland Municipal League privacy policy governs only visitor data collection and states no restriction on automated reading or reuse of published municipal links.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Public directory of official websites for Maryland cities and towns published by the Maryland Municipal League in a single HTML request.',
};

const MAX_BYTES = 500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'mdmunicipal.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'wikipedia.org',
  'memberclicks.com',
]);

const IsoDateSchema = z.iso.date();

function validatedMunicipalUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Maryland Municipal League Member Cities and Towns HTML table into `DirectoryRow`
 * entries with validated official municipal URLs.
 */
export function parseMdMmlWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minMunicipalities = 110,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('table.borderless td li a[href]').toArray()) {
    const rawName = words($(el).text()).replace(/[’`]/gu, "'");
    const site = validatedMunicipalUrl($(el).attr('href'));
    if (site === null || rawName === '') continue;
    if (!/^[A-Za-z][A-Za-z0-9 .'-]{1,45}$/u.test(rawName)) {
      unread.push(`invalid_municipality:${rawName}`);
      continue;
    }

    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MD_MML_WEBSITES.key,
        unit: { state: 'MD', name: rawName, kind: 'municipality', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${rawName} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minMunicipalities) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Maryland Municipal League Member Cities and Towns directory through the fetcher. */
export async function readMdMmlWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_MML_WEBSITES.key;
  const file = await fetchBody(ctx, MD_MML_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMdMmlWebsitesHtml(html, {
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
