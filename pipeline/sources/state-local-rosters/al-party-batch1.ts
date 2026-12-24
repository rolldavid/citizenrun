// Sitting Alabama Democratic Party County Chairs across Alabama's 67 counties
// (Ala. Code § 17-13-40). Reads only county heading and sitting County Chair name;
// discards email, phone, office city, and social links at parse time.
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

export const SOURCE_IDS = ['al-democratic-county-chairs'] as const;

const AL_DEMS_CHAIRS_URL = 'https://aldemocrats.org/county-chairs';
const SEP = ' … ';

export const AL_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AL',
  name: 'County Chairs | Alabama Democratic Party',
  publisher: 'Alabama Democratic Party',
  url: AL_DEMS_CHAIRS_URL,
  hosts: ['aldemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://aldemocrats.org/privacy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Alabama Democratic County Party Chairs published by the Alabama Democratic Party. Reads only county heading and County Chair name; drops email, phone, and social contact links at parse time.',
};

export const AL_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  AL_DEMOCRATIC_COUNTY_CHAIRS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Rep\.?|Sen\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function alPartyPeriod(day: string): boolean {
  return validDay(day) && day >= '2025-01-01' && day < '2029-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  let s = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/"[^"]*"/gu, ' ')
      .replace(/\([^)]*\)/gu, ' '),
  );
  for (let i = 0; i < 2; i++) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  if (!s || s.includes('@') || NON_INCUMBENT.test(s)) return null;
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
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

export function parseAlDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: AL_DEMS_CHAIRS_URL } as const;
  if (!alPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/County Chairs/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h2').each((_, h2) => {
    const heading = words($(h2).text());
    const countyMatch = /^([A-Za-z.' -]+?)\s+County$/iu.exec(heading);
    if (!countyMatch?.[1]) return;
    const county = words(countyMatch[1]);
    const container = $(h2).parent();
    const roleText = words(container.find('h3').first().text());
    if (!/County\s+Chair/iu.test(roleText)) return;
    const rawName = words(container.find('strong').first().text());
    if (!rawName) return;
    totalRaw++;
    const holder = cleanPerson(rawName);
    if (!holder) return;
    parsed.push({
      county,
      holder,
      quote: [`${county} County`, 'County Chair', holder.full].join(SEP),
    });
  });

  if (parsed.length < 20) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.county.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'AL',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: 'County Party Chair',
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: AL_DEMS_CHAIRS_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readAlDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!alPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: AL_DEMS_CHAIRS_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: AL_DEMS_CHAIRS_URL,
      state: 'AL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(AL_DEMS_CHAIRS_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== AL_DEMS_CHAIRS_URL) {
    return { kind: 'fetch_error', directory: key, url: AL_DEMS_CHAIRS_URL };
  }
  return parseAlDemocraticCountyChairs(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
