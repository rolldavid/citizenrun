// Pennsylvania Conservation District official websites from the Pennsylvania Association of
// Conservation Districts (PACD) "Find Your Conservation District" directory (`pacd.org/?page_id=59`).
// Covers all 66 county conservation districts across Pennsylvania.
//
// Reads ONLY the conservation district name and validated official district website URL;
// District Manager staff names, street addresses, phone numbers, fax numbers, and email links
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-pacd-conservation-websites'] as const;

export const PA_PACD_DIRECTORY_URL = 'https://pacd.org/?page_id=59';

export const PA_PACD_CONSERVATION_WEBSITES: DirectorySource = {
  key: 'pa-pacd-conservation-websites',
  state: 'PA',
  name: 'Pennsylvania Association of Conservation Districts Official Websites',
  publisher: 'Pennsylvania Association of Conservation Districts',
  url: PA_PACD_DIRECTORY_URL,
  hosts: ['pacd.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://pacd.org/privacy-policy/',
    sentence:
      'The PACD Privacy Policy states no restriction on automated reading or reuse of public conservation district directory links.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single-page directory of all 66 Pennsylvania county conservation district websites. Extracts only conservation district names and validated official website URLs; District Manager staff names, addresses, phones, faxes, and emails are dropped at parse.',
};

const MAX_BYTES = 1_000_000;
const MIN_DISTRICTS = 55;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'pacd.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'drive.google.com',
]);

const DISTRICT_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+(?:County\s+)?Conservation\s+District$/iu;

const IsoDateSchema = z.iso.date();

function validatedDistrictUrl(raw: string | undefined): string | null {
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
 * Parses the PACD Find Your Conservation District HTML into `unitSite` `DirectoryRow` entries.
 * Returns null on invalid date or fewer than `minDistricts` valid conservation districts.
 */
export function parsePaPacdWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minDistricts = MIN_DISTRICTS,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const label = words($(el).text());
    const match = DISTRICT_NAME_RE.exec(label);
    if (match === null) continue;
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (rawHref === '' || rawHref.startsWith('mailto:') || rawHref.startsWith('#')) continue;

    const countyStem = words(match[1] ?? '');
    if (/^(?:find your|about|pennsylvania|pa)\b/iu.test(countyStem)) continue;

    const unitSite = validatedDistrictUrl(rawHref);
    if (unitSite === null) {
      unread.push(`${label} | invalid_url`);
      continue;
    }

    const districtName = `${countyStem} Conservation District`;
    const key = districtName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: PA_PACD_CONSERVATION_WEBSITES.key,
        unit: {
          state: 'PA',
          name: districtName,
          kind: 'special_district',
          county: `${countyStem} County`,
        },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${districtName} | ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minDistricts) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Pennsylvania PACD Conservation District websites directory through the fetcher. */
export async function readPaPacdConservationWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PACD_CONSERVATION_WEBSITES.key;
  const file = await fetchBody(ctx, PA_PACD_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePaPacdWebsitesHtml(html, {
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
