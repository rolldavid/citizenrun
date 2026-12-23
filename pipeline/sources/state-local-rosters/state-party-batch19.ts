// Official State Party Central Committee, Executive Committee, Congressional District Chair,
// and County Chair rosters across seven uncovered states (NY, VT, NE, AR, WI, ND, OR):
// 1. New York State Democratic Committee Members (150 Assembly Districts, nydems.org)
// 2. New York Democratic County Chairs (62 counties, nydems.org)
// 3. Vermont Democratic Party State Committee (14 counties, 2025-2027, vtdemocrats.org)
// 4. Nebraska Democratic Party County Chairs (nebraskademocrats.org)
// 5. Democratic Party of Arkansas State Executive Committee (arkdems.org)
// 6. Republican Party of Wisconsin Executive Committee (wisgop.org)
// 7. Democratic Party of Wisconsin State Officers (wisdems.org)
// 8. Democratic Party of Wisconsin Congressional District Chairs (wisdems.org)
// 9. North Dakota Republican Party Executive Committee (ndgop.org)
// 10. Democratic Party of Oregon State Officers & DNC Members (dpo.org)
// 11. Democratic Party of Oregon Congressional District Chairs (dpo.org)
//
// Reads only sitting party officeholder names, roles, and district/county labels. Discards all
// emails, phone numbers, hired staff sections, ex-officio public-office sections, and vacancies.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'ny-democratic-state-committee',
  'ny-democratic-county-chairs',
  'vt-democratic-state-committee',
  'ne-democratic-county-chairs',
  'ar-democratic-executive-committee',
  'wi-republican-executive-committee',
  'wi-democratic-officers',
  'wi-democratic-congressional-chairs',
  'nd-republican-executive-committee',
  'or-democratic-officers',
  'or-democratic-congressional-chairs',
] as const;

export type StatePartyBatch19Key = (typeof SOURCE_IDS)[number];

const NY_DEM_SC_URL = 'https://www.nydems.org/about/state-committee';
const NY_DEM_CO_URL = 'https://www.nydems.org/about/counties';
const VT_DEM_SC_URL = 'https://www.vtdemocrats.org/state-committee';
const NE_DEM_CO_URL = 'https://nebraskademocrats.org/county-parties/';
const AR_DEM_EC_URL = 'https://www.arkdems.org/leadership/';
const WI_GOP_EC_URL = 'https://wisgop.org/the-wisconsin-gop-team/';
const WI_DEM_OFF_URL = 'https://wisdems.org/our-party/officers-staff-2/';
const WI_DEM_CD_URL = 'https://wisdems.org/our-party/more/congressional-districts/';
const ND_GOP_EC_URL = 'https://ndgop.org/state-committee/';
const OR_DEM_OFF_URL = 'https://dpo.org/party/dpo-officers/';
const OR_DEM_CD_URL = 'https://dpo.org/party/congressional-district-chairs/';

const MAX_HTML_BYTES = 2_500_000;
const SEP = ' … ';
const PARTY_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
] as const;

export const NY_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'New York State Democratic Committee Members',
  publisher: 'New York State Democratic Party',
  url: NY_DEM_SC_URL,
  hosts: ['www.nydems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official New York State Democratic Party roster of sitting elected State Committee members across all 150 New York State Assembly Districts (N.Y. Elec. Law § 2-102). Zero personal contact fields on page.',
};

export const NY_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NY',
  name: 'New York Democratic County Chairs',
  publisher: 'New York State Democratic Party',
  url: NY_DEM_CO_URL,
  hosts: ['www.nydems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official New York State Democratic Party directory of sitting County Democratic Chairs across all 62 New York counties. Reads only county name and sitting chair/co-chair names; zero personal contact fields retained.',
};

export const VT_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'VT',
  name: 'Vermont Democratic Party State Committee (2025-2027)',
  publisher: 'Vermont Democratic Party',
  url: VT_DEM_SC_URL,
  hosts: ['www.vtdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.vtdemocrats.org/terms-and-conditions',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS, 'termStart', 'termEnd'],
  notes:
    'Official Vermont Democratic Party 2025-2027 State Committee roster across all 14 counties (County Chairs, Delegates, and Alternates; 17 V.S.A. § 2311). Zero personal contact fields.',
};

