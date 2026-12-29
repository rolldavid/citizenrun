// Denver sitting elected City Council Members from the City and County of Denver's official
// City Council directory (`www.denvergov.org/.../Denver-City-Council/Council-Members-Websites-Info`).
// Under the Denver City Charter, Denver elects 13 City Council Members (11 single-member districts
// and 2 at-large members) to four-year terms.
//
// Reads only each member card's heading name, link slug, and descriptive seat summary; no contact
// data is retained.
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
  isExplicitVacancyText,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['co-denver-council'] as const;

export const CO_DENVER_COUNCIL_URL =
  'https://www.denvergov.org/Government/Agencies-Departments-Offices/Agencies-Departments-Offices-Directory/Denver-City-Council/Council-Members-Websites-Info';
export const CO_DENVER_SEAT_COUNT = 13;

export const CO_DENVER_COUNCIL: DirectorySource = {
  key: 'co-denver-council',
  state: 'CO',
  name: 'City and County of Denver City Council Members Directory',
  publisher: 'City and County of Denver',
  url: CO_DENVER_COUNCIL_URL,
  hosts: ['www.denvergov.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.denvergov.org/Terms-of-Use',
    sentence:
      'The City and County of Denver Terms of Use state standard no-warranty and external-link disclaimers with no restriction on automated reading or reuse of published council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Denver City Council directory listing all 13 sitting elected Council Members (Districts 1-11 and 2 At-Large seats). Reads only card name, seat, and member link slug; zero contact data.',
};

const MAX_BYTES = 1_000_000;

const CARD_LINK_SELECTOR = 'a[href*="Council-Members-Websites-Info/"]';
const DISTRICT_IN_TEXT_RE = /\bDistrict\s+([1-9]|1[01])\b/iu;
const DISTRICT_IN_SLUG_RE = /(?:^|[-/])district-([1-9]|1[01])(?:$|\/)/iu;
const AT_LARGE_RE = /\bat[-\s]?large\b|entire\s+City\s+and\s+County\s+of\s+Denver/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|denver)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City and County of Denver City Council Members directory HTML into `DirectoryRow`
 * entries. Emits `seat: 'District <n>'` for Districts 1–11 and `seat: 'At-Large'` for both
 * At-Large seats, matching Denver's municipal template offices.
 */
export function parseDenverCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CO_DENVER_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cards = $(CARD_LINK_SELECTOR).toArray();
  if (cards.length === 0) return null;

  const seenSlugs = new Set<string>();
  const seenDistricts = new Set<string>();
  let atLargeCount = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const a = $(el);
    const href = words(a.attr('href') ?? '');
    const slug = href.replace(/\/+$/u, '').split('/').pop() ?? '';
    if (slug === '' || seenSlugs.has(slug.toLowerCase())) continue;
    seenSlugs.add(slug.toLowerCase());

    const rawName = words(a.find('h2, h3, .list-item-title, span').first().text());
    const desc = words(a.find('p').first().text());
    if (rawName === '') continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_IN_TEXT_RE.exec(desc) ?? DISTRICT_IN_SLUG_RE.exec(slug);
    if (distMatch !== null) {
      const num = distMatch[1] ?? '';
      if (seenDistricts.has(num)) return null;
      seenDistricts.add(num);
      seat = `District ${num}`;
    } else if (AT_LARGE_RE.test(desc) || /at-?large/iu.test(slug)) {
      atLargeCount += 1;
      if (atLargeCount > 2) return null;
      seat = 'At-Large';
    } else {
      unread.push(`${rawName} | ${slug}`);
      continue;
    }

    if (isExplicitVacancyText(rawName)) {
      rows.push(
        directoryRow({
          directory: CO_DENVER_COUNCIL.key,
          unit: { state: 'CO', name: 'Denver', kind: 'city', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat,
          holder: null,
          vacant: true,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: desc !== '' ? `${rawName} | ${seat} | ${desc}` : `${rawName} | ${seat}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: CO_DENVER_COUNCIL.key,
        unit: { state: 'CO', name: 'Denver', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: desc !== '' ? `${rawName} | ${seat} | ${desc}` : `${rawName} | ${seat}`,
        readOn: source.readOn,
      }),
    );
  }

  const totalSeats = seenDistricts.size + atLargeCount;
  if (expectedCount !== null && totalSeats !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the City and County of Denver City Council Members directory through the fetcher. */
export async function readDenverCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CO_DENVER_COUNCIL.key;
  const file = await fetchBody(ctx, CO_DENVER_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseDenverCouncilHtml(html, {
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
