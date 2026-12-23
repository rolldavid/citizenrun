// Sitting South Dakota Democratic Party County Chairs and Vice Chairs across South Dakota
// counties (S.D.C.L. § 12-5-14). Reads only county heading, Chair, and Vice Chair names;
// discards vacant entries, email links, and social links at parse time.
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

export const SOURCE_IDS = ['sd-democratic-county-officers'] as const;

const SD_DEMS_COUNTIES_URL = 'https://www.sddp.org/county-parties';
const SEP = ' … ';

export const SD_DEMOCRATIC_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'County Parties | South Dakota Democratic Party',
  publisher: 'South Dakota Democratic Party',
  url: SD_DEMS_COUNTIES_URL,
  hosts: ['www.sddp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sddp.org/privacypolicy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting South Dakota Democratic County Party Chairs and Vice Chairs published by the South Dakota Democratic Party. Skips vacant seats and discards all contact links at parse time.',
};

export const SD_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  SD_DEMOCRATIC_COUNTY_OFFICERS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function sdPartyPeriod(day: string): boolean {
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

export function parseSdDemocraticCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: SD_DEMS_COUNTIES_URL } as const;
  if (!sdPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/County Parties/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly county: string;
    readonly role: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h2').each((_, h2) => {
    const county = words($(h2).text());
    if (!/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}$/u.test(county)) return;
    if (/^County\s+Parties$/iu.test(county)) return;

    const mesh = $(h2).closest('[data-mesh-id]').clone();
    mesh.find('a, h2').remove();
    const text = words(mesh.text().replaceAll('\u00a0', ' '));
    if (!/\bChair:/iu.test(text)) return;

    const chairMatch = /\bChair:\s*(.+?)(?=\s*Vice\s+Chair:|$)/iu.exec(text);
    const vcMatch = /\bVice\s+Chair:\s*(.+?)(?=\s*(?:Email|Website|Facebook|Instagram)|$)/iu.exec(
      text,
    );

    if (chairMatch?.[1]) {
      totalRaw++;
      const holder = cleanPerson(chairMatch[1]);
      if (holder) {
        parsed.push({
          county,
          role: 'County Party Chair',
          holder,
          quote: [`${county} County`, 'Chair', holder.full].join(SEP),
        });
      }
    }
    if (vcMatch?.[1]) {
      totalRaw++;
      const holder = cleanPerson(vcMatch[1]);
      if (holder) {
        parsed.push({
          county,
          role: 'County Party Vice Chair',
          holder,
          quote: [`${county} County`, 'Vice Chair', holder.full].join(SEP),
        });
      }
    }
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
        state: 'SD',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: item.role,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: SD_DEMS_COUNTIES_URL,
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

export async function readSdDemocraticCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!sdPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SD_DEMS_COUNTIES_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 2_000_000;
  const result = await ctx.fetcher.stream(
    {
      url: SD_DEMS_COUNTIES_URL,
      state: 'SD',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(SD_DEMS_COUNTIES_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== SD_DEMS_COUNTIES_URL) {
    return { kind: 'fetch_error', directory: key, url: SD_DEMS_COUNTIES_URL };
  }
  return parseSdDemocraticCountyOfficers(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