export const NE_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'NE',
  name: 'Nebraska Democratic Party County Chairs',
  publisher: 'Nebraska Democratic Party',
  url: NE_DEM_CO_URL,
  hosts: ['nebraskademocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://nebraskademocrats.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Nebraska Democratic Party County Parties directory listing sitting named county chairs. Skips VACANT and Available Upon Request entries and retains zero contact details.',
};

export const AR_DEMOCRATIC_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'AR',
  name: 'Democratic Party of Arkansas State Executive Committee',
  publisher: 'Democratic Party of Arkansas',
  url: AR_DEM_EC_URL,
  hosts: ['www.arkdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.arkdems.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Democratic Party of Arkansas roster of sitting State Executive Committee officers and Congressional District 1-4 Representatives. Excludes the Staff section and retains zero contact data.',
};

export const WI_REPUBLICAN_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'WI',
  name: 'Republican Party of Wisconsin Executive Committee',
  publisher: 'Republican Party of Wisconsin',
  url: WI_GOP_EC_URL,
  hosts: ['wisgop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://wisgop.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Republican Party of Wisconsin Executive Committee directory (officers, National Committeeman/woman, Council Chairs, and 1st-8th Congressional District Chairs and Vice Chairs). Excludes RPW Executive Staff and all email addresses.',
};

export const WI_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'WI',
  name: 'Democratic Party of Wisconsin State Officers',
  publisher: 'Democratic Party of Wisconsin',
  url: WI_DEM_OFF_URL,
  hosts: ['wisdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://wisdems.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Democratic Party of Wisconsin state party officers roster (Chair, 1st & 2nd Vice Chairs, Secretary, Treasurer). Zero personal contact fields retained.',
};

export const WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'WI',
  name: 'Democratic Party of Wisconsin Congressional District Chairs',
  publisher: 'Democratic Party of Wisconsin',
  url: WI_DEM_CD_URL,
  hosts: ['wisdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://wisdems.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Democratic Party of Wisconsin directory of sitting 1st-8th Congressional District Chairs. Discards all phone numbers and email addresses at parse time.',
};

export const ND_REPUBLICAN_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[8],
  state: 'ND',
  name: 'North Dakota Republican Party Executive Committee',
  publisher: 'North Dakota Republican Party',
  url: ND_GOP_EC_URL,
  hosts: ['ndgop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://ndgop.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...PARTY_FIELDS],
  notes:
    'Official North Dakota Republican Party Executive Committee roster covering RNC Members, Party Officers, and Regional Chairmen. Excludes ex-officio public-office State Leadership and drops all contact blocks at parse time.',
};

export const OR_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[9],
  state: 'OR',
  name: 'Democratic Party of Oregon Officers and DNC Members',
  publisher: 'Democratic Party of Oregon',
  url: OR_DEM_OFF_URL,
  hosts: ['dpo.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Democratic Party of Oregon roster of sitting State Officers and Democratic National Committee Members. Discards all email buttons at parse time.',
};

export const OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[10],
  state: 'OR',
  name: 'Democratic Party of Oregon Congressional District Chairs',
  publisher: 'Democratic Party of Oregon',
  url: OR_DEM_CD_URL,
  hosts: ['dpo.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Democratic Party of Oregon roster of sitting 1st-6th Congressional District Committee Chairs. Discards all email buttons and external links at parse time.',
};

export const STATE_PARTY_BATCH19_SOURCES: readonly DirectorySource[] = [
  NY_DEMOCRATIC_STATE_COMMITTEE,
  NY_DEMOCRATIC_COUNTY_CHAIRS,
  VT_DEMOCRATIC_STATE_COMMITTEE,
  NE_DEMOCRATIC_COUNTY_CHAIRS,
  AR_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  WI_REPUBLICAN_EXECUTIVE_COMMITTEE,
  WI_DEMOCRATIC_OFFICERS,
  WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
  ND_REPUBLICAN_EXECUTIVE_COMMITTEE,
  OR_DEMOCRATIC_OFFICERS,
  OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
] as const;

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|unknown|available\s+upon\s+request|pending|none|tbd|open|interim|acting|contact\s+us|coming\s+soon)\b/iu;

