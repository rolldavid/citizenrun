// Sitting Maryland County Central Committee rosters (Md. Code, Election Law §§ 4-202, 4-203,
// 2026-2030 four-year term):
// 1. Montgomery County Democratic Central Committee (mcdcc.org)
// 2. Baltimore County Republican Central Committee (baltimorecountygop.org)
// 3. Worcester County Democratic Central Committee (worcesterdems.org)
// Drops all email addresses, phone numbers, pronouns, and biographies at parse time.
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
  'md-montgomery-democratic-central-committee',
  'md-baltimore-republican-central-committee',
  'md-worcester-democratic-central-committee',
] as const;

const MONTGOMERY_URL = 'https://mcdcc.org/mcdcc';
const BALTIMORE_URL = 'https://baltimorecountygop.org/committee-members/';
const WORCESTER_URL = 'https://worcesterdems.org/committee-members/';
const SEP = ' … ';

export const MD_MONTGOMERY_DEM_PARTY: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: '2026-2030 MCDCC Members - Montgomery County Democratic Party',
  publisher: 'Montgomery County Democratic Central Committee',
  url: MONTGOMERY_URL,
  hosts: ['mcdcc.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current 2026-2030 elected Montgomery County Democratic Central Committee members (8 At-Large and 2 per legislative district). Reads only section headings and member names; drops all email addresses, phone numbers, and pronouns at parse time.',
};

export const MD_BALTIMORE_GOP_PARTY: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MD',
  name: 'Committee Members - Baltimore County Republican Central Committee',
  publisher: 'Baltimore County Republican Central Committee',
  url: BALTIMORE_URL,
  hosts: ['baltimorecountygop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Baltimore County Republican Central Committee members by legislative district. Reads only district headings and card title names; drops all email links at parse time.',
};

export const MD_WORCESTER_DEM_PARTY: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MD',
  name: 'Central Committee Members - Worcester County Democratic Party',
  publisher: 'Worcester County Democratic Central Committee',
  url: WORCESTER_URL,
  hosts: ['worcesterdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Worcester County Democratic Central Committee members by commissioner district and At Large. Page publishes names and district labels only with zero contact fields.',
};

export const MD_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = [
  MD_MONTGOMERY_DEM_PARTY,
  MD_BALTIMORE_GOP_PARTY,
  MD_WORCESTER_DEM_PARTY,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|non-member)\b/iu;

export function mdBatch3Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-11-04' && day < '2030-11-19';
}

function hasUnexpectedTerms(html: string): boolean {
  const $ = load(html);
  return $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
}

