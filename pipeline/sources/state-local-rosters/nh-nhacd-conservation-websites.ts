// Official New Hampshire County Conservation District websites from the New Hampshire Association
// of Conservation Districts (NHACD) statewide directory (`www.nhacd.net/conservation-districts-1`).
// Under N.H. Rev. Stat. Ann. § 432:10, New Hampshire has 10 county-based conservation districts,
// one for each county.
//
// Reads only validated district website links (filtering by domain-shaped anchor text so copy-paste
// label links are ignored); telephone numbers, street addresses, staff names, and email addresses
// are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nh-nhacd-conservation-websites'] as const;

export const NH_NHACD_DISTRICTS_URL = 'https://www.nhacd.net/conservation-districts-1';
export const NH_DISTRICT_MIN = 9;

export const NH_NHACD_CONSERVATION_WEBSITES: DirectorySource = {
  key: 'nh-nhacd-conservation-websites',
  state: 'NH',
  name: 'New Hampshire Association of Conservation Districts Directory (Websites)',
  publisher: 'New Hampshire Association of Conservation Districts',
  url: NH_NHACD_DISTRICTS_URL,
  hosts: ['www.nhacd.net'],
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
    'Single-page statewide directory of all 10 New Hampshire County Conservation District official websites published by NHACD. Reads only domain-text website links and normalizes them to https root origins; phones, addresses, emails, and staff names are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const DOMAIN_TEXT_RE = /^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/iu;
const IsoDateSchema = z.iso.date();

const NH_DISTRICTS_BY_HOST: Readonly<
  Record<string, { readonly name: string; readonly county: string }>
> = {
  'belknapccd.org': { name: 'Belknap County Conservation District', county: 'Belknap' },
  'carrollccd.org': { name: 'Carroll County Conservation District', county: 'Carroll' },
  'cheshireconservation.org': {
    name: 'Cheshire County Conservation District',
    county: 'Cheshire',
  },
  'cooscountyconservation.org': { name: 'Coos County Conservation District', county: 'Coos' },
  'graftonccd.org': { name: 'Grafton County Conservation District', county: 'Grafton' },
  'hillsboroughccd.com': {
    name: 'Hillsborough County Conservation District',
    county: 'Hillsborough',
  },
  'merrimackccd.org': { name: 'Merrimack County Conservation District', county: 'Merrimack' },
  'rockinghamccd.org': { name: 'Rockingham County Conservation District', county: 'Rockingham' },
  'straffordccd.org': { name: 'Strafford County Conservation District', county: 'Strafford' },
  'sccdnh.org': { name: 'Sullivan County Conservation District', county: 'Sullivan' },
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the NHACD Conservation Districts page into `DirectoryRow` website entries (`unitSite`).
 * Returns null if fewer than `minExpected` districts are found.
 */
export function parseNhNhacdWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NH_DISTRICT_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const anchors = $('a[href]').toArray();
  if (anchors.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of anchors) {
    const a = $(el);
    const text = words(a.text());
    const href = words(a.attr('href') ?? '');
    if (text === '' || !DOMAIN_TEXT_RE.test(text)) continue;

    const url = officialUrl(href) ?? officialUrl(text);
    if (url === null) continue;
    const parsed = new URL(url);
    const bareHost = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    const info = NH_DISTRICTS_BY_HOST[bareHost];
    if (info === undefined) {
      if (!bareHost.endsWith('nhacd.net')) unread.push(`unmapped_host:${bareHost}`);
      continue;
    }

    const key = info.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const origin = `${parsed.origin}/`;
    rows.push(
      directoryRow({
        directory: NH_NHACD_CONSERVATION_WEBSITES.key,
        unit: {
          state: 'NH',
          name: info.name,
          kind: 'special_district',
          county: info.county,
        },
        unitSite: origin,
        sourceUrl: source.sourceUrl,
        quote: `${info.name} — ${origin}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the NHACD Conservation Districts page through the fetcher. */
export async function readNhNhacdConservationWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NH_NHACD_CONSERVATION_WEBSITES.key;
  const file = await fetchBody(ctx, NH_NHACD_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNhNhacdWebsitesHtml(html, {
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