const HONORIFIC_PREFIX_RE = /^(?:Col\.|Dr\.|Rev\.|Hon\.|Rep\.|Sen\.|Mayor)\s+/iu;
const RETIRED_SUFFIX_RE = /\s*\(Ret\.?\)\s*$/iu;

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(day);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(HONORIFIC_PREFIX_RE, '')
      .replace(RETIRED_SUFFIX_RE, ''),
  );
  if (!cleaned || NON_INCUMBENT_RE.test(cleaned)) return null;
  if (/@|\d{3}[-.)\s]\d{3}/u.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || !holder.first || !holder.last) return null;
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function finalizeRows(
  directory: StatePartyBatch19Key,
  url: string,
  rows: DirectoryRow[],
  unread: readonly string[],
  minExpected: number,
): DirectoryRead {
  if (rows.length < minExpected) return { kind: 'format', directory, url };
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(rows);
  if (clean.rows.length < minExpected) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: [...unread],
  };
}

/** 1. Parses New York State Democratic Committee members across all 150 Assembly Districts. */
export function parseNyDemStateCommitteeHtml(
  html: string,
  day: string,
  minExpected: number = 100,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: NY_DEM_SC_URL };
  const $ = load(html);
  const headings = $('h2.district-group__title').toArray();
  if (headings.length === 0) return { kind: 'format', directory: key, url: NY_DEM_SC_URL };

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];

  for (const h2 of headings) {
    const titleText = words($(h2).text());
    const m = /Assembly District\s+(\d{1,3})\b/iu.exec(titleText);
    if (!m?.[1]) continue;
    const seat = `Assembly District ${String(Number(m[1]))}`;
    const list = $(h2).next('ul');
    for (const li of list.find('li.member').toArray()) {
      const rawName = words($(li).text());
      if (!rawName) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${seat} | ${rawName}`);
        continue;
      }
      const dk = `${seat}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'NY', name: 'New York State Democratic Party', kind: null, county: null },
        officeTitle: 'New York State Democratic Committee Member',
        bodyName: 'New York State Democratic Committee',
        seat,
        holder,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: NY_DEM_SC_URL,
        quote: `${seat}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, NY_DEM_SC_URL, rows, unread, minExpected);
}

/** 2. Parses New York Democratic County Chairs across all 62 counties. */
export function parseNyDemCountyChairsHtml(
  html: string,
  day: string,
  minExpected: number = 40,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: NY_DEM_CO_URL };
  const $ = load(html);
  const items = $('li.crow').toArray();
  if (items.length === 0) return { kind: 'format', directory: key, url: NY_DEM_CO_URL };

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];

  for (const li of items) {
    const countyRaw = words($(li).find('.crow__name').first().text());
    const chairEl = $(li).find('.crow__chair').first().clone();
    chairEl.find('.sr-only').remove();
    const chairRaw = words(chairEl.text().replace(/^Chair\s*:\s*/iu, ''));
    if (!countyRaw || !chairRaw) continue;
    const countyName = countyRaw.replace(/\s*\([^)]+\)\s*$/u, '').trim();
    const unitName = `${countyName} County`;
    const names = chairRaw
      .split(/\s+(?:and|&)\s+/iu)
      .map((s) => words(s))
      .filter(Boolean);
    const role = names.length > 1 ? 'Co-Chair' : 'Chair';

    for (const rawName of names) {
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${unitName} | ${rawName}`);
        continue;
      }
      const dk = `${unitName.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'NY', name: unitName, kind: 'county', county: unitName },
        officeTitle: 'County Democratic Chair',
        bodyName: `${unitName} Democratic Committee`,
        holder,
        role,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: NY_DEM_CO_URL,
        quote: `${countyRaw} Chair: ${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, NY_DEM_CO_URL, rows, unread, minExpected);
}

const VT_ALLOWED_ROLES: Readonly<Record<string, string>> = {
  chair: 'Chair',
  delegate: 'Delegate',
  'first alternate': 'First Alternate',
  'second alternate': 'Second Alternate',
  'third alternate': 'Third Alternate',
};

