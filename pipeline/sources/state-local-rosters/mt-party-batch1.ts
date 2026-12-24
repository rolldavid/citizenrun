// Sitting Montana Democratic County Party Chairs and Vice Chairs across Montana counties
// (Mont. Code Ann. § 13-38-203). Reads only county heading, officer role, and officer name;
// discards email addresses, meeting details, and social links at parse time.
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

export const SOURCE_IDS = ['mt-democratic-county-officers'] as const;

const MT_DEMS_COUNTIES_URL = 'https://www.montanademocrats.org/county-parties';
const SEP = ' … ';

export const MT_DEMOCRATIC_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MT',
  name: 'County Parties — Montana Democratic Party',
  publisher: 'Montana Democratic Party',
  url: MT_DEMS_COUNTIES_URL,
  hosts: ['www.montanademocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.montanademocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Montana Democratic County Party Chairs and Vice Chairs published by the Montana Democratic Party. Removes all mailto links and email segments at parse time.',
};

export const MT_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  MT_DEMOCRATIC_COUNTY_OFFICERS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const ALLOWED_ROLE_RE =
  /^(?:(?:Co-?)?Chair(?:man|woman|person)?|Vice[\s-]Chair(?:man|woman|person)?|Secretary|Treasurer)$/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function mtPartyPeriod(day: string): boolean {
  return validDay(day) && day >= '2025-01-01' && day < '2029-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/\([^)]*\)/gu, ' '),
  );
  if (!cleaned || cleaned.includes('@') || NON_INCUMBENT.test(cleaned)) return null;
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

export function parseMtDemocraticCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MT_DEMS_COUNTIES_URL } as const;
  if (!mtPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/County Parties/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly county: string;
    readonly role: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('li.accordion-item').each((_, li) => {
    const rawTitle = words($(li).find('.accordion-item__title').first().text());
    const countyMatch = /^([A-Za-z.' -]+?)\s+County$/iu.exec(rawTitle);
    if (!countyMatch?.[1]) return;
    const county = words(countyMatch[1]);

    $(li)
      .find('.accordion-item__description p')
      .each((__, p) => {
        const clone = $(p).clone();
        clone.find('a').remove();
        const beforePipe = words(clone.text().replaceAll('\u00a0', ' ').split('|')[0] ?? '');
        if (!beforePipe || beforePipe.includes('@')) return;
        const commaIdx = beforePipe.lastIndexOf(',');
        if (commaIdx <= 0) return;
        const rawName = words(beforePipe.slice(0, commaIdx));
        const rawRole = words(beforePipe.slice(commaIdx + 1));
        if (!ALLOWED_ROLE_RE.test(rawRole)) return;
        totalRaw++;
        const holder = cleanPerson(rawName);
        if (!holder) return;
        parsed.push({
          county,
          role: `County Party ${rawRole}`,
          holder,
          quote: [`${county} County`, holder.full, rawRole].join(SEP),
        });
      });
  });

  if (parsed.length < 15) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup =
      item.county.toLowerCase() + ':' + item.role.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MT',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: item.role,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: MT_DEMS_COUNTIES_URL,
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

export async function readMtDemocraticCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!mtPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: MT_DEMS_COUNTIES_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: MT_DEMS_COUNTIES_URL,
      state: 'MT',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(MT_DEMS_COUNTIES_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== MT_DEMS_COUNTIES_URL) {
    return { kind: 'fetch_error', directory: key, url: MT_DEMS_COUNTIES_URL };
  }
  return parseMtDemocraticCountyOfficers(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
