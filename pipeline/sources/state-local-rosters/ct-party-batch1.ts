// Sitting Connecticut Republican Town Committee Chairs across Connecticut municipalities
// (Conn. Gen. Stat. § 9-390). Reads only municipality name and chair name; discards
// email and social links at parse time.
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

export const SOURCE_IDS = ['ct-republican-town-committee-chairs'] as const;

const CT_GOP_LOCAL_URL = 'https://ct.gop/about-your-party/find-your-local-gop/';
const SEP = ' … ';

export const CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Find Your Local GOP — Connecticut Republican Party',
  publisher: 'Connecticut Republican Party',
  url: CT_GOP_LOCAL_URL,
  hosts: ['ct.gop'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ct.gop/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Connecticut Republican Town Committee chairs across Connecticut municipalities (Conn. Gen. Stat. § 9-390). Reads only town name and chair name from directory cards; ignores email and social links.',
};

export const CT_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|coming\s+soon)\b/iu;

const HONORIFIC_RE = /^(?:Rep\.?|Sen\.?|Dr\.?|Hon\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ctPartyPeriod(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2029-01-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'").replace(HONORIFIC_RE, ''),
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

export function parseCtGopTownChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: CT_GOP_LOCAL_URL } as const;
  if (!ctPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Find Your Local GOP/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly town: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('.et_pb_testimonial').each((_, card) => {
    const town = words($(card).find('.et_pb_testimonial_content').first().text());
    const author = words($(card).find('.et_pb_testimonial_author').first().text());
    if (!town) return;
    totalRaw++;
    const holder = cleanPerson(author);
    if (!holder) return;
    parsed.push({
      town,
      holder,
      quote: [town, holder.full, 'Republican Town Committee Chair'].join(SEP),
    });
  });

  if (parsed.length < 10) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.town.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CT',
        kind: null,
        name: `${item.town} Republican Town Committee`,
        county: null,
      },
      officeTitle: 'Republican Town Committee Chair',
      seat: item.town,
      holder: item.holder,
      party: 'republican',
      sourceUrl: CT_GOP_LOCAL_URL,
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

export async function readCtGopTownChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ctPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CT_GOP_LOCAL_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 2_000_000;
  const result = await ctx.fetcher.stream(
    {
      url: CT_GOP_LOCAL_URL,
      state: 'CT',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(CT_GOP_LOCAL_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== CT_GOP_LOCAL_URL) {
    return { kind: 'fetch_error', directory: key, url: CT_GOP_LOCAL_URL };
  }
  return parseCtGopTownChairs(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