/** 3. Parses Vermont Democratic Party 2025-2027 State Committee members across all 14 counties. */
export function parseVtDemStateCommitteeHtml(
  html: string,
  day: string,
  minExpected: number = 40,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: VT_DEM_SC_URL };
  const $ = load(html);
  const elements = $('h2, h3, h4').toArray();
  if (elements.length === 0) return { kind: 'format', directory: key, url: VT_DEM_SC_URL };

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let currentCounty: string | null = null;
  let pendingName: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h2') {
      const m = /^([A-Za-z ]+?)\s+County$/iu.exec(text);
      currentCounty = m?.[1] ? `${words(m[1])} County` : null;
      pendingName = null;
      continue;
    }
    if (currentCounty === null) continue;
    if (tag === 'h3') {
      pendingName = text;
      continue;
    }
    if (tag === 'h4' && pendingName !== null) {
      const role = VT_ALLOWED_ROLES[text.toLowerCase()];
      const rawName = pendingName;
      pendingName = null;
      if (!role) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${currentCounty} | ${role} | ${rawName}`);
        continue;
      }
      const dk = `${currentCounty.toLowerCase()}|${role}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'VT', name: currentCounty, kind: 'county', county: currentCounty },
        officeTitle: 'Vermont Democratic State Committee Member',
        bodyName: 'Vermont Democratic State Committee',
        seat: currentCounty,
        holder,
        role,
        party: 'Democratic',
        selection: 'elected',
        termStart: '2025',
        termEnd: '2027',
        sourceUrl: VT_DEM_SC_URL,
        quote: `${currentCounty}${SEP}${role}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, VT_DEM_SC_URL, rows, unread, minExpected);
}

const NE_COUNTY_NAME_RE = /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?$/u;

/** 4. Parses Nebraska Democratic Party County Chairs directory (skipping vacant/unlisted entries). */
export function parseNeDemCountyChairsHtml(
  html: string,
  day: string,
  minExpected: number = 25,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: NE_DEM_CO_URL };
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];

  for (const p of $('p').toArray()) {
    const bolds = $(p).find('b, strong').toArray();
    if (bolds.length === 0) continue;
    // Extract ordered (county, chair) pairs from child nodes so merged entries like Wheeler + York split cleanly.
    const tokens: { readonly isBold: boolean; readonly text: string }[] = [];
    for (const node of $(p).contents().toArray()) {
      if ('data' in node && typeof node.data === 'string') {
        const t = words(node.data);
        if (t) tokens.push({ isBold: false, text: t });
      } else if ('tagName' in node && typeof node.tagName === 'string') {
        const tag = node.tagName.toLowerCase();
        if (tag === 'br') continue;
        const t = words($(node).text());
        if (!t) continue;
        const hasBold = tag === 'b' || tag === 'strong' || $(node).find('b, strong').length > 0;
        tokens.push({ isBold: hasBold, text: t });
      }
    }

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok || !tok.isBold || !NE_COUNTY_NAME_RE.test(tok.text)) continue;
      const next = tokens[i + 1];
      if (!next || next.isBold) continue;
      const county = tok.text;
      const rawName = next.text;
      if (NON_INCUMBENT_RE.test(rawName)) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${county} County | ${rawName}`);
        continue;
      }
      const unitName = `${county} County`;
      const dk = `${unitName.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'NE', name: unitName, kind: 'county', county: unitName },
        officeTitle: 'County Democratic Chair',
        bodyName: `${unitName} Democratic Party`,
        holder,
        role: 'Chair',
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: NE_DEM_CO_URL,
        quote: `${unitName}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, NE_DEM_CO_URL, rows, unread, minExpected);
}

/** 5. Parses Democratic Party of Arkansas State Executive Committee (excluding Staff section). */
export function parseArDemExecutiveCommitteeHtml(
  html: string,
  day: string,
  minExpected: number = 15,
): DirectoryRead {
  const key = SOURCE_IDS[4];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: AR_DEM_EC_URL };
  const $ = load(html);
  const elements = $('h2, h4').toArray();
  if (elements.length === 0) return { kind: 'format', directory: key, url: AR_DEM_EC_URL };

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let section: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h2') {
      if (/^Executive Committee$/iu.test(text)) {
        section = 'At-Large';
      } else if (/^District\s+[1-4]$/iu.test(text)) {
        section = `Congressional ${text}`;
      } else if (/^Staff$/iu.test(text)) {
        section = null;
      }
      continue;
    }
    if (section === null) continue;
    const role = words($(el).next().text());
    if (!role || /\b(?:director|staff|coordinator|manager)\b/iu.test(role)) continue;
    const holder = cleanPerson(text);
    if (!holder) {
      unread.push(`${section} | ${role} | ${text}`);
      continue;
    }
    const dk = `${section}|${role.toLowerCase()}|${personId(holder)}`;
    if (seen.has(dk)) continue;
    seen.add(dk);
    const row = directoryRow({
      directory: key,
      unit: { state: 'AR', name: 'Democratic Party of Arkansas', kind: null, county: null },
      officeTitle: 'Democratic Party of Arkansas Executive Committee Member',
      bodyName: 'Democratic Party of Arkansas State Executive Committee',
      seat: section,
      holder,
      role,
      party: 'Democratic',
      selection: 'elected',
      sourceUrl: AR_DEM_EC_URL,
      quote: `${section}${SEP}${role}${SEP}${holder.full}`,
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, AR_DEM_EC_URL, rows, unread, minExpected);
}

