// Sitting Pennsylvania party committee rosters:
// 1. Republican Committee of Lancaster County (County Committee Members, 25 P.S. § 2837)
// 2. Chester County Democratic Committee (PA Democratic State Committee Members, 25 P.S. § 2831)
// Both public pages publish zero personal contact fields for individual members.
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

export const SOURCE_IDS = [
  'pa-lancaster-republican-committee',
  'pa-chester-democratic-state-committee',
] as const;

const LANCASTER_URL = 'https://lancasterrepublicans.com/rclc-committee-members/';
const CHESTER_URL = 'https://chescodems.org/about/state-committee/';
const SEP = ' … ';

export const PA_LANCASTER_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Committee Members | Lancaster Republicans',
  publisher: 'Republican Committee of Lancaster County',
  url: LANCASTER_URL,
  hosts: ['lancasterrepublicans.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://lancasterrepublicans.com/terms-of-use/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Lancaster County Republican Committee members by voting district across all 17 area committees. Excludes area leadership headers and contains zero personal contact fields.',
};

export const PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'PA',
  name: 'State Committee - Chester County Democratic Committee',
  publisher: 'Chester County Democratic Committee',
  url: CHESTER_URL,
  hosts: ['chescodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://chescodems.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'officeTitle'],
  notes:
    'Current sitting Pennsylvania Democratic State Committee members representing Chester County. Reads only member names; omits biographies and images.',
};

export const PA_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  PA_LANCASTER_REPUBLICAN_COMMITTEE,
  PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|leadership|area chair|vice-chair|secretary|treasurer)\b/iu;

export function paBatch2Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-06-01' && day < '2030-06-01';
}

function cleanMemberName(raw: string): HolderName | null {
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

// --- 1. Lancaster County Republican Committee ---

export function parseLancasterRepublicanCommittee(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: LANCASTER_URL } as const;
  if (!paBatch2Period(today)) return invalid;

  const $ = load(html);
  if (words($('title').text()) !== 'Committee Members | Lancaster Republicans') return invalid;

  const toggles = $('.et_pb_accordion_item').toArray();
  const parsed: { readonly area: string; readonly seat: string; readonly holder: HolderName }[] =
    [];
  let totalParagraphs = 0;

  for (const toggle of toggles) {
    const area = words($(toggle).find('h5.et_pb_toggle_title').first().text());
    if (!area) continue;
    const content = $(toggle).find('.et_pb_toggle_content').first();
    let currentDistrict: string | null = null;

    for (const p of content.find('p').toArray()) {
      const hasStrong = $(p).find('strong,b').length > 0;
      const text = words($(p).text());
      if (!text) continue;
      if (hasStrong) {
        if (/\bLeadership\b/iu.test(text) || /Area Chair:/iu.test(text)) {
          currentDistrict = null;
        } else {
          currentDistrict = text.replace(/\s*[–—]\s*/gu, ' - ');
        }
        continue;
      }
      if (!currentDistrict) continue;
      // Split multi-line paragraphs containing <br> into separate member names.
      const clone = $(p).clone();
      clone.find('br').replaceWith('\n');
      for (const line of clone.text().split('\n')) {
        const trimmed = words(line);
        if (!trimmed) continue;
        totalParagraphs++;
        const holder = cleanMemberName(trimmed);
        if (!holder) continue;
        parsed.push({ area, seat: currentDistrict, holder });
      }
    }
  }

  if (parsed.length < 100) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Lancaster County Republican Party',
        county: 'Lancaster County',
      },
      officeTitle: 'County Committee Member, Precinct ' + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: 'republican',
      sourceUrl: LANCASTER_URL,
      quote: [
        'Republican Committee of Lancaster County',
        item.area,
        item.seat,
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalParagraphs - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. Chester County Democratic State Committee ---

export function parseChesterDemocraticStateCommittee(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: CHESTER_URL } as const;
  if (!paBatch2Period(today)) return invalid;

  const $ = load(html);
  if (
    $('a[href]')
      .toArray()
      .some((a) =>
        /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
          words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
        ),
      )
  )
    return { kind: 'refused', directory: key, url: CHESTER_URL, status: 200 };
  if (words($('title').text()) !== 'State Committee - Chester County Democratic Committee') {
    return invalid;
  }

  const cards = $('.staff-entry-inner').toArray();
  if (cards.length < 2 || cards.length > 30) return invalid;

  const parsed: HolderName[] = [];
  for (const card of cards) {
    const rawName = words($(card).find('h2,h3,.staff-entry-title').first().text());
    const holder = cleanMemberName(rawName);
    if (!holder) continue;
    parsed.push(holder);
  }

  const counts = new Map<string, number>();
  for (const h of parsed) {
    const pk = personId(h);
    counts.set(pk, (counts.get(pk) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const holder of parsed) {
    if (counts.get(personId(holder)) !== 1) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Chester County Democratic Party',
        county: 'Chester County',
      },
      officeTitle: 'Member of State Committee',
      holder,
      party: 'democratic',
      sourceUrl: CHESTER_URL,
      quote: ['Chester County State Committee Members', holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, cards.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchPaPage(
  ctx: RunContext,
  directory: string,
  url: string,
  parse: (html: string, today: string) => DirectoryRead,
): Promise<DirectoryRead> {
  if (!paBatch2Period(ctx.today)) return { kind: 'not_found', directory, url };
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url,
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return parse(Buffer.concat(parts).toString('utf8'), ctx.today);
}

export function readLancasterRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return fetchPaPage(ctx, SOURCE_IDS[0], LANCASTER_URL, parseLancasterRepublicanCommittee);
}

export function readChesterDemocraticStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return fetchPaPage(ctx, SOURCE_IDS[1], CHESTER_URL, parseChesterDemocraticStateCommittee);
}
