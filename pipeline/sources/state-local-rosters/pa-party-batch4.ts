// Sitting Republican Committee of Allegheny County local municipal & ward
// committee chairs (Pennsylvania, 25 P.S. § 2837).
// Reads only municipality/ward label and sitting chair name; discards meeting
// location and website links at parse time.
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

export const SOURCE_IDS = ['pa-allegheny-republican-local-chairs'] as const;

const ALLEGHENY_GOP_URL = 'https://www.allegheny.gop/local-committees';
const SEP = ' … ';

export const PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Local Committees — Republican Committee of Allegheny County',
  publisher: 'Republican Committee of Allegheny County',
  url: ALLEGHENY_GOP_URL,
  hosts: ['www.allegheny.gop'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting local municipal and ward Republican committee chairs across Allegheny County, PA. Deduplicates responsive accordion copies and reads only municipality name and Chair name with zero personal contact fields.',
};

export const PA_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = [
  PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact|coming soon)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function paPartyBatch3Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2030-07-01';
}

function normalizeLocality(raw: string): string {
  const cleaned = words(raw.replaceAll('\u00a0', ' '));
  if (!cleaned) return '';
  if (cleaned === cleaned.toLowerCase()) {
    return cleaned.replace(/\b[a-z]/gu, (c) => c.toUpperCase());
  }
  return cleaned;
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

export function parseAlleghenyRepublicanLocalChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: ALLEGHENY_GOP_URL } as const;
  if (!paPartyBatch3Period(day)) return invalid;

  const $ = load(html);
  if (!/Local Committees/iu.test(words($('title').text()))) return invalid;

  const containers = $('li[data-grab="accordion-item-container"]').toArray();
  // Page renders duplicate responsive copies of each accordion item; deduplicate by (locality, desc).
  const seenExact = new Set<string>();
  const seenLocalities = new Set<string>();
  const conflictingLocalities = new Set<string>();
  const parsed: {
    readonly locality: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let uniqueItems = 0;

  for (const el of containers) {
    const locality = normalizeLocality(
      $(el).find('[data-grab="accordion-item-title"]').first().text(),
    );
    const desc = words($(el).find('[data-grab="accordion-item-desc-text"]').first().text());
    if (!locality || !desc) continue;

    const exactKey = locality.toLowerCase() + '::' + desc.toLowerCase();
    if (seenExact.has(exactKey)) continue;
    seenExact.add(exactKey);
    uniqueItems++;

    const m = /\bChair(?:man|woman|person)?\s*:\s*([^|\n]+)/iu.exec(desc);
    if (!m?.[1]) continue;

    const holder = cleanPerson(m[1]);
    if (!holder) continue;

    const locKey = locality.toLowerCase();
    if (seenLocalities.has(locKey)) {
      conflictingLocalities.add(locKey);
      continue;
    }
    seenLocalities.add(locKey);

    parsed.push({
      locality,
      holder,
      quote: [locality, 'Chair: ' + holder.full].join(SEP),
    });
  }

  if (parsed.length < 30) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (
      conflictingLocalities.has(item.locality.toLowerCase()) ||
      ambiguousPeople.has(personId(item.holder))
    ) {
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Allegheny County Republican Party',
        county: 'Allegheny County',
      },
      officeTitle: `Local Committee Chair, ${item.locality}`,
      seat: item.locality,
      holder: item.holder,
      party: 'republican',
      sourceUrl: ALLEGHENY_GOP_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, uniqueItems - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readAlleghenyRepublicanLocalChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!paPartyBatch3Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ALLEGHENY_GOP_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 2_000_000;
  const result = await ctx.fetcher.stream(
    {
      url: ALLEGHENY_GOP_URL,
      state: 'PA',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(ALLEGHENY_GOP_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== ALLEGHENY_GOP_URL) {
    return { kind: 'fetch_error', directory: key, url: ALLEGHENY_GOP_URL };
  }
  return parseAlleghenyRepublicanLocalChairs(
    new TextDecoder().decode(Buffer.concat(parts)),
    ctx.today,
  );
}