/** 6. Parses Republican Party of Wisconsin Executive Committee (excluding RPW Executive Staff). */
export function parseWiRepExecutiveCommitteeHtml(
  html: string,
  day: string,
  minExpected: number = 15,
): DirectoryRead {
  const key = SOURCE_IDS[5];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: WI_GOP_EC_URL };
  const $ = load(html);
  const elements = $('h2, h4').toArray();
  if (elements.length === 0) return { kind: 'format', directory: key, url: WI_GOP_EC_URL };

  const h4Texts: string[] = [];
  let inExec = false;
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (tag === 'h2') {
      if (/RPW Executive Committee/iu.test(text)) inExec = true;
      else if (inExec) inExec = false;
      continue;
    }
    if (inExec && text) h4Texts.push(text);
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];

  for (let i = 0; i + 1 < h4Texts.length; i += 2) {
    const role = h4Texts[i] ?? '';
    const rawName = h4Texts[i + 1] ?? '';
    if (!role || !rawName) continue;
    const holder = cleanPerson(rawName);
    if (!holder) {
      unread.push(`${role} | ${rawName}`);
      continue;
    }
    const cdMatch =
      /^(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth)\s+Congressional\s+District/iu.exec(
        role,
      );
    const seat = cdMatch?.[1] ? `${cdMatch[1]} Congressional District` : 'At-Large';
    const dk = `${role.toLowerCase()}|${personId(holder)}`;
    if (seen.has(dk)) continue;
    seen.add(dk);
    const row = directoryRow({
      directory: key,
      unit: { state: 'WI', name: 'Republican Party of Wisconsin', kind: null, county: null },
      officeTitle: 'Republican Party of Wisconsin Executive Committee Member',
      bodyName: 'Republican Party of Wisconsin Executive Committee',
      seat,
      holder,
      role,
      party: 'Republican',
      selection: 'elected',
      sourceUrl: WI_GOP_EC_URL,
      quote: `${role}${SEP}${holder.full}`,
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, WI_GOP_EC_URL, rows, unread, minExpected);
}

const WI_DEM_OFFICER_ROLES = new Set([
  'chair',
  '1st vice chair',
  '2nd vice chair',
  'secretary',
  'treasurer',
]);

/** 7. Parses Democratic Party of Wisconsin State Officers. */
export function parseWiDemOfficersHtml(
  html: string,
  day: string,
  minExpected: number = 4,
): DirectoryRead {
  const key = SOURCE_IDS[6];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: WI_DEM_OFF_URL };
  const $ = load(html);
  const elements = $('h4, h3').toArray();
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let pendingRole: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h4') {
      pendingRole = WI_DEM_OFFICER_ROLES.has(text.toLowerCase()) ? text : null;
      continue;
    }
    if (tag === 'h3' && pendingRole !== null) {
      const role = pendingRole;
      pendingRole = null;
      const holder = cleanPerson(text);
      if (!holder) {
        unread.push(`${role} | ${text}`);
        continue;
      }
      const dk = `${role.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'WI', name: 'Democratic Party of Wisconsin', kind: null, county: null },
        officeTitle: 'Democratic Party of Wisconsin State Officer',
        bodyName: 'Democratic Party of Wisconsin Administrative Committee',
        seat: 'At-Large',
        holder,
        role,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: WI_DEM_OFF_URL,
        quote: `${role}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, WI_DEM_OFF_URL, rows, unread, minExpected);
}

