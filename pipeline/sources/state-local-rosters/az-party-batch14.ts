// Sitting Maricopa County, Arizona Republican Legislative District Chairmen
// (Executive Guidance Committee, A.R.S. § 16-823) published by the Maricopa County
// Republican Committee on maricopagop.org. Reads only Legislative District label and
// sitting Chairman name; zero personal contact fields or external URLs are retained.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['az-maricopa-republican-ld-chairs'] as const;

const DIRECTORY = SOURCE_IDS[0];
const MCRC_URL = 'https://maricopagop.org/district-chairmen/';
const SEP = ' … ';
const MAX_HTML_BYTES = 1_500_000;

export const AZ_MARICOPA_REPUBLICAN_LD_CHAIRS: DirectorySource = {
  key: DIRECTORY,
  state: 'AZ',
  name: 'Maricopa County Legislative District Chairmen — MCRC',
  publisher: 'Maricopa County Republican Committee',
  url: MCRC_URL,
  hosts: ['maricopagop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://maricopagop.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting elected Republican Legislative District Chairmen forming the Maricopa County Republican Committee Executive Guidance Committee (A.R.S. § 16-823). Reads only Legislative District label and Chairman name with zero personal contact fields.',
};

export const AZ_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  AZ_MARICOPA_REPUBLICAN_LD_CHAIRS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function azPartyBatch14Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2030-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function parseMaricopaRepublicanLdChairs(html: string, day: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: MCRC_URL } as const;
  if (!azPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/District Chairmen/iu.test(words($('title').text()))) return invalid;

  const cards = $('.sow-headline-container').toArray();
  const seenDistricts = new Set<string>();
  const duplicateDistricts = new Set<string>();
  const parsed: {
    readonly districtNum: string;
    readonly seat: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const card of cards) {
    const ldRaw = words($(card).find('h2.sow-headline').first().text());
    const nameRaw = words($(card).find('h4.sow-sub-headline').first().text());
    const m = /^LD\s*(\d{1,2})$/iu.exec(ldRaw);
    if (!m?.[1]) continue;

    const districtNum = String(Number(m[1]));
    const seat = `Legislative District ${districtNum}`;
    const holder = cleanPerson(nameRaw);
    if (!holder) {
      unread++;
      continue;
    }

    if (seenDistricts.has(districtNum)) {
      duplicateDistricts.add(districtNum);
      continue;
    }
    seenDistricts.add(districtNum);

    parsed.push({
      districtNum,
      seat,
      holder,
      quote: [`LD${districtNum}`, holder.full].join(SEP),
    });
  }

  if (parsed.length < 10) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pid = personId(item.holder);
    if (seenPeople.has(pid)) ambiguousPeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateDistricts.has(item.districtNum) || ambiguousPeople.has(personId(item.holder))) {
      continue;
    }
    const row = directoryRow({
      directory: DIRECTORY,
      unit: {
        state: 'AZ',
        kind: null,
        name: 'Maricopa County Republican Party',
        county: 'Maricopa County',
      },
      officeTitle: `Legislative District Chair, ${item.seat}`,
      bodyName: 'Maricopa County Republican Committee Executive Guidance Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'republican',
      selection: 'elected',
      sourceUrl: MCRC_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMaricopaRepublicanLdChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!azPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: MCRC_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: MCRC_URL,
      state: 'AZ',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && u.hostname === 'maricopagop.org';
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > MAX_HTML_BYTES) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(MCRC_URL, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory: DIRECTORY, url: MCRC_URL };
  }
  return parseMaricopaRepublicanLdChairs(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
