// Sitting Utah Democratic County Party Officers (Chair, Vice Chair, Secretary, Treasurer)
// across all 29 Utah counties (Utah Code § 20A-8-401).
// Reads only county name, officer role, and officer name; discards mailto links and social
// URLs at parse time.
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

export const SOURCE_IDS = ['ut-democratic-county-officers'] as const;

const UT_DEMS_COUNTIES_URL = 'https://www.utahdemocrats.org/county-parties';
const SEP = ' … ';

export const UT_DEMOCRATIC_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'UT',
  name: 'County Parties — Utah Democratic Party',
  publisher: 'Utah Democratic Party',
  url: UT_DEMS_COUNTIES_URL,
  hosts: ['www.utahdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.utahdemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Utah Democratic County Party Chairs, Vice Chairs, Secretaries, and Treasurers across Utah’s 29 counties. Reads only county label, officer role, and officer display name; ignores mailto href attributes and social links at parse time.',
};

export const UT_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  UT_DEMOCRATIC_COUNTY_OFFICERS,
] as const;

const UTAH_COUNTIES = new Set<string>([
  'Beaver',
  'Box Elder',
  'Cache',
  'Carbon',
  'Daggett',
  'Davis',
  'Duchesne',
  'Emery',
  'Garfield',
  'Grand',
  'Iron',
  'Juab',
  'Kane',
  'Millard',
  'Morgan',
  'Piute',
  'Rich',
  'Salt Lake',
  'San Juan',
  'Sanpete',
  'Sevier',
  'Summit',
  'Tooele',
  'Uintah',
  'Utah',
  'Wasatch',
  'Washington',
  'Wayne',
  'Weber',
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact)\b/iu;

const ALLOWED_ROLE_RE =
  /^(?:(?:Co-?)?Chair(?:man|woman|person)?|(?:First|Second|1st|2nd)?\s*Vice[\s-]Chair(?:man|woman|person)?|Secretary(?:\/Treasurer)?|Treasurer|Communications\s+Director|Outreach\s+Chair)$/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function utPartyPeriod(day: string): boolean {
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

export function parseUtDemocraticCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: UT_DEMS_COUNTIES_URL } as const;
  if (!utPartyPeriod(day)) return invalid;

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
    const county = words($(li).closest('.fe-block').prevAll('.fe-block').find('h3').first().text());
    if (!UTAH_COUNTIES.has(county)) return;

    $(li)
      .find('.accordion-item__description p')
      .each((__, p) => {
        const line = words($(p).text().replaceAll('\u00a0', ' '));
        if (!line) return;
        const m = /^([A-Za-z0-9/ -]+?)\s*[-–—:]\s*(.+)$/u.exec(line);
        if (!m?.[1] || !m[2]) return;
        const role = words(m[1]);
        if (!ALLOWED_ROLE_RE.test(role)) return;
        totalRaw++;
        const holder = cleanPerson(m[2]);
        if (!holder) return;
        parsed.push({
          county,
          role: `County Party ${role}`,
          holder,
          quote: [`${county} County`, role, holder.full].join(SEP),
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
        state: 'UT',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: item.role,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: UT_DEMS_COUNTIES_URL,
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

export async function readUtDemocraticCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!utPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: UT_DEMS_COUNTIES_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: UT_DEMS_COUNTIES_URL,
      state: 'UT',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(UT_DEMS_COUNTIES_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== UT_DEMS_COUNTIES_URL) {
    return { kind: 'fetch_error', directory: key, url: UT_DEMS_COUNTIES_URL };
  }
  return parseUtDemocraticCountyOfficers(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