function cleanMemberName(raw: string): HolderName | null {
  const cleaned = words(
    raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"'),
  );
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

export function parseMontgomeryDemocraticCommittee(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MONTGOMERY_URL } as const;
  if (!mdBatch3Period(today)) return invalid;
  if (hasUnexpectedTerms(html)) {
    return { kind: 'refused', directory: key, url: MONTGOMERY_URL, status: 200 };
  }
  const $ = load(html);
  const title = words($('title').text());
  if (!/2026-2030 MCDCC Members/iu.test(title)) return invalid;

  const parsed: { readonly seat: string; readonly holder: HolderName }[] = [];
  let unread = 0;

  for (const col of $('.wpb_text_column').toArray()) {
    const heading = words($(col).find('h3').first().text());
    let seat: string | null = null;
    if (/^At-Large Members$/iu.test(heading)) {
      seat = 'At-Large';
    } else {
      const dm = /^District\s+(\d+[A-Z]?)\s+Members$/iu.exec(heading);
      if (dm?.[1]) seat = 'District ' + dm[1].toUpperCase();
    }
    if (!seat) continue;

    for (const p of $(col).find('p').toArray()) {
      const strongText = words($(p).find('strong').first().text());
      if (!strongText) continue;
      // Strip trailing district badge like "(D39)" from At-Large entries.
      const stripped = words(strongText.replace(/\s*\(D\d+[A-Z]?\)\s*$/iu, ''));
      const holder = cleanMemberName(stripped);
      if (!holder) {
        unread++;
        continue;
      }
      parsed.push({ seat, holder });
    }
  }

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const id = personId(item.holder);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MD',
        kind: null,
        name: 'Montgomery County Democratic Party',
        county: 'Montgomery County',
      },
      officeTitle: `Central Committee Member, ${item.seat}`,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: MONTGOMERY_URL,
      quote: ['2026-2030 MCDCC Members', item.seat, item.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 15) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseBaltimoreRepublicanCommittee(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: BALTIMORE_URL } as const;
  if (!mdBatch3Period(today)) return invalid;
  if (hasUnexpectedTerms(html)) {
    return { kind: 'refused', directory: key, url: BALTIMORE_URL, status: 200 };
  }
  const $ = load(html);
  const title = words($('title').text());
  if (!/Committee Members/iu.test(title)) return invalid;

  const parsed: { readonly seat: string; readonly holder: HolderName }[] = [];
  let unread = 0;

  for (const h2 of $('h2.wp-block-heading').toArray()) {
    const heading = words($(h2).text());
    const dm = /^District\s+(\d+[A-Z]?)$/iu.exec(heading);
    if (!dm?.[1]) continue;
    const seat = 'District ' + dm[1].toUpperCase();
    const rowBlock = $(h2).nextAll('.kb-row-layout-wrap').first();
    if (!rowBlock.length) continue;

    for (const h4 of rowBlock.find('h4.kt-blocks-info-box-title').toArray()) {
      const raw = words($(h4).text());
      if (!raw) continue;
      const holder = cleanMemberName(raw);
      if (!holder) {
        unread++;
        continue;
      }
      parsed.push({ seat, holder });
    }
  }

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const id = personId(item.holder);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MD',
        kind: null,
        name: 'Baltimore County Republican Party',
        county: 'Baltimore County',
      },
      officeTitle: `Central Committee Member, ${item.seat}`,
      seat: item.seat,
      holder: item.holder,
      party: 'republican',
      sourceUrl: BALTIMORE_URL,
      quote: ['Baltimore County Republican Central Committee', item.seat, item.holder.full].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 10) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseWorcesterDemocraticCommittee(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: WORCESTER_URL } as const;
  if (!mdBatch3Period(today)) return invalid;
  if (hasUnexpectedTerms(html)) {
    return { kind: 'refused', directory: key, url: WORCESTER_URL, status: 200 };
  }
  const $ = load(html);
  const title = words($('title').text());
  if (!/Committee Members/iu.test(title) || !/Worcester/iu.test(title)) return invalid;

  const parsed: { readonly seat: string; readonly holder: HolderName }[] = [];
  let unread = 0;

  for (const box of $('.elementor-image-box-content').toArray()) {
    const rawName = words($(box).find('.elementor-image-box-title').first().text());
    const desc = words($(box).find('.elementor-image-box-description').first().text());
    if (!rawName || !desc) continue;
    let seat: string | null = null;
    const dm = /^District\s+(\d+)\b/iu.exec(desc);
    if (dm?.[1]) seat = 'District ' + dm[1];
    else if (/^At\s+Large\b/iu.test(desc)) seat = 'At-Large';
    if (!seat) continue;

    const holder = cleanMemberName(rawName);
    if (!holder) {
      unread++;
      continue;
    }
    parsed.push({ seat, holder });
  }

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const id = personId(item.holder);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MD',
        kind: null,
        name: 'Worcester County Democratic Party',
        county: 'Worcester County',
      },
      officeTitle: `Central Committee Member, ${item.seat}`,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: WORCESTER_URL,
      quote: ['Worcester County Democratic Central Committee', item.seat, item.holder.full].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 6) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchMdHtml(
  ctx: RunContext,
  directory: string,
  url: string,
  parser: (html: string, today: string) => DirectoryRead,
): Promise<DirectoryRead> {
  if (!mdBatch3Period(ctx.today)) return { kind: 'not_found', directory, url };
  const parts: Uint8Array[] = [];
  const maxBytes = 1_500_000;
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MD',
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
  if (result.status !== 200 || result.aborted || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return parser(new TextDecoder('utf-8').decode(Buffer.concat(parts)), ctx.today);
}

export function readMontgomeryDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return fetchMdHtml(ctx, SOURCE_IDS[0], MONTGOMERY_URL, parseMontgomeryDemocraticCommittee);
}

export function readBaltimoreRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return fetchMdHtml(ctx, SOURCE_IDS[1], BALTIMORE_URL, parseBaltimoreRepublicanCommittee);
}

export function readWorcesterDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return fetchMdHtml(ctx, SOURCE_IDS[2], WORCESTER_URL, parseWorcesterDemocraticCommittee);
}