/** 8. Parses Democratic Party of Wisconsin Congressional District Chairs (1st-8th CD). */
export function parseWiDemCongressionalChairsHtml(
  html: string,
  day: string,
  minExpected: number = 6,
): DirectoryRead {
  const key = SOURCE_IDS[7];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: WI_DEM_CD_URL };
  const $ = load(html);
  const elements = $('h4, h3').toArray();
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let pendingChair: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h4') {
      const m = /^Chair\s*:\s*(.+)$/iu.exec(text);
      pendingChair = m?.[1] ? words(m[1]) : null;
      continue;
    }
    if (tag === 'h3' && pendingChair !== null) {
      const rawName = pendingChair;
      pendingChair = null;
      const dm = /^(\d{1,2}(?:st|nd|rd|th)\s+Congressional\s+District)$/iu.exec(text);
      if (!dm?.[1]) continue;
      const seat = dm[1];
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${seat} | ${rawName}`);
        continue;
      }
      const dk = `${seat.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'WI', name: 'Democratic Party of Wisconsin', kind: null, county: null },
        officeTitle: 'Congressional District Democratic Chair',
        bodyName: 'Democratic Party of Wisconsin Administrative Committee',
        seat,
        holder,
        role: `${seat} Chair`,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: WI_DEM_CD_URL,
        quote: `${seat}${SEP}Chair: ${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, WI_DEM_CD_URL, rows, unread, minExpected);
}

const ND_INCLUDED_SECTIONS = new Set(['rnc members', 'party officers', 'regional chairmen']);

/** 9. Parses North Dakota Republican Party Executive Committee (RNC, Officers, Regional Chairs). */
export function parseNdRepExecutiveCommitteeHtml(
  html: string,
  day: string,
  minExpected: number = 8,
): DirectoryRead {
  const key = SOURCE_IDS[8];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: ND_GOP_EC_URL };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];

  for (const h3 of $('h3').toArray()) {
    const section = words($(h3).text());
    if (!ND_INCLUDED_SECTIONS.has(section.toLowerCase())) continue;
    const container = $(h3).next();
    for (const card of container.find('.ndgop-exec-card').toArray()) {
      const role = words($(card).find('.ndgop-exec-role').first().text());
      const rawName = words($(card).find('.ndgop-exec-name').first().text());
      if (!role || !rawName) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread.push(`${section} | ${role} | ${rawName}`);
        continue;
      }
      const seat = /^Region\s+/iu.test(role) ? role.replace(/\s*·\s*/gu, ' - ') : 'At-Large';
      const dk = `${role.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'ND', name: 'North Dakota Republican Party', kind: null, county: null },
        officeTitle: 'North Dakota Republican Executive Committee Member',
        bodyName: 'North Dakota Republican Party Executive Committee',
        seat,
        holder,
        role: /^Region\s+/iu.test(role) ? 'Regional Chairman' : role,
        party: 'Republican',
        selection: 'elected',
        sourceUrl: ND_GOP_EC_URL,
        quote: `${section}${SEP}${role}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, ND_GOP_EC_URL, rows, unread, minExpected);
}

const OR_DEM_OFFICER_ROLES = new Set([
  'chair',
  'vice chair',
  'secretary',
  'treasurer',
  'democratic national committee member',
]);

/** 10. Parses Democratic Party of Oregon State Officers and DNC Members. */
export function parseOrDemOfficersHtml(
  html: string,
  day: string,
  minExpected: number = 5,
): DirectoryRead {
  const key = SOURCE_IDS[9];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: OR_DEM_OFF_URL };
  const $ = load(html);
  const elements = $('h4, h3').toArray();
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let pendingRole: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h4') {
      pendingRole = OR_DEM_OFFICER_ROLES.has(text.toLowerCase()) ? text : null;
      continue;
    }
    if (tag === 'h3' && pendingRole !== null) {
      const role = pendingRole;
      pendingRole = null;
      const holder = cleanPerson(text);
      if (!holder) {
        unread.push(`${role} | ${text}`);
        continue;
      }
      const dk = `${role.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'OR', name: 'Democratic Party of Oregon', kind: null, county: null },
        officeTitle: 'Democratic Party of Oregon State Officer',
        bodyName: 'Democratic Party of Oregon State Central Committee',
        seat: 'At-Large',
        holder,
        role,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: OR_DEM_OFF_URL,
        quote: `${role}${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, OR_DEM_OFF_URL, rows, unread, minExpected);
}

/** 11. Parses Democratic Party of Oregon Congressional District Chairs (1st-6th CD). */
export function parseOrDemCongressionalChairsHtml(
  html: string,
  day: string,
  minExpected: number = 5,
): DirectoryRead {
  const key = SOURCE_IDS[10];
  if (!validIsoDay(day)) return { kind: 'format', directory: key, url: OR_DEM_CD_URL };
  const $ = load(html);
  const elements = $('h4, h3').toArray();
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const unread: string[] = [];
  let pendingSeat: string | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) continue;
    if (tag === 'h4') {
      const m = /^(\d{1,2}(?:st|nd|rd|th)\s+Congressional\s+District)\s+Committee\s+Chair$/iu.exec(
        text,
      );
      pendingSeat = m?.[1] ? words(m[1]) : null;
      continue;
    }
    if (tag === 'h3' && pendingSeat !== null) {
      const seat = pendingSeat;
      pendingSeat = null;
      const holder = cleanPerson(text);
      if (!holder) {
        unread.push(`${seat} | ${text}`);
        continue;
      }
      const dk = `${seat.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      const row = directoryRow({
        directory: key,
        unit: { state: 'OR', name: 'Democratic Party of Oregon', kind: null, county: null },
        officeTitle: 'Congressional District Democratic Committee Chair',
        bodyName: 'Democratic Party of Oregon State Central Committee',
        seat,
        holder,
        role: `${seat} Committee Chair`,
        party: 'Democratic',
        selection: 'elected',
        sourceUrl: OR_DEM_CD_URL,
        quote: `${seat} Committee Chair${SEP}${holder.full}`,
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, OR_DEM_CD_URL, rows, unread, minExpected);
}

type StatePartyReaderSpec = {
  readonly key: StatePartyBatch19Key;
  readonly state: string;
  readonly url: string;
  readonly parse: (html: string, day: string) => DirectoryRead;
};

const STATE_PARTY_SPECS: ReadonlyMap<StatePartyBatch19Key, StatePartyReaderSpec> = new Map([
  [
    SOURCE_IDS[0],
    { key: SOURCE_IDS[0], state: 'NY', url: NY_DEM_SC_URL, parse: parseNyDemStateCommitteeHtml },
  ],
  [
    SOURCE_IDS[1],
    { key: SOURCE_IDS[1], state: 'NY', url: NY_DEM_CO_URL, parse: parseNyDemCountyChairsHtml },
  ],
  [
    SOURCE_IDS[2],
    { key: SOURCE_IDS[2], state: 'VT', url: VT_DEM_SC_URL, parse: parseVtDemStateCommitteeHtml },
  ],
  [
    SOURCE_IDS[3],
    { key: SOURCE_IDS[3], state: 'NE', url: NE_DEM_CO_URL, parse: parseNeDemCountyChairsHtml },
  ],
  [
    SOURCE_IDS[4],
    {
      key: SOURCE_IDS[4],
      state: 'AR',
      url: AR_DEM_EC_URL,
      parse: parseArDemExecutiveCommitteeHtml,
    },
  ],
  [
    SOURCE_IDS[5],
    {
      key: SOURCE_IDS[5],
      state: 'WI',
      url: WI_GOP_EC_URL,
      parse: parseWiRepExecutiveCommitteeHtml,
    },
  ],
  [
    SOURCE_IDS[6],
    { key: SOURCE_IDS[6], state: 'WI', url: WI_DEM_OFF_URL, parse: parseWiDemOfficersHtml },
  ],
  [
    SOURCE_IDS[7],
    {
      key: SOURCE_IDS[7],
      state: 'WI',
      url: WI_DEM_CD_URL,
      parse: parseWiDemCongressionalChairsHtml,
    },
  ],
  [
    SOURCE_IDS[8],
    {
      key: SOURCE_IDS[8],
      state: 'ND',
      url: ND_GOP_EC_URL,
      parse: parseNdRepExecutiveCommitteeHtml,
    },
  ],
  [
    SOURCE_IDS[9],
    { key: SOURCE_IDS[9], state: 'OR', url: OR_DEM_OFF_URL, parse: parseOrDemOfficersHtml },
  ],
  [
    SOURCE_IDS[10],
    {
      key: SOURCE_IDS[10],
      state: 'OR',
      url: OR_DEM_CD_URL,
      parse: parseOrDemCongressionalChairsHtml,
    },
  ],
]);

/** Fetches and parses one official state party committee or county-chair roster. */
export async function readStatePartyBatch19(
  ctx: RunContext,
  key: StatePartyBatch19Key,
): Promise<DirectoryRead> {
  const spec = STATE_PARTY_SPECS.get(key);
  if (!spec) return { kind: 'format', directory: key, url: '' };
  const file = await fetchBody(ctx, spec.url, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: spec.state,
  });
  if (file.kind !== 'ok') return readFailure(key, file);
  const html = new TextDecoder('utf-8').decode(file.bytes);
  return spec.parse(html, ctx.today);
}
