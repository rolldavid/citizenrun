// Sitting Maine Democratic State Committee members, county chairs, alternates, and
// State Party Leadership across all 16 Maine counties (21-A M.R.S. § 321).
// Published table contains only Role and Name columns with zero personal contact data.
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

export const SOURCE_IDS = ['me-democratic-state-committee'] as const;

const ME_DEMS_SC_URL = 'https://mainedems.org/state-committee/';
const SEP = ' … ';

export const ME_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ME',
  name: 'State Committees — Maine Democratic Party',
  publisher: 'Maine Democratic Party',
  url: ME_DEMS_SC_URL,
  hosts: ['mainedems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mainedems.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Maine Democratic State Committee members, alternates, county chairs, and state party leadership across all 16 Maine counties (21-A M.R.S. § 321). Tables carry only Role and Name with zero personal contact fields.',
};

export const ME_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  ME_DEMOCRATIC_STATE_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Rep\.?|Sen\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function mePartyPeriod(day: string): boolean {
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

export function parseMeDemocraticStateCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: ME_DEMS_SC_URL } as const;
  if (!mePartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/State Committees/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly section: string;
    readonly county: string | null;
    readonly role: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('table').each((_, tbl) => {
    const section = words($(tbl).parent().prev().text());
    if (!section) return;
    const countyMatch = /^([A-Za-z.' -]+?)\s+County$/iu.exec(section);
    const isLeadership = /^State\s+Party\s+Leadership$/iu.test(section);
    if (!countyMatch?.[1] && !isLeadership) return;

    const county = countyMatch?.[1] ? words(countyMatch[1]) : null;
    $(tbl)
      .find('tr')
      .each((__, tr) => {
        const cells = $(tr).find('th, td');
        if (cells.length < 2) return;
        const role = words(cells.eq(0).text());
        const rawName = words(cells.eq(1).text());
        if (!role || !rawName || (/^Role$/iu.test(role) && /^Name$/iu.test(rawName))) return;
        totalRaw++;
        const holder = cleanPerson(rawName);
        if (!holder || NON_INCUMBENT.test(role)) return;
        parsed.push({
          section,
          county,
          role,
          holder,
          quote: [section, role, holder.full].join(SEP),
        });
      });
  });

  if (parsed.length < 20) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup =
      item.section.toLowerCase() + ':' + item.role.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const officeTitle = item.county
      ? /^County\s+Chair$/iu.test(item.role)
        ? 'County Party Chair'
        : `Democratic State Committee ${item.role}`
      : item.role;

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'ME',
        kind: null,
        name: 'Maine Democratic State Committee',
        county: item.county ? `${item.county} County` : null,
      },
      officeTitle,
      seat: item.county ? `${item.county} County` : null,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: ME_DEMS_SC_URL,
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

export async function readMeDemocraticStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!mePartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ME_DEMS_SC_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 2_000_000;
  const result = await ctx.fetcher.stream(
    {
      url: ME_DEMS_SC_URL,
      state: 'ME',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(ME_DEMS_SC_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== ME_DEMS_SC_URL) {
    return { kind: 'fetch_error', directory: key, url: ME_DEMS_SC_URL };
  }
  return parseMeDemocraticStateCommittee(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
