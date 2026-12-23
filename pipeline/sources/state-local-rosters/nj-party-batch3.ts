// Union County, New Jersey sitting County Committee member rosters published by
// the Union County Clerk on unioncountyvotes.com (N.J.S.A. 19:5-3).
// Reads only municipality, ward, district, and member name columns from pages 3+;
// street addresses (x >= 340) and municipal chair summary pages are never retained.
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'nj-union-democratic-committee',
  'nj-union-republican-committee',
] as const;

const LISTING_URL = 'https://unioncountyvotes.com/elected-officials/';
const HOST = 'unioncountyvotes.com';
const MAX_HTML_BYTES = 1_000_000;
const MAX_PDF_BYTES = 3_000_000;
const SEP = ' … ';

type UnionParty = 'democratic' | 'republican';

type UnionConfig = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly party: UnionParty;
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly unitName: string;
  readonly linkPattern: RegExp;
  readonly coverBanner: string;
  readonly expectedTerm: string;
  readonly termEnd: string;
  readonly minDay: string;
  readonly maxDay: string;
};

const UNION_DEM_CFG: UnionConfig = {
  key: 'nj-union-democratic-committee',
  party: 'democratic',
  partyLabel: 'Democratic',
  unitName: 'Union County Democratic Party',
  linkPattern: /\/Dem-County-Committee-2023-2027[^"'\s]*\.pdf$/iu,
  coverBanner: 'UNION COUNTY DEMOCRATIC COMMITTEE',
  expectedTerm: 'JUNE 2023 TO JUNE 2027',
  termEnd: '2027-06',
  minDay: '2026-08-11',
  maxDay: '2027-07-01',
};

const UNION_REP_CFG: UnionConfig = {
  key: 'nj-union-republican-committee',
  party: 'republican',
  partyLabel: 'Republican',
  unitName: 'Union County Republican Party',
  linkPattern: /\/REP-COUNTY-COMMITTEE-2026-2030[^"'\s]*\.pdf$/iu,
  coverBanner: 'UNION COUNTY REPUBLICAN COMMITTEE',
  expectedTerm: 'JUNE 2026 TO JUNE 2030',
  termEnd: '2030-06',
  minDay: '2026-09-08',
  maxDay: '2030-07-01',
};

export const NJ_UNION_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: UNION_DEM_CFG.key,
  state: 'NJ',
  name: 'Union County Democratic Committee Roster (2023-2027)',
  publisher: 'Union County Clerk',
  url: LISTING_URL,
  hosts: [HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://unioncountyvotes.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'termEnd', 'asOf', 'bodyPage'],
  notes:
    'Official Union County Clerk Democratic County Committee PDF for the June 2023 to June 2027 term. Reads only municipality, ward, district, and sitting member name from pages 3+; omits street addresses (x >= 340), vacancies, and summary pages.',
};

export const NJ_UNION_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: UNION_REP_CFG.key,
  state: 'NJ',
  name: 'Union County Republican Committee Roster (2026-2030)',
  publisher: 'Union County Clerk',
  url: LISTING_URL,
  hosts: [HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://unioncountyvotes.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'termEnd', 'asOf', 'bodyPage'],
  notes:
    'Official Union County Clerk Republican County Committee PDF for the June 2026 to June 2030 term. Reads only municipality, ward, district, and sitting member name from pages 3+; omits street addresses (x >= 340), vacancies, and summary pages.',
};

const NON_INCUMBENT =
  /\b(?:vacan\w*|unfilled|open|pending|deceased|resigned|removed|unknown|none|tbd|candidate|acting|interim|to be filled|no petition)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

const PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'das',
  'dos',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
]);

