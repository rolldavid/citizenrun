// Maricopa County Justice Courts sitting justices of the peace from the official directory
// (`https://justicecourts.maricopa.gov/about-us/our-judges`).
//
// Reads only each card's judge title (`h3.jc-card-title`) and precinct label
// (`p.jc-card-text span`), mapping the 26 Maricopa County justice precincts onto their exact
// precinct office titles. Court phone numbers (`.jc-court-desk`, `.jc-court-mobile`) and bio
// links are never read or retained, and every emitted row passes `cleanRows`.
//
// Under A.R.S. § 22-111, justice of the peace terms begin on 1 January following the general
// election, so `isAzMaricopaJusticesTermRefreshDue` triggers a fresh read on or after 1 January
// of odd-numbered years whenever the last stored read predates the new term start.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-maricopa-justices'] as const;

export const AZ_MARICOPA_JUSTICES_URL = 'https://justicecourts.maricopa.gov/about-us/our-judges';

export const AZ_MARICOPA_JUSTICES: DirectorySource = {
  key: 'az-maricopa-justices',
  state: 'AZ',
  name: 'Maricopa County Justice Courts — Our Judges',
  publisher: 'Maricopa County Justice Courts',
  url: AZ_MARICOPA_JUSTICES_URL,
  hosts: ['justicecourts.maricopa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Official directory of sitting justices of the peace across all 26 Maricopa County Justice Court precincts. Extracts only the judge name and precinct label from each card, discarding court phone numbers and bio links.',
};

/** The 26 canonical Maricopa County Justice Court precincts. */
export const AZ_MARICOPA_JUSTICE_PRECINCTS = [
  'Agua Fria',
  'Arcadia-Biltmore',
  'Arrowhead',
  'Country Meadows',
  'Desert Ridge',
  'Dreamy Draw',
  'East Mesa',
  'El Centro',
  'Encanto',
  'Hassayampa',
  'Highland',
  'Ironwood',
  'Kyrene',
  'Manistee',
  'Maryvale',
  'McDowell Mountain',
  'Moon Valley',
  'North Mesa',
  'North Valley',
  'San Marcos',
  'San Tan',
  'South Mountain',
  'University Lakes',
  'West McDowell',
  'West Mesa',
  'White Tank',
] as const;

const PRECINCT_BY_KEY: ReadonlyMap<string, string> = new Map(
  AZ_MARICOPA_JUSTICE_PRECINCTS.map((name) => [precinctKey(name), name]),
);

const MAX_BYTES = 1_500_000;
const MIN_EXPECTED_ROWS = 24;
const MAX_EXPECTED_ROWS = AZ_MARICOPA_JUSTICE_PRECINCTS.length;
const IsoDateSchema = z.iso.date();

function precinctKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\s+(?:justice\s+court|precinct)$/iu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/** Normalizes a card's precinct text (`Agua Fria Precinct`, `North Valley Justice Court`) to its canonical name. */
export function normalizeMaricopaPrecinct(raw: string): string | null {
  const canonical = PRECINCT_BY_KEY.get(precinctKey(raw));
  return canonical ?? null;
}

/** Returns the exact template office title for a canonical Maricopa justice precinct. */
export function maricopaJusticeOfficeTitle(precinct: string): string {
  return `Justice of the Peace, Maricopa County, ${precinct} Precinct`;
}

/**
 * True on or after 1 January of an odd-numbered year (when new four-year terms start under
 * A.R.S. § 22-111) if the last recorded attempt predates that 1 January boundary.
 */
export function isAzMaricopaJusticesTermRefreshDue(
  lastAttemptIso: string | undefined,
  today: string,
): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  const year = Number(today.slice(0, 4));
  if (!Number.isInteger(year) || year % 2 !== 1) return false;
  const boundary = `${String(year)}-01-01`;
  if (today < boundary) return false;
  if (lastAttemptIso === undefined) return true;
  return lastAttemptIso.slice(0, 10) < boundary;
}

/** Parses the Maricopa County Justice Courts "Our Judges" HTML into precinct `DirectoryRow` entries. */
export function parseAzMaricopaJusticesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.jc-card-body').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenPrecincts = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const rawTitle = words(card.find('h3.jc-card-title').first().text());
    const rawPrecinct = words(card.find('p.jc-card-text span').first().text());
    if (rawTitle === '' && rawPrecinct === '') continue;

    const precinct = normalizeMaricopaPrecinct(rawPrecinct);
    if (precinct === null) {
      unread.push(`unrecognized_precinct:${rawPrecinct}`);
      continue;
    }
    if (seenPrecincts.has(precinct)) {
      unread.push(`duplicate_precinct:${precinct}`);
      continue;
    }

    const holder = parseJudgeName(rawTitle);
    if (holder === null) {
      unread.push(`${precinct} Precinct | unparseable_name`);
      continue;
    }

    seenPrecincts.add(precinct);
    const officeTitle = maricopaJusticeOfficeTitle(precinct);
    const seat = `${precinct} Precinct`;

    rows.push(
      directoryRow({
        directory: AZ_MARICOPA_JUSTICES.key,
        unit: { state: 'AZ', name: 'Maricopa County', kind: 'county', county: null },
        officeTitle,
        seat,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${rawTitle} (${rawPrecinct})`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  return { rows, unread };
}

/** Reads the Maricopa County Justice Courts "Our Judges" page through the fetcher. */
export async function readAzMaricopaJustices(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_MARICOPA_JUSTICES.key;
  const file = await fetchBody(ctx, AZ_MARICOPA_JUSTICES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAzMaricopaJusticesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (
    parsed === null ||
    parsed.rows.length < MIN_EXPECTED_ROWS ||
    parsed.rows.length > MAX_EXPECTED_ROWS
  ) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length < MIN_EXPECTED_ROWS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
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
