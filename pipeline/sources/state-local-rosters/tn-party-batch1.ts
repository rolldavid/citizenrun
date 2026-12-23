// Sitting Tennessee statewide & county political party rosters:
// 1. Tennessee Republican Party — County GOP Chairs across all 95 counties (T.C.A. § 2-13-103)
// 2. Tennessee Republican Party — State Executive Committee (33 State Senate districts, 66 seats)
// 3. Tennessee Democratic Party — County Democratic Chairs across Tennessee counties
// 4. Tennessee Democratic Party — State Executive Committee (officers, regional vice chairs, 33 districts)
// Drops all phone numbers, email addresses, websites, and social links at parse time.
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
  'tn-republican-county-chairs',
  'tn-republican-state-executive-committee',
  'tn-democratic-county-chairs',
  'tn-democratic-executive-committee',
] as const;

const TNGOP_CHAIRS_URL = 'https://tngop.org/find-your-county-gop';
const TNGOP_SEC_URL = 'https://tngop.org/state-executive-committee';
const TNDP_CHAIRS_URL = 'https://tndp.org/county-parties/';
const TNDP_EXEC_URL = 'https://tndp.org/our-story/executive-committee/';
const SEP = ' … ';

export const TN_REPUBLICAN_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TN',
  name: 'Find Your County GOP — Tennessee Republican Party',
  publisher: 'Tennessee Republican Party',
  url: TNGOP_CHAIRS_URL,
  hosts: ['tngop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tngop.org/privacy-policy-terms-of-service',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Tennessee Republican County Party Chairs across Tennessee counties. Reads only county heading and first chair name line before contact breaks; drops phone, email, and social lines at parse time.',
};

export const TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'TN',
  name: 'State Executive Committee — Tennessee Republican Party',
  publisher: 'Tennessee Republican Party',
  url: TNGOP_SEC_URL,
  hosts: ['tngop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tngop.org/privacy-policy-terms-of-service',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Tennessee Republican Party State Executive Committee members across all 33 Tennessee State Senate districts (T.C.A. § 2-13-103). Reads only member name and Senate district; drops email lines at parse time.',
};

export const TN_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'TN',
  name: 'County Parties — Tennessee Democratic Party',
  publisher: 'Tennessee Democratic Party',
  url: TNDP_CHAIRS_URL,
  hosts: ['tndp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tndp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Tennessee Democratic County Party Chairs across Tennessee counties. Reads only county heading and Chair name; drops phone numbers, emails, and bylaws links at parse time.',
};

export const TN_DEMOCRATIC_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'TN',
  name: 'Executive Committee — Tennessee Democratic Party',
  publisher: 'Tennessee Democratic Party',
  url: TNDP_EXEC_URL,
  hosts: ['tndp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tndp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Tennessee Democratic Party State Executive Committee officers, regional vice chairs, and State Senate district representatives (T.C.A. § 2-13-103). Drops email addresses and credentials at parse time.',
};

export const TN_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  TN_REPUBLICAN_COUNTY_CHAIRS,
  TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  TN_DEMOCRATIC_COUNTY_CHAIRS,
  TN_DEMOCRATIC_EXECUTIVE_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|coming\s+soon|reorganiz\w*)\b/iu;

const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Rep\.?|Sen\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function tnPartyPeriod(day: string): boolean {
  return validDay(day) && day >= '2025-01-01' && day < '2029-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  let s = raw
    .replaceAll('\u00a0', ' ')
    .replaceAll('\u202d', '')
    .replaceAll('\u202c', '')
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/"[^"]*"/gu, ' ')
    .replace(/\([^)]*\)/gu, ' ');
  s = words(s);
  for (let i = 0; i < 2; i++) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  s = words(s.replace(/,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?|D\.?D\.?S\.?)$/iu, ''));
  if (!s || s.includes('@') || /\d{3}[.-]\d{3}/u.test(s) || NON_INCUMBENT.test(s)) return null;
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

