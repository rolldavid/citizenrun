// North Carolina sitting elected District Attorneys from the North Carolina Conference of District
// Attorneys (NCCDA) public directory (`www.ncdistrictattorney.org/citizens/find-your-da/`).
// Under N.C. Const. art. IV, § 18, North Carolina elects one District Attorney per prosecutorial
// district (covering all 100 counties) for a four-year term.
//
// Reads only the district title, counties served, and District Attorney name from each `.map-card`
// element; contains no personal contact information.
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

export const SOURCE_IDS = ['nc-nccda-attorneys'] as const;

export const NC_NCCDA_DIRECTORY_URL = 'https://www.ncdistrictattorney.org/citizens/find-your-da/';
export const NC_PROSECUTORIAL_DISTRICT_COUNT = 43;

export const NC_NCCDA_ATTORNEYS: DirectorySource = {
  key: 'nc-nccda-attorneys',
  state: 'NC',
  name: 'North Carolina Conference of District Attorneys Directory',
  publisher: 'North Carolina Conference of District Attorneys (NCCDA)',
  url: NC_NCCDA_DIRECTORY_URL,
  hosts: ['www.ncdistrictattorney.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: NC_NCCDA_DIRECTORY_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public statewide directory of sitting elected North Carolina District Attorneys across all prosecutorial districts covering all 100 counties.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|district\s+attorney|n\/a)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical North Carolina Prosecutorial District Attorney title. */
export function ncNccdaAttorneyTitle(_unitName: string, role: string): string | null {
  if (/^District Attorney, Prosecutorial District \d+[A-Z]?$/u.test(role)) return role;
  return null;
}

/**
 * Parses the NCCDA Find Your District Attorney HTML page into `DirectoryRow` entries covering all
 * North Carolina prosecutorial districts.
 */
export function parseNcNccdaAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minDistricts = 38,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.map-card').toArray();
  if (cards.length < minDistricts) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const rawTitle = words($(card).find('.map-card__title').first().text());
    const distMatch = /^District\s+(\d+[A-Z]?)$/iu.exec(rawTitle);
    const dataDist = words($(card).attr('data-district') ?? '');
    const distCode = (distMatch?.[1] ?? dataDist).toUpperCase();
    if (!/^\d+[A-Z]?$/u.test(distCode)) {
      unread.push(`invalid_district:${rawTitle || dataDist}`);
      continue;
    }
    if (seen.has(distCode)) continue;
    seen.add(distCode);

    const countiesText = words($(card).find('.map-card__counties').first().text()).replace(
      /^Counties:\s*/iu,
      '',
    );
    const rawName = words($(card).find('.map-card__name').first().text())
      .replace(/^District\s+Attorney:\s*/iu, '')
      .replace(/^(?:hon\.?|honorable)\s+/iu, '')
      .replace(/\s+,/gu, ',')
      .trim();

    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`District ${distCode} | ${rawName}`);
      continue;
    }

    const unitName = `Prosecutorial District ${distCode}`;
    const officeTitle = `District Attorney, ${unitName}`;

    rows.push(
      directoryRow({
        directory: NC_NCCDA_ATTORNEYS.key,
        unit: { state: 'NC', name: unitName, kind: 'special_district', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${officeTitle} (${countiesText}) | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (seen.size < minDistricts) return null;

  rows.sort((a, b) => {
    const numA = Number.parseInt(/\d+/u.exec(a.unit.name)?.[0] ?? '0', 10);
    const numB = Number.parseInt(/\d+/u.exec(b.unit.name)?.[0] ?? '0', 10);
    return numA - numB || (a.unit.name < b.unit.name ? -1 : a.unit.name > b.unit.name ? 1 : 0);
  });
  return { rows, unread: withoutContact(unread) };
}

/** Reads the North Carolina Conference of District Attorneys directory through the fetcher. */
export async function readNcNccdaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_NCCDA_ATTORNEYS.key;
  const file = await fetchBody(ctx, NC_NCCDA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNcNccdaAttorneysHtml(html, {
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