function titleCaseToken(raw: string, isFirst: boolean): string {
  const trailComma = raw.endsWith(',') ? ',' : '';
  const core = trailComma ? raw.slice(0, -1) : raw;
  const upper = core.toUpperCase();
  const suffix = SUFFIX_CANON[upper];
  if (suffix !== undefined) return suffix + trailComma;
  if (/^[A-Z]\.?$/u.test(upper)) return upper + trailComma;
  const lower = core.toLowerCase();
  if (!isFirst && PARTICLES.has(lower)) return lower + trailComma;
  const normalized = lower
    .split(/([-’'])/u)
    .map((part, idx, arr) => {
      if (part === '-' || part === "'" || part === '’') return part === '’' ? "'" : part;
      if (part === '') return '';
      if (idx > 0 && (arr[idx - 1] === "'" || arr[idx - 1] === '’') && part.length === 1) {
        return part.toUpperCase();
      }
      if (/^mc[a-z]{2,}/u.test(part)) {
        return 'Mc' + part.charAt(2).toUpperCase() + part.slice(3);
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('');
  return normalized + trailComma;
}

export function normalizeUnionMemberName(raw: string): HolderName | null {
  const collapsed = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!collapsed || NON_INCUMBENT.test(collapsed)) return null;
  if (/\d|@/u.test(collapsed)) return null;
  const cleaned = collapsed
    .replace(/\s*,\s*/gu, ', ')
    .replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu, (_, s: string) => {
      const canon = SUFFIX_CANON[s.toUpperCase()] ?? s;
      return /^(?:Jr|Sr)/iu.test(canon) ? ', ' + canon : ' ' + canon;
    });
  const tokens = cleaned.split(' ').filter((t) => t !== '');
  if (tokens.length < 2 || tokens.length > 7) return null;
  const titled = tokens.map((tok, i) => titleCaseToken(tok, i === 0)).join(' ');
  const holder = holderName(titled);
  if (!holder || !holder.first || !holder.last || holder.full !== titled) return null;
  if (hasUnsafeComma(titled, holder)) return null;
  return holder;
}

const ORDINAL_WARD: Readonly<Record<string, string>> = {
  FIRST: '1',
  SECOND: '2',
  THIRD: '3',
  FOURTH: '4',
  FIFTH: '5',
  SIXTH: '6',
  SEVENTH: '7',
  EIGHTH: '8',
  NINTH: '9',
  TENTH: '10',
};

function parseWardLine(text: string): string | null {
  const m1 = /^(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH) WARD$/u.exec(
    text,
  );
  if (m1?.[1]) return ORDINAL_WARD[m1[1]] ?? null;
  const m2 = /^WARD\s+(\d{1,2})$/u.exec(text);
  return m2?.[1] ? String(Number(m2[1])) : null;
}

function parseMunicipalityLine(text: string): string | null {
  const m = /^(TOWNSHIP|BOROUGH|CITY|TOWN)\s+OF\s+([A-Z][A-Z .'-]+)$/u.exec(text);
  if (!m?.[1] || !m[2]) return null;
  const kind = m[1].charAt(0) + m[1].slice(1).toLowerCase();
  const place = m[2]
    .split(' ')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
  return `${place} ${kind}`;
}

function parseDistrictCode(text: string): string | null {
  const m1 = /^(\d{1,2})D$/u.exec(text);
  if (m1?.[1] && Number(m1[1]) > 0) return String(Number(m1[1]));
  const m2 = /^D(\d{1,2})$/u.exec(text);
  if (m2?.[1] && Number(m2[1]) > 0) return String(Number(m2[1]));
  return null;
}

const MONTH_NUM: Readonly<Record<string, string>> = {
  JANUARY: '01',
  FEBRUARY: '02',
  MARCH: '03',
  APRIL: '04',
  MAY: '05',
  JUNE: '06',
  JULY: '07',
  AUGUST: '08',
  SEPTEMBER: '09',
  OCTOBER: '10',
  NOVEMBER: '11',
  DECEMBER: '12',
};

function parseRevisionDate(coverText: string): string | null {
  const slash = /Revised\s+(\d{1,2})\/(\d{1,2})\/(20\d{2})/iu.exec(coverText);
  if (slash?.[1] && slash[2] && slash[3]) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  const named =
    /Revised\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(20\d{2})/iu.exec(
      coverText,
    );
  if (named?.[1] && named[2] && named[3]) {
    const mm = MONTH_NUM[named[1].toUpperCase()];
    if (mm) return `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
  }
  return null;
}

function groupPageLines(items: readonly PdfItem[]): { y: number; cols: PdfItem[] }[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; cols: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= 3) {
      last.cols.push(item);
    } else {
      lines.push({ y: item.y, cols: [item] });
    }
  }
  for (const line of lines) line.cols.sort((a, b) => a.x - b.x);
  return lines;
}

export function unionCommitteePdfUrl(html: string, party: UnionParty): string | null {
  const cfg = party === 'democratic' ? UNION_DEM_CFG : UNION_REP_CFG;
  const $ = load(html);
  const hasBadTerms = $('a[href]')
    .toArray()
    .some((a) =>
      /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
        words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
      ),
    );
  if (hasBadTerms) return null;
  const matches = $('a[href]')
    .toArray()
    .map((a) => URL.parse(($(a).attr('href') ?? '').trim(), LISTING_URL)?.href ?? '')
    .filter((href) => {
      if (!href) return false;
      const u = URL.parse(href);
      return u?.protocol === 'https:' && u.hostname === HOST && cfg.linkPattern.test(u.pathname);
    });
  const unique = [...new Set(matches)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
}

export function parseUnionCommitteePages(
  pages: readonly (readonly PdfItem[])[],
  party: UnionParty,
  bodyPage: string,
  today: string,
): DirectoryRead {
  const cfg = party === 'democratic' ? UNION_DEM_CFG : UNION_REP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: bodyPage } as const;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(today) || today < cfg.minDay || today >= cfg.maxDay) {
    return invalid;
  }
  if (pages.length < 3) return invalid;

  const coverText = words((pages[0] ?? []).map((i) => i.str).join(' '));
  if (
    !coverText.toUpperCase().includes(cfg.coverBanner) ||
    !coverText.toUpperCase().includes(cfg.expectedTerm)
  ) {
    return invalid;
  }
  const asOf = parseRevisionDate(coverText);
  if (!asOf || asOf > today) return invalid;

  let currentMuni: string | null = null;
  let currentWard: string | null = null;
  let currentDistrict: string | null = null;
  const seenSeatPerson = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (let p = 2; p < pages.length; p++) {
    const lines = groupPageLines(pages[p] ?? []);
    for (const line of lines) {
      if (line.y < 55) continue; // Footer revision date / page number
      const fullLine = words(line.cols.map((c) => c.str).join(' '));
      const upperFull = fullLine.toUpperCase();
      if (
        !fullLine ||
        upperFull === 'DEMOCRATIC COUNTY COMMITTEE' ||
        upperFull === 'REPUBLICAN COUNTY COMMITTEE' ||
        /^JUNE \d{4} TO JUNE \d{4}$/u.test(upperFull) ||
        /^(?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\s+\d{1,2},\s+\d{4}$/u.test(
          upperFull,
        ) ||
        /^\d+$/u.test(upperFull)
      ) {
        continue;
      }

      const muni = parseMunicipalityLine(upperFull);
      if (muni) {
        currentMuni = muni;
        currentWard = null;
        currentDistrict = null;
        continue;
      }

      const ward = parseWardLine(upperFull);
      if (ward) {
        currentWard = ward;
        currentDistrict = null;
        continue;
      }

      // District code sits at left column (x < 100); member name sits in [100, 340); street address sits at x >= 340 and is NEVER read.
      const leftText = words(
        line.cols
          .filter((c) => c.x < 100)
          .map((c) => c.str)
          .join(' '),
      ).toUpperCase();
      if (leftText) {
        const dist = parseDistrictCode(leftText);
        if (dist) currentDistrict = dist;
      }

      const nameText = words(
        line.cols
          .filter((c) => c.x >= 100 && c.x < 340)
          .map((c) => c.str)
          .join(' '),
      );
      if (!nameText || !currentMuni || !currentDistrict) continue;
      if (NON_INCUMBENT.test(nameText)) continue;

      const holder = normalizeUnionMemberName(nameText);
      if (!holder) {
        unread++;
        continue;
      }

      const seat =
        currentWard !== null
          ? `${currentMuni} Ward ${currentWard} District ${currentDistrict}`
          : `${currentMuni} District ${currentDistrict}`;
      const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${seat}|${pk}`;
      if (seenSeatPerson.has(dedupeKey)) continue;
      seenSeatPerson.add(dedupeKey);

      const row = directoryRow({
        directory: cfg.key,
        unit: { state: 'NJ', kind: null, name: cfg.unitName, county: 'Union County' },
        officeTitle: 'County Committee Member',
        seat,
        holder,
        party: cfg.party,
        termEnd: cfg.termEnd,
        asOf,
        bodyPage,
        sourceUrl: LISTING_URL,
        quote: [cfg.coverBanner, cfg.expectedTerm, seat, holder.full].join(SEP),
        readOn: today,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: cfg.key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readUnionCommittee(ctx: RunContext, party: UnionParty): Promise<DirectoryRead> {
  const cfg = party === 'democratic' ? UNION_DEM_CFG : UNION_REP_CFG;
  if (ctx.today < cfg.minDay || ctx.today >= cfg.maxDay) {
    return { kind: 'not_found', directory: cfg.key, url: LISTING_URL };
  }
  const htmlBytes = await fetchBytes(ctx, cfg.key, LISTING_URL, MAX_HTML_BYTES);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = unionCommitteePdfUrl(htmlBytes.toString('utf8'), party);
  if (!pdfUrl) return { kind: 'format', directory: cfg.key, url: LISTING_URL };

  const pdfBytes = await fetchBytes(ctx, cfg.key, pdfUrl, MAX_PDF_BYTES);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(pdfBytes);
  } catch {
    return { kind: 'format', directory: cfg.key, url: pdfUrl };
  }
  return parseUnionCommitteePages(pages, party, pdfUrl, ctx.today);
}

export function readNjUnionDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readUnionCommittee(ctx, 'democratic');
}

export function readNjUnionRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readUnionCommittee(ctx, 'republican');
}