function firstLineBeforeBr(htmlFragment: string): string {
  const beforeBr = htmlFragment.split(/<br\s*\/?>/iu)[0] ?? '';
  const $ = load(`<div>${beforeBr}</div>`);
  $('a').remove();
  return words($('div').text());
}

export function parseTnGopCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: TNGOP_CHAIRS_URL } as const;
  if (!tnPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (
    !/County GOP|Tennessee Republican/iu.test(
      words($('title').text() + ' ' + $('h1,h2').first().text()),
    )
  ) {
    return invalid;
  }

  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h3.kv-ee-title, h2.kv-ee-title, h3, h4').each((_, h) => {
    const heading = words($(h).text());
    const countyMatch = /^([A-Za-z.' -]+?)\s+County$/iu.exec(heading);
    if (!countyMatch?.[1]) return;
    const county = words(countyMatch[1]);
    const nextEl = $(h).next();
    if (nextEl.length === 0) return;
    totalRaw++;
    const rawName = firstLineBeforeBr(nextEl.html() ?? '');
    const holder = cleanPerson(rawName);
    if (!holder) return;
    parsed.push({
      county,
      holder,
      quote: [`${county} County`, holder.full, 'Republican County Chair'].join(SEP),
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
        state: 'TN',
        kind: null,
        name: `${item.county} County Republican Party`,
        county: `${item.county} County`,
      },
      officeTitle: 'County Party Chair',
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'republican',
      sourceUrl: TNGOP_CHAIRS_URL,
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

export function parseTnGopStateExecutiveCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: TNGOP_SEC_URL } as const;
  if (!tnPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/State Executive Committee/iu.test(words($('body').text()))) return invalid;

  const unit = {
    state: 'TN',
    kind: null,
    name: 'Tennessee Republican Party State Executive Committee',
    county: null,
  } as const;

  const parsed: {
    readonly district: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h3.kv-ee-title, h3').each((_, h) => {
    const clone = $(h).clone();
    clone.find('span[style*="display:none"], span[style*="display: none"]').remove();
    const rawName = words(clone.text());
    const nextEl = $(h).next();
    if (!rawName || nextEl.length === 0) return;
    const distLine = firstLineBeforeBr(nextEl.html() ?? '');
    const distMatch = /^(District\s+\d{1,2})\b/iu.exec(distLine);
    if (!distMatch?.[1]) return;
    totalRaw++;
    const holder = cleanPerson(rawName);
    if (!holder) return;
    const district = words(distMatch[1]);
    parsed.push({
      district,
      holder,
      quote: ['TN GOP State Executive Committee', district, holder.full].join(SEP),
    });
  });

  if (parsed.length < 20) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.district.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: 'State Executive Committee Member',
      seat: `Senate ${item.district}`,
      holder: item.holder,
      party: 'republican',
      sourceUrl: TNGOP_SEC_URL,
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

export function parseTnDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: TNDP_CHAIRS_URL } as const;
  if (!tnPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/County Parties/iu.test(words($('title').text()))) return invalid;

  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  $('h2.team-member-title').each((_, h) => {
    const heading = words($(h).text());
    const countyMatch = /^([A-Za-z.' -]+?)\s+County$/iu.exec(heading);
    if (!countyMatch?.[1]) return;
    const county = words(countyMatch[1]);
    const card = $(h).parent().parent().clone();
    card.find('h2.team-member-title, a').remove();
    const cardText = words(card.text());
    const chairMatch =
      /\bChair\s+(.+?)(?:\s+(?:\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|Web\s+URL|Bylaws|Events|Facebook|Instagram|Twitter|WEBSITE|mailto:)|\s+\S+@\S+|$)/iu.exec(
        cardText,
      );
    if (!chairMatch?.[1]) return;
    totalRaw++;
    const holder = cleanPerson(chairMatch[1]);
    if (!holder) return;
    parsed.push({
      county,
      holder,
      quote: [`${county} County`, holder.full, 'Democratic County Chair'].join(SEP),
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
        state: 'TN',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: 'County Party Chair',
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: TNDP_CHAIRS_URL,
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

export function parseTnDemocraticExecutiveCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: TNDP_EXEC_URL } as const;
  if (!tnPartyPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Executive Committee/iu.test(words($('title').text()))) return invalid;

  const unit = {
    state: 'TN',
    kind: null,
    name: 'Tennessee Democratic Party State Executive Committee',
    county: null,
  } as const;

  const parsed: {
    readonly officeTitle: string;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  // 1. State officers and regional vice chairs (h2.team-member-title)
  $('h2.team-member-title').each((_, h) => {
    const rawName = words($(h).text());
    const card = $(h).parent().parent().clone();
    card.find('h2.team-member-title, a').remove();
    const rawRole = words(card.text().replace(/\S+@\S+/gu, ' '));
    if (!rawName || !rawRole) return;
    totalRaw++;
    const holder = cleanPerson(rawName);
    if (!holder || NON_INCUMBENT.test(rawRole)) return;
    parsed.push({
      officeTitle: rawRole,
      seat: null,
      holder,
      quote: ['TN Democratic Executive Committee', rawRole, holder.full].join(SEP),
    });
  });

  // 2. Senate District Executive Committee Members (h2.elementor-heading-title "District N")
  $('h2.elementor-heading-title').each((_, h) => {
    const heading = words($(h).text());
    const distMatch = /^(District\s+\d{1,2})$/iu.exec(heading);
    if (!distMatch?.[1]) return;
    const district = words(distMatch[1]);
    const container = $(h).closest('.e-con');
    const nameEls = container
      .find(
        '.elementor-widget-heading h3, .elementor-widget-heading h4, .elementor-widget-text-editor p, .elementor-widget-heading p, .elementor-heading-title',
      )
      .toArray();
    for (const el of nameEls) {
      const text = words($(el).text());
      if (!text || /^District\s+\d+$/iu.test(text) || text.includes('@')) continue;
      totalRaw++;
      const holder = cleanPerson(text);
      if (!holder) continue;
      parsed.push({
        officeTitle: 'State Executive Committee Member',
        seat: `Senate ${district}`,
        holder,
        quote: ['TN Democratic Executive Committee', district, holder.full].join(SEP),
      });
    }
  });

  if (parsed.length < 20) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup =
      item.officeTitle.toLowerCase() +
      ':' +
      (item.seat ?? '').toLowerCase() +
      ':' +
      personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: item.officeTitle,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: TNDP_EXEC_URL,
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

async function fetchText(
  ctx: RunContext,
  key: string,
  url: string,
  maxBytes: number,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'TN',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory: key, url };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export async function readTnGopCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!tnPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[0], url: TNGOP_CHAIRS_URL };
  }
  const html = await fetchText(ctx, SOURCE_IDS[0], TNGOP_CHAIRS_URL, 2_000_000);
  if (typeof html !== 'string') return html;
  return parseTnGopCountyChairs(html, ctx.today);
}

export async function readTnGopStateExecutiveCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!tnPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[1], url: TNGOP_SEC_URL };
  }
  const html = await fetchText(ctx, SOURCE_IDS[1], TNGOP_SEC_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseTnGopStateExecutiveCommittee(html, ctx.today);
}

export async function readTnDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!tnPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[2], url: TNDP_CHAIRS_URL };
  }
  const html = await fetchText(ctx, SOURCE_IDS[2], TNDP_CHAIRS_URL, 3_000_000);
  if (typeof html !== 'string') return html;
  return parseTnDemocraticCountyChairs(html, ctx.today);
}

export async function readTnDemocraticExecutiveCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!tnPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[3], url: TNDP_EXEC_URL };
  }
  const html = await fetchText(ctx, SOURCE_IDS[3], TNDP_EXEC_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseTnDemocraticExecutiveCommittee(html, ctx.today);
}
