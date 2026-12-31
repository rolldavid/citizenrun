// Texas county tax-office governing-body readers and verified Census-address district sites:
// 1. Williamson County Tax Office (`tx-williamson-districts`): open water district boards only
//    (10 open boards; excludes all 11 appointed ESDs and MUD 17).
// 2. Dallas County Tax Office (`tx-dallas-tax-districts`): yearly governing-body PDFs for special
//    districts (flood control and water districts).
// 3. Montgomery County Tax Office (`tx-montgomery-tax-districts`): AcroForm PDF fields
//    (`Member NameRow1`..`Row5`) via `unpdf` annotations for open water districts.
// 4. Verified Census-address own district board pages (`tx-census-district-sites`), explicitly
//    excluding Woodside MUD 1 (whose Census URL points to The Woodlands MUD 1 in Montgomery County)
//    and excluding held/spam/stale pages.
//
// Strict data quality & privacy gates:
// - Streams PDFs/HTML in memory (`transientStream: true`) and drops all phones, emails, and
//   mailing/street addresses before constructing any `DirectoryRow`.
// - Leaves out ended terms, vacant rows, and appointed/excluded boards.
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { resolveTxDistrictTermEnd } from '../sd-rosters.ts';
import { parseTxDirectoryBoardHtml } from './tx-district-directories.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'tx-williamson-districts',
  'tx-dallas-tax-districts',
  'tx-montgomery-tax-districts',
  'tx-census-district-sites',
  'tx-open-district-sites',
] as const;

const MAX_BYTES = 10_000_000;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// 1. Williamson County Tax Office (`tx-williamson-districts`)

export const TX_WILLIAMSON_TAX_INDEX_URL = 'https://tax.wilcotx.gov/';
export const TX_WILLIAMSON_DEFAULT_PDF_URL =
  'https://tax.wilcotx.gov/Portals/0/2026%20Taxing%20Units%20Governing%20Body.pdf';

export const TX_WILLIAMSON_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: 'Williamson County Tax Office — Taxing Units Governing Body List',
  publisher: 'Williamson County Tax Assessor-Collector',
  url: TX_WILLIAMSON_TAX_INDEX_URL,
  hosts: ['tax.wilcotx.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: TX_WILLIAMSON_TAX_INDEX_URL,
    sentence:
      'Public Texas Tax Code § 26.16(d-1)(2) list of governing body members published by the Williamson County Tax Office.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Reads only the 10 verified open water district boards from the Williamson County Tax Office governing-body PDF so it never overwrites district own pages. Excludes all 11 appointed ESDs and strips all phones and emails.',
};

/**
 * The 10 verified open elected water district boards in Williamson County (`open_today === yes`).
 * Maps normalized PDF district name -> canonical Census unit name + key.
 * All 11 Williamson County ESDs (appointed under Tex. Health & Safety Code § 775.034) and
 * MUD #17 (mismatched board mailboxes) are excluded.
 */
export const TX_WILLIAMSON_OPEN_BOARDS: Readonly<
  Record<string, { readonly unitName: string; readonly unitKey: string }>
> = Object.freeze({
  'atlas ranch mud': {
    unitName: 'Atlas Ranch Municipal Utility District',
    unitKey: 'census:253115',
  },
  'lower bushy creek wc&id': {
    unitName: 'Lower Brushy Creek Water Control and Improvement District',
    unitKey: 'census:218595',
  },
  'lower brushy creek wc&id': {
    unitName: 'Lower Brushy Creek Water Control and Improvement District',
    unitKey: 'census:218595',
  },
  'parkside on the river mud #2': {
    unitName: 'Parkside on the River Municipal Utility District 2',
    unitKey: 'census:253216',
  },
  'parkside on the river mud #3': {
    unitName: 'Parkside on the River Municipal Utility District 3',
    unitKey: 'census:253217',
  },
  'shell road mud': { unitName: 'Shell Road Municipal Utility District', unitKey: 'census:250927' },
  'williamson county mud #19d': {
    unitName: 'Williamson County Municipal Utility District 19D',
    unitKey: 'census:253244',
  },
  'williamson county mud #35': {
    unitName: 'Williamson County Municipal Utility District 35',
    unitKey: 'census:253247',
  },
  'williamson county mud #39': {
    unitName: 'Williamson County Municipal Utility District 39',
    unitKey: 'census:253249',
  },
  'williamson county mud #46': {
    unitName: 'Williamson County Municipal Utility District 46',
    unitKey: 'census:252904',
  },
  'woodside mud': { unitName: 'Woodside Mud 1', unitKey: 'census:253252' },
  'woodside mud 1': { unitName: 'Woodside Mud 1', unitKey: 'census:253252' },
});

const WILLIAMSON_ESD_RE = /\b(?:esd|emergency\s+services?\s+district)\b/iu;
const WILLIAMSON_ROLE_RE =
  /^(President|Vice[\s-]*President|Secretary|Assistant\s+Secretary|Asst\.?\s*Secretary|Treasurer|Assistant\s+Treasurer|Director|Chair(?:man|person|woman)?|Vice[\s-]*Chair(?:man|person|woman)?)\b[:\s-]*(.*)$/iu;
const CONTACT_STRIP_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bP\.?\s*O\.?\s*Box\b.*$|\b\d{1,5}\s+[A-Za-z0-9 .]+(?:St|Ave|Blvd|Dr|Rd|Ln|Way|Ct|Pkwy|Hwy)\b.*$)/giu;

/** Discovers the newest Governing Body PDF link on `https://tax.wilcotx.gov/`. */
export function discoverTxWilliamsonPdfUrl(
  html: string,
  baseUrl = TX_WILLIAMSON_TAX_INDEX_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly year: number; readonly url: string }[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (!/\.pdf(?:\?|$)/iu.test(href)) return;
    if (!/governing\s*body/iu.test(`${href} ${text}`)) return;
    try {
      const resolved = new URL(href, baseUrl).toString();
      const yearMatch = /\b(20\d{2})\b/u.exec(`${resolved} ${text}`);
      candidates.push({ year: yearMatch ? Number(yearMatch[1]) : 0, url: resolved });
    } catch {
      // ignore malformed links
    }
  });
  candidates.sort((a, b) => b.year - a.year || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

function normalizeWilliamsonKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\bmunicipal\s+utility\s+district\b/gu, 'mud')
    .replace(/\bwater\s+control\s+(?:and|&)\s+improvement\s+district\b/gu, 'wc&id')
    .replace(/\bno\.?\s*(\d+[a-z]?)\b/gu, '#$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses extracted text from the Williamson County Taxing Units Governing Body PDF into PII-free
 * `DirectoryRow` entries for the 10 verified open water districts only.
 */
export function parseTxWilliamsonPdfText(
  pdfText: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    /** Minimum total boards expected in the full county PDF (set lower in unit fixtures). */
    readonly minBoardsParsed?: number;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly totalBoardsParsed: number;
  readonly droppedContact: number;
  readonly belowBoardFloor: boolean;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], totalBoardsParsed: 0, droppedContact: 0, belowBoardFloor: true, unread: [] };
  }
  const lines = pdfText
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  // Group into per-unit sections: a district heading line followed by officer lines starting at President/Chair.
  type Section = {
    readonly unitRaw: string;
    readonly members: { readonly role: string; readonly name: string }[];
  };
  const sections: Section[] = [];
  let currentUnit: string | null = null;
  let currentMembers: { readonly role: string; readonly name: string }[] = [];

  const flush = (): void => {
    if (currentUnit !== null && currentMembers.length > 0) {
      sections.push({ unitRaw: currentUnit, members: currentMembers });
    }
    currentMembers = [];
  };

  for (const line of lines) {
    const cleanedLine = words(line.replace(CONTACT_STRIP_RE, ' '));
    if (cleanedLine === '') continue;

    const roleMatch = WILLIAMSON_ROLE_RE.exec(cleanedLine);
    if (roleMatch !== null) {
      const role = words(roleMatch[1] ?? '');
      const rest = words(roleMatch[2] ?? '').replace(/^[-–:,\s]+|[-–:,\s]+$/gu, '');
      if (rest !== '' && !/^vacan/iu.test(rest) && currentUnit !== null) {
        currentMembers.push({ role, name: rest });
      }
      continue;
    }

    // Check if the line names a taxing unit / special district heading.
    if (
      /\b(?:MUD|WC&?ID|WSID|ESD|Municipal\s+Utility|Water\s+Control|Emergency\s+Services|Limited\s+District|Watershed)\b/iu.test(
        cleanedLine,
      ) &&
      !/^(?:Taxing\s+Units|Governing\s+Body|Page\s+\d)/iu.test(cleanedLine)
    ) {
      flush();
      currentUnit = cleanedLine;
    }
  }
  flush();

  const minBoards = opts.minBoardsParsed ?? 90;
  const belowBoardFloor = sections.length < minBoards;
  if (belowBoardFloor) {
    return {
      rows: [],
      totalBoardsParsed: sections.length,
      droppedContact: 0,
      belowBoardFloor: true,
      unread: [],
    };
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const section of sections) {
    if (WILLIAMSON_ESD_RE.test(section.unitRaw)) continue;
    const normKey = normalizeWilliamsonKey(section.unitRaw);
    const openTarget = TX_WILLIAMSON_OPEN_BOARDS[normKey];
    if (openTarget === undefined) continue;

    const seen = new Set<string>();
    for (const member of section.members) {
      if (looksPersonal(member.name)) continue;
      const holder = holderName(member.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(member.name, holder)
      ) {
        unread.push(`${openTarget.unitName} | ${member.name}`);
        continue;
      }
      const dedup = `${openTarget.unitKey}|${holder.full.toLowerCase()}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);

      rawRows.push(
        directoryRow({
          directory: TX_WILLIAMSON_DISTRICTS.key,
          unit: {
            state: 'TX',
            name: openTarget.unitName,
            kind: 'special_district',
            county: 'Williamson County',
          },
          officeTitle: 'Board of Directors',
          bodyName: `${openTarget.unitName} Board of Directors`,
          holder,
          role: member.role,
          sourceUrl: opts.sourceUrl,
          quote: words(`${section.unitRaw} | ${member.role} | ${holder.full}`),
          readOn: opts.readOn,
          asOf: opts.readOn,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    totalBoardsParsed: sections.length,
    droppedContact: clean.droppedContact,
    belowBoardFloor: false,
    unread: withoutContact(unread),
  };
}

async function streamBytes(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly kind: 'fail'; readonly read: DirectoryRead; readonly directory?: string }
> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return {
      kind: 'fail',
      read: readFailure(TX_WILLIAMSON_DISTRICTS.key, failureOf(url, streamed)),
    };
  }
  if (streamed.aborted || streamed.status !== 200) {
    return {
      kind: 'fail',
      read: { kind: 'fetch_error', directory: TX_WILLIAMSON_DISTRICTS.key, url: streamed.finalUrl },
    };
  }
  return { kind: 'ok', bytes: new Uint8Array(Buffer.concat(chunks)), finalUrl: streamed.finalUrl };
}

export async function readTxWilliamsonDistricts(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
): Promise<DirectoryRead> {
  const directory = TX_WILLIAMSON_DISTRICTS.key;
  const indexRes = await streamBytes(ctx, TX_WILLIAMSON_TAX_INDEX_URL);
  const pdfUrl =
    indexRes.kind === 'ok'
      ? (discoverTxWilliamsonPdfUrl(
          Buffer.from(indexRes.bytes).toString('utf8'),
          indexRes.finalUrl,
        ) ?? TX_WILLIAMSON_DEFAULT_PDF_URL)
      : TX_WILLIAMSON_DEFAULT_PDF_URL;

  const pdfRes = await streamBytes(ctx, pdfUrl);
  if (pdfRes.kind !== 'ok') {
    return { ...pdfRes.read, directory };
  }
  let text = '';
  try {
    const extracted = await extractText(pdfRes.bytes, { mergePages: true });
    text = Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text;
  } catch {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }
  const parsed = parseTxWilliamsonPdfText(text, {
    sourceUrl: pdfRes.finalUrl,
    readOn: ctx.today,
  });
  if (parsed.belowBoardFloor) {
    return { kind: 'format', directory, url: pdfRes.finalUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

// ---------------------------------------------------------------------------------------------
// 2. Dallas County Tax Office (`tx-dallas-tax-districts`)

export const TX_DALLAS_TAX_INDEX_URL =
  'https://www.dallascounty.org/departments/tax/truth-taxation.php';

export const TX_DALLAS_TAX_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'TX',
  name: 'Dallas County Tax Office — Governing Body PDFs (Special Districts)',
  publisher: 'Dallas County Tax Office',
  url: TX_DALLAS_TAX_INDEX_URL,
  hosts: ['www.dallascounty.org'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.dallascounty.org/about-us/privacy-policy/',
    sentence:
      'Public Texas Tax Code § 26.16 governing body information PDFs published by the Dallas County Tax Office.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Reads special-district governing-body PDFs (flood control and water districts) from the Dallas County Tax Office truth-in-taxation page. Strips all phone and email columns.',
};

const DALLAS_SPECIAL_DISTRICT_RE =
  /\b(?:flood\s+control|utility\s+district|water\s+(?:control|district|improvement)|levee\s+improvement|mud|fwsd|wcid|fcd)\b/iu;
const DALLAS_NON_DISTRICT_RE =
  /\b(?:city\s+of|town\s+of|isd\b|school\s+district|county\s+of\s+dallas|dallas\s+county\s+college|parkland|hospital)\b/iu;

export type DallasDistrictPdfLink = {
  readonly districtName: string;
  readonly url: string;
  readonly year: number;
};

/** Discovers special-district governing-body PDF links from the newest available year folder on the Dallas County index page. */
export function discoverTxDallasDistrictPdfLinks(
  html: string,
  opts: { readonly baseUrl?: string; readonly year?: number } = {},
): readonly DallasDistrictPdfLink[] {
  const baseUrl = opts.baseUrl ?? TX_DALLAS_TAX_INDEX_URL;
  const maxYear = opts.year ?? Number.POSITIVE_INFINITY;
  const $ = load(html);
  const seen = new Set<string>();
  const candidates: DallasDistrictPdfLink[] = [];

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (!/\.pdf(?:\?|$)/iu.test(href)) return;
    const yearMatch = href.match(/\/(20\d{2})\//u);
    if (yearMatch?.[1] === undefined) return;
    const linkYear = Number.parseInt(yearMatch[1], 10);
    if (!Number.isFinite(linkYear) || linkYear > maxYear) return;
    const label = words($(el).text());
    const combined = `${label} ${decodeURIComponent(href)}`;
    if (!DALLAS_SPECIAL_DISTRICT_RE.test(combined) || DALLAS_NON_DISTRICT_RE.test(combined)) return;
    try {
      const url = new URL(href, baseUrl).toString();
      if (seen.has(url)) return;
      seen.add(url);
      const districtName =
        label !== '' && !/^pdf|download|view|governing\s+body$/iu.test(label)
          ? label.replace(/\s*[-–]\s*20\d{2}.*$/u, '').trim()
          : words(
              decodeURIComponent(url.split('/').pop() ?? '')
                .replace(/\.pdf.*$/iu, '')
                .replace(/[_-]+/gu, ' '),
            );
      if (districtName === '' || looksPersonal(districtName)) return;
      candidates.push({ districtName, url, year: linkYear });
    } catch {
      // ignore invalid URLs
    }
  });

  if (candidates.length === 0) return [];
  const newestYear = Math.max(...candidates.map((c) => c.year));
  const out = candidates.filter((c) => c.year === newestYear);
  out.sort((a, b) => byteOrder(a.districtName, b.districtName) || byteOrder(a.url, b.url));
  return out;
}

const DALLAS_MEMBER_LINE_RE =
  /^(?:(President|Vice[\s-]*President|Secretary|Assistant\s+Secretary|Treasurer|Director|Board\s+Member|Chair(?:man|person|woman)?|Vice[\s-]*Chair)\s*[:\-–|]\s*)?([A-Z][a-zA-Z.'’"-]+(?:\s+[A-Z][a-zA-Z.'’"-]+){1,4})(?:\s*[,|\-–]\s*(President|Vice[\s-]*President|Secretary|Assistant\s+Secretary|Treasurer|Director|Board\s+Member|Chair(?:man|person|woman)?|Vice[\s-]*Chair))?$/u;

/** Parses names and optional officer roles from a Dallas County governing-body text PDF. */
export function parseTxDallasDistrictPdfText(
  pdfText: string,
  opts: {
    readonly districtName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], droppedContact: 0, unread: [] };
  }
  const lines = pdfText
    .split(/\r?\n/u)
    .map((l) => words(l.replace(CONTACT_STRIP_RE, ' ')))
    .filter((l) => l !== '');

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (
      /^(?:governing\s+body|name\s+of|taxing\s+unit|dallas\s+county|phone|email|mailing|address|website|member\s+name|position|title|contact)/iu.test(
        line,
      )
    ) {
      continue;
    }
    const match = DALLAS_MEMBER_LINE_RE.exec(line);
    if (match === null) continue;
    const role = words(match[1] ?? match[3] ?? '') || null;
    const rawName = words(match[2] ?? '');
    if (
      rawName === '' ||
      /^vacan/iu.test(rawName) ||
      /\b(?:district|county|texas|board|governing|body|flood|water|utility|control|levee|dallas|authority)\b/iu.test(
        rawName,
      ) ||
      looksPersonal(rawName)
    ) {
      continue;
    }
    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${opts.districtName} | ${rawName}`);
      continue;
    }
    const dedup = holder.full.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    rawRows.push(
      directoryRow({
        directory: TX_DALLAS_TAX_DISTRICTS.key,
        unit: {
          state: 'TX',
          name: opts.districtName,
          kind: 'special_district',
          county: 'Dallas County',
        },
        officeTitle: 'Board of Directors',
        bodyName: `${opts.districtName} Board of Directors`,
        holder,
        role,
        sourceUrl: opts.sourceUrl,
        quote: words([opts.districtName, ...(role ? [role] : []), holder.full].join(' | ')),
        readOn: opts.readOn,
        asOf: opts.readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  const clean = cleanRows(rawRows);
  return { rows: clean.rows, droppedContact: clean.droppedContact, unread: withoutContact(unread) };
}

export async function readTxDallasTaxDistricts(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
): Promise<DirectoryRead> {
  const directory = TX_DALLAS_TAX_DISTRICTS.key;
  const indexRes = await streamBytes(ctx, TX_DALLAS_TAX_INDEX_URL);
  if (indexRes.kind !== 'ok') return { ...indexRes.read, directory };

  const links = discoverTxDallasDistrictPdfLinks(Buffer.from(indexRes.bytes).toString('utf8'), {
    baseUrl: indexRes.finalUrl,
  });
  if (links.length === 0) {
    return { kind: 'format', directory, url: indexRes.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const link of links) {
    const pdfRes = await streamBytes(ctx, link.url);
    if (pdfRes.kind !== 'ok') {
      if (pdfRes.read.kind === 'refused') refused.push(pdfRes.read.url);
      else failed.push(link.url);
      continue;
    }
    try {
      const extracted = await extractText(pdfRes.bytes, { mergePages: true });
      const text = Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text;
      documents += 1;
      const parsed = parseTxDallasDistrictPdfText(text, {
        districtName: link.districtName,
        sourceUrl: pdfRes.finalUrl,
        readOn: ctx.today,
      });
      allRows.push(...parsed.rows);
      droppedContact += parsed.droppedContact;
      unreadLines.push(...parsed.unread);
    } catch {
      failed.push(pdfRes.finalUrl);
    }
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? TX_DALLAS_TAX_INDEX_URL,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? TX_DALLAS_TAX_INDEX_URL };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      droppedContact + clean.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Montgomery County Tax Office PDF Forms (`tx-montgomery-tax-districts`)

export const TX_MONTGOMERY_TAX_INDEX_URL = 'https://www.mctotx.org/tax_rate_history/index.php';

export const TX_MONTGOMERY_TAX_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'TX',
  name: 'Montgomery County Tax Office — Governing Body Information PDF Forms',
  publisher: 'Montgomery County Tax Assessor-Collector',
  url: TX_MONTGOMERY_TAX_INDEX_URL,
  hosts: ['www.mctotx.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: TX_MONTGOMERY_TAX_INDEX_URL,
    sentence:
      'Public Texas Tax Code § 26.16 yearly Governing Body Information PDF forms published by the Montgomery County Tax Office.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder'],
  notes:
    'Discovers Governing Body Information PDF forms dynamically each week from the Montgomery County Tax Office index page (including 2025/2026 folders), keeps the newest form per taxing body by timestamp, holds inactive state-register districts, reads AcroForm Taxing Unit Name and Member NameRow1..Row5 fields via unpdf, and discards all email, phone, and address fields.',
};

export type MontgomeryOpenDistrictFile = {
  readonly tceqDistrictNumber?: string | null;
  readonly name: string;
  readonly url: string;
  readonly asOf?: string | null;
};

export type MontgomeryDiscoveredForm = {
  readonly districtKey: string;
  readonly name: string;
  readonly url: string;
  readonly timestamp: string | null;
  readonly asOf: string | null;
  readonly folderYear: number;
};

/**
 * Districts listed as Inactive in the Texas state water register whose Montgomery County forms
 * may list temporary first boards: hold rather than publish until active in the register.
 */
export const TX_MONTGOMERY_INACTIVE_DISTRICTS: ReadonlySet<string> = new Set([
  'montgomery county mud 188',
  'montgomery county mud 190',
  'firefly mud 3',
]);

const MONTGOMERY_NON_SPECIAL_DISTRICT_RE =
  /\b(?:city\s+of|town\s+of|village\s+of|isd\b|school\s+district|montgomery\s+county\s*$|lone\s+star\s+college|college\s+district|hospital\s+district|esd\b|emergency\s+services?\s+district|management\s+district|improvement\s+management)\b/iu;

const MONTGOMERY_SPECIAL_DISTRICT_RE =
  /\b(?:mud|wcid|fwsd|pud|sud|ud|dd|drainage\s+district|municipal\s+utility|utility\s+district|water\s+control|fresh\s+water|levee\s+improvement|river\s+authority|groundwater)\b/iu;

/** Normalizes a Montgomery County taxing-unit filename or AcroForm `Taxing Unit Name` to a canonical display name. */
export function normalizeTxMontgomeryDistrictName(raw: string): string {
  let cleaned = words(raw)
    .replace(/\.pdf(?:[?#].*)?$/iu, '')
    .replace(/[_]+/gu, ' ')
    .replace(/^\d{2,5}\s*[-–—]\s*/u, '')
    .replace(/\s*[-–—]?\s*(?:20\d{2}\s+)?governing\s+body\s+information.*$/iu, '')
    .replace(/\s*[-–—]\s*20\d{2}\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  cleaned = cleaned
    .replace(/\bNo\.?\s*#?\s*(\d+[A-Za-z]?)\b/gu, '$1')
    .replace(/#\s*(\d+[A-Za-z]?)\b/gu, '$1')
    .replace(/^EMC\s+MUD\b/iu, 'East Montgomery County MUD')
    .replace(/^East\s+Mont(?:gomery)?(?:\s+Co\.?)?\s+MUD\b/iu, 'East Montgomery County MUD')
    .replace(/^MC\s+MUD\b/iu, 'Montgomery County MUD')
    .replace(/^Mont(?:gomery)?(?:\s+Co\.?)?\s+MUD\b/iu, 'Montgomery County MUD')
    .replace(/^MC\s+WCID\b/iu, 'Montgomery County WCID')
    .replace(/^Mont(?:gomery)?(?:\s+Co\.?)?\s+WCID\b/iu, 'Montgomery County WCID')
    .replace(/^MC\s+FWSD\b/iu, 'Montgomery County FWSD')
    .replace(/^Mont(?:gomery)?(?:\s+Co\.?)?\s+FWSD\b/iu, 'Montgomery County FWSD')
    .replace(/^MC\s+UD\b/iu, 'Montgomery County UD')
    .replace(/^Mont(?:gomery)?(?:\s+Co\.?)?\s+UD\b/iu, 'Montgomery County UD')
    .replace(/^MC\s+DD\s*(\d+[A-Za-z]?)\b/iu, 'Montgomery County Drainage District $1')
    .replace(
      /^Mont(?:gomery)?(?:\s+Co\.?)?\s+DD\s*(\d+[A-Za-z]?)\b/iu,
      'Montgomery County Drainage District $1',
    )
    .replace(/^Drainage\s+District\s+(\d+[A-Za-z]?)\b/iu, 'Montgomery County Drainage District $1')
    .replace(/\bMunicipal\s+Utility\s+District\b/iu, 'MUD')
    .replace(/\bWater\s+Control\s+(?:and|&)\s+Improvement\s+District\b/iu, 'WCID')
    .replace(/\bFresh\s+Water\s+Supply\s+District\b/iu, 'FWSD')
    .replace(/\bPublic\s+Utility\s+District\b/iu, 'PUD')
    .replace(/\bUtility\s+District\b/iu, 'UD')
    .replace(/\s+/gu, ' ')
    .trim();

  return cleaned;
}

/** Canonical deduplication and lookup key for a Montgomery County special district. */
export function normalizeTxMontgomeryDistrictKey(raw: string): string {
  return normalizeTxMontgomeryDistrictName(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseMontgomeryTimestamp(url: string): {
  readonly timestamp: string | null;
  readonly asOf: string | null;
} {
  try {
    const parsed = new URL(url);
    const t = parsed.searchParams.get('t')?.trim() ?? '';
    if (/^\d{8,}$/u.test(t)) {
      const candidateDay = `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
      const asOf = IsoDateSchema.safeParse(candidateDay).success ? candidateDay : null;
      return { timestamp: t, asOf };
    }
  } catch {
    // ignore malformed URL
  }
  return { timestamp: null, asOf: null };
}

/**
 * Discovers all Governing Body Information PDF links on `https://www.mctotx.org/tax_rate_history/index.php`
 * across all year folders (including `2025` forms loaded in 2026 such as Audubon MUD 4), keeps the
 * newest form per taxing body by timestamp/year, and separates inactive state-register districts.
 */
export function discoverTxMontgomeryFormLinks(
  html: string,
  opts: {
    readonly baseUrl?: string;
    readonly inactiveDistricts?: ReadonlySet<string>;
  } = {},
): {
  readonly active: readonly MontgomeryDiscoveredForm[];
  readonly heldInactive: readonly MontgomeryDiscoveredForm[];
} {
  const baseUrl = opts.baseUrl ?? TX_MONTGOMERY_TAX_INDEX_URL;
  const inactiveDistricts = opts.inactiveDistricts ?? TX_MONTGOMERY_INACTIVE_DISTRICTS;
  const $ = load(html);
  const newestByKey = new Map<string, MontgomeryDiscoveredForm>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(new URL(resolved).pathname);
    } catch {
      decodedPath = resolved;
    }
    if (!/\.pdf$/iu.test(decodedPath)) return;
    if (!/governing\s+body\s+information/iu.test(decodedPath)) return;

    const fileBase = decodedPath.split('/').pop() ?? '';
    const nameFromFile = normalizeTxMontgomeryDistrictName(fileBase);
    const linkText = words($(el).text());
    const name = nameFromFile !== '' ? nameFromFile : normalizeTxMontgomeryDistrictName(linkText);
    if (name === '' || looksPersonal(name)) return;
    if (MONTGOMERY_NON_SPECIAL_DISTRICT_RE.test(name)) return;
    if (!MONTGOMERY_SPECIAL_DISTRICT_RE.test(name)) return;

    const districtKey = normalizeTxMontgomeryDistrictKey(name);
    if (districtKey === '') return;

    const { timestamp, asOf } = parseMontgomeryTimestamp(resolved);
    const folderMatch = /\/(20\d{2})\//u.exec(decodedPath);
    const folderYear = folderMatch?.[1] !== undefined ? Number(folderMatch[1]) : 0;

    const candidate: MontgomeryDiscoveredForm = {
      districtKey,
      name,
      url: resolved,
      timestamp,
      asOf,
      folderYear,
    };

    const existing = newestByKey.get(districtKey);
    if (existing === undefined) {
      newestByKey.set(districtKey, candidate);
      return;
    }

    const candTs = candidate.timestamp ?? '';
    const prevTs = existing.timestamp ?? '';
    const isNewer =
      candTs !== prevTs
        ? candTs > prevTs
        : candidate.folderYear !== existing.folderYear
          ? candidate.folderYear > existing.folderYear
          : byteOrder(candidate.url, existing.url) > 0;
    if (isNewer) {
      newestByKey.set(districtKey, candidate);
    }
  });

  const active: MontgomeryDiscoveredForm[] = [];
  const heldInactive: MontgomeryDiscoveredForm[] = [];
  const all = [...newestByKey.values()].sort(
    (a, b) => byteOrder(a.name, b.name) || byteOrder(a.url, b.url),
  );
  for (const form of all) {
    if (inactiveDistricts.has(form.districtKey)) {
      heldInactive.push(form);
    } else {
      active.push(form);
    }
  }
  return { active, heldInactive };
}

/** Open Montgomery County water districts from the 2026 Governing Body Information form list. */
export const TX_MONTGOMERY_OPEN_DISTRICTS: readonly MontgomeryOpenDistrictFile[] = Object.freeze([
  {
    tceqDistrictNumber: '5861313',
    name: 'Montgomery County WCID 205',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20WCID%20205%20-%202026%20Governing%20Body%20Information.pdf?t=202607291028060',
  },
  {
    tceqDistrictNumber: '5858814',
    name: 'Audubon MUD 1',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Audubon%20MUD%201%20-%202026%20Governing%20Body%20Information.pdf?t=202607290928410',
  },
  {
    tceqDistrictNumber: '5857557',
    name: 'Audubon MUD 3',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Audubon%20MUD%203%20-%202026%20Governing%20Body%20Information.pdf?t=202607290929020',
  },
  {
    tceqDistrictNumber: '3035750',
    name: 'Firefly MUD 1',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Firefly%20MUD%201%20-%202026%20Governing%20Body%20Information.pdf?t=202611241230000',
  },
  {
    tceqDistrictNumber: '3035875',
    name: 'Firefly MUD 2',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Firefly%20MUD%202%20-%202026%20Governing%20Body%20Information.pdf?t=202611241232310',
  },
  {
    tceqDistrictNumber: '5857980',
    name: 'Montgomery County MUD 38',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%2038%20-%202026%20Governing%20Body%20Information.pdf?t=202611241655220',
  },
  {
    tceqDistrictNumber: '5860040',
    name: 'Montgomery County MUD 125',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20125%20-%202026%20Governing%20Body%20Information.pdf?t=202607291003190',
  },
  {
    tceqDistrictNumber: '5863862',
    name: 'Montgomery County MUD 128B',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Mont%20MUD%20128B_Governing%20Body%20information.pdf?t=202611231603360',
  },
  {
    tceqDistrictNumber: '5862635',
    name: 'Montgomery County MUD 129',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20129%20-%202026%20Governing%20Body%20information.pdf?t=202607291004140',
  },
  {
    tceqDistrictNumber: '5858018',
    name: 'Montgomery County MUD 136',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20136%20-%202026%20Governing%20Body%20information.pdf?t=202607291004500',
  },
  {
    tceqDistrictNumber: '5857554',
    name: 'Montgomery County MUD 152A',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20152A%20-%202026%20Governing%20Body%20Information.pdf?t=202607291009310',
  },
  {
    tceqDistrictNumber: '5857556',
    name: 'Montgomery County MUD 152B',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20152B%20-%202026%20Governing%20Body%20Information.pdf?t=202607291009540',
  },
  {
    tceqDistrictNumber: '5857561',
    name: 'Montgomery County MUD 152C',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20152C%20-%202026%20Governing%20Body%20Information.pdf?t=202607291010070',
  },
  {
    tceqDistrictNumber: '9000015',
    name: 'Montgomery County MUD 155',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20155%20-%202026%20Governing%20Body%20information.pdf?t=202607291010370',
  },
  {
    tceqDistrictNumber: '9000005',
    name: 'Montgomery County MUD 159',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20159%20-%202026%20Governing%20Body%20Information.pdf?t=202611241235310',
  },
  {
    tceqDistrictNumber: '5857682',
    name: 'Montgomery County MUD 177',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20177%20-%202026%20Governing%20Body%20Information.pdf?t=202611241724240',
  },
  {
    tceqDistrictNumber: '5857706',
    name: 'Montgomery County MUD 183',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20183%20-%202026%20Governing%20Body%20Information.pdf?t=202607291014350',
  },
  {
    tceqDistrictNumber: '5857709',
    name: 'Montgomery County MUD 187',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20187%20-%202026%20Governing%20Body%20Information.pdf?t=202607291015080',
  },
  {
    tceqDistrictNumber: '5855798',
    name: 'Montgomery County MUD 189',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20189%20-%202026%20Governing%20Body%20Information.pdf?t=202607291015220',
  },
  {
    tceqDistrictNumber: '5857770',
    name: 'Montgomery County MUD 191',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20191%20-%202026%20Governing%20Body%20Information.pdf?t=202607291016030',
  },
  {
    tceqDistrictNumber: '9000051',
    name: 'Montgomery County MUD 193',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20193%20-%202026%20Governing%20Body%20Information.pdf?t=202611241236430',
  },
  {
    tceqDistrictNumber: '5857786',
    name: 'Montgomery County MUD 196',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20196%20-%202026%20Governing%20Body%20Information.pdf?t=202607291016170',
  },
  {
    tceqDistrictNumber: '5857793',
    name: 'Montgomery County MUD 201',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20201%20-%202026%20Governing%20Body%20Information.pdf?t=202607291016590',
  },
  {
    tceqDistrictNumber: '9000039',
    name: 'Montgomery County MUD 202A',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20202A%20-%202026%20Governing%20Body%20information.pdf?t=202607291017050',
  },
  {
    tceqDistrictNumber: '9000040',
    name: 'Montgomery County MUD 202B',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20202B%20-%202026%20Governing%20Body%20information.pdf?t=202607291017120',
  },
  {
    tceqDistrictNumber: '5857788',
    name: 'Montgomery County MUD 209',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20209%20-%202026%20Governing%20Body%20Information.pdf?t=202607291017450',
  },
  {
    tceqDistrictNumber: '5857795',
    name: 'Montgomery County MUD 210',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Mont%20MUD%20210_Governing%20Body%20information.pdf?t=202611191112250',
  },
  {
    tceqDistrictNumber: '5857798',
    name: 'Montgomery County MUD 213',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Mont%20MUD%20213_Governing%20Body%20information.pdf?t=202611191114010',
  },
  {
    tceqDistrictNumber: '9000033',
    name: 'Montgomery County MUD 219',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20219%20-%202026%20Governing%20Body%20information.pdf?t=202607291018310',
  },
  {
    tceqDistrictNumber: '5857808',
    name: 'Montgomery County MUD 220',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20220%20-%202026%20Governing%20Body%20information.pdf?t=202607291018390',
  },
  {
    tceqDistrictNumber: '5857838',
    name: 'Montgomery County MUD 238',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20238%20-%202026%20Governing%20Body%20Information.pdf?t=202611241240410',
  },
  {
    tceqDistrictNumber: '9000074',
    name: 'Montgomery County MUD 249',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20249%20-%202026%20Governing%20Body%20Information.pdf?t=202611241241410',
  },
  {
    tceqDistrictNumber: '5857875',
    name: 'Montgomery County MUD 251',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Mont%20MUD%20251_Governing%20Body%20information.pdf?t=202611191115170',
  },
  {
    tceqDistrictNumber: '5857888',
    name: 'Montgomery County MUD 252',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20252%20-%202026%20Governing%20Body%20Information.pdf?t=202611241700580',
  },
  {
    tceqDistrictNumber: '5857897',
    name: 'Montgomery County MUD 261',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/MC%20MUD%20261%20-%202026%20Governing%20Body%20Information.pdf?t=202611241242340',
  },
  {
    tceqDistrictNumber: '7323000',
    name: 'Roman Forest PUD 4',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/707%20-%20Roman%20Forest%20PUD%204%20-%202026%20Governing%20Body%20Information.pdf?t=202610051249540',
  },
  {
    tceqDistrictNumber: '7591800',
    name: 'Spring Creek UD',
    url: 'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Tax%20Rate%20Notices%20&%20Worksheets/Governing%20Body%20Information/2026/Spring%20Creek%20UD%20-%202026%20Governing%20Body%20Information.pdf?t=202607291044330',
  },
]);

const FORM_NAME_FIELD_RE = /member|name/iu;
const FORM_EXCLUDE_FIELD_RE =
  /title|mail|email|phone|tel|cell|mobile|address|unit|contact|fax|zip|city|state|office|web|url/iu;
const FORM_TAXING_UNIT_FIELD_RE = /^taxing\s*unit\s*name$/iu;

/**
 * Parses AcroForm field name/value pairs extracted from a Montgomery County Governing Body
 * Information PDF (`Taxing Unit Name`, `Member NameRow1`..`Member NameRow5`) into PII-free
 * `DirectoryRow` rows. Strictly strips/ignores all email, phone, fax, and address fields,
 * gracefully returns empty rows on empty-field forms (such as Audubon MUD 2), and holds
 * inactive state-register districts.
 */
export function parseTxMontgomeryPdfFormFields(
  fields: Readonly<Record<string, string>>,
  opts: {
    readonly districtName?: string;
    readonly tceqDistrictNumber?: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string | null;
    readonly inactiveDistricts?: ReadonlySet<string>;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
  readonly emptyForm: boolean;
  readonly heldInactive: boolean;
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], droppedContact: 0, unread: [], emptyForm: false, heldInactive: false };
  }

  const keys = Object.keys(fields).sort(byteOrder);
  if (keys.length === 0) {
    return { rows: [], droppedContact: 0, unread: [], emptyForm: true, heldInactive: false };
  }

  const unitFieldKey = keys.find((k) => FORM_TAXING_UNIT_FIELD_RE.test(words(k)));
  const rawUnitFromForm = unitFieldKey !== undefined ? words(fields[unitFieldKey] ?? '') : '';
  const formUnitName =
    rawUnitFromForm !== '' && !looksPersonal(rawUnitFromForm)
      ? normalizeTxMontgomeryDistrictName(rawUnitFromForm)
      : '';
  const districtName =
    opts.districtName !== undefined && opts.districtName.trim() !== ''
      ? normalizeTxMontgomeryDistrictName(opts.districtName)
      : formUnitName;

  if (districtName === '') {
    return { rows: [], droppedContact: 0, unread: [], emptyForm: true, heldInactive: false };
  }

  const inactiveDistricts = opts.inactiveDistricts ?? TX_MONTGOMERY_INACTIVE_DISTRICTS;
  const districtKey = normalizeTxMontgomeryDistrictKey(districtName);
  const formKey = formUnitName !== '' ? normalizeTxMontgomeryDistrictKey(formUnitName) : '';
  if (inactiveDistricts.has(districtKey) || (formKey !== '' && inactiveDistricts.has(formKey))) {
    return { rows: [], droppedContact: 0, unread: [], emptyForm: false, heldInactive: true };
  }

  const effectiveAsOf =
    opts.asOf !== undefined && opts.asOf !== null && IsoDateSchema.safeParse(opts.asOf).success
      ? opts.asOf
      : opts.readOn;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const fieldName of keys) {
    if (!FORM_NAME_FIELD_RE.test(fieldName) || FORM_EXCLUDE_FIELD_RE.test(fieldName)) continue;
    const rawValue = words((fields[fieldName] ?? '').replace(CONTACT_STRIP_RE, ' '));
    if (rawValue === '' || /^vacan|^n\/?a$|^none$/iu.test(rawValue) || looksPersonal(rawValue)) {
      continue;
    }
    const holder = holderName(rawValue);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawValue, holder)
    ) {
      unread.push(`${districtName} | ${rawValue}`);
      continue;
    }
    const dedup = holder.full.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const quotePrefix =
      opts.tceqDistrictNumber !== undefined &&
      opts.tceqDistrictNumber !== null &&
      opts.tceqDistrictNumber !== ''
        ? `${districtName} (TCEQ ${opts.tceqDistrictNumber})`
        : districtName;

    rawRows.push(
      directoryRow({
        directory: TX_MONTGOMERY_TAX_DISTRICTS.key,
        unit: {
          state: 'TX',
          name: districtName,
          kind: 'special_district',
          county: 'Montgomery County',
        },
        officeTitle: 'Board of Directors',
        bodyName: `${districtName} Board of Directors`,
        holder,
        sourceUrl: opts.sourceUrl,
        quote: words(`${quotePrefix} | ${fieldName} | ${holder.full}`),
        readOn: opts.readOn,
        asOf: effectiveAsOf,
      }),
    );
  }

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    unread: withoutContact(unread),
    emptyForm: false,
    heldInactive: false,
  };
}

/** Extracts non-empty AcroForm field values from a PDF buffer using `unpdf` annotations. */
export async function extractPdfAcroFormFields(bytes: Uint8Array): Promise<Record<string, string>> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const fields: Record<string, string> = {};
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const annotations = (await page.getAnnotations()) as readonly {
      readonly fieldName?: unknown;
      readonly fieldValue?: unknown;
    }[];
    for (const ann of annotations) {
      if (
        typeof ann.fieldName === 'string' &&
        ann.fieldName.trim() !== '' &&
        typeof ann.fieldValue === 'string' &&
        ann.fieldValue.trim() !== ''
      ) {
        fields[ann.fieldName] = ann.fieldValue.trim();
      }
    }
  }
  return fields;
}

export async function readTxMontgomeryTaxDistricts(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  targets?: readonly MontgomeryOpenDistrictFile[],
  opts?: {
    readonly inactiveDistricts?: ReadonlySet<string>;
    readonly extractFields?: (bytes: Uint8Array) => Promise<Record<string, string>>;
  },
): Promise<DirectoryRead> {
  const directory = TX_MONTGOMERY_TAX_DISTRICTS.key;
  const inactiveDistricts = opts?.inactiveDistricts ?? TX_MONTGOMERY_INACTIVE_DISTRICTS;
  const extractFields = opts?.extractFields ?? extractPdfAcroFormFields;

  let resolvedTargets: readonly MontgomeryOpenDistrictFile[];
  if (targets !== undefined) {
    resolvedTargets = targets;
  } else {
    const indexRes = await streamBytes(ctx, TX_MONTGOMERY_TAX_INDEX_URL);
    if (indexRes.kind !== 'ok') {
      return { ...indexRes.read, directory };
    }
    const discovered = discoverTxMontgomeryFormLinks(Buffer.from(indexRes.bytes).toString('utf8'), {
      baseUrl: indexRes.finalUrl,
      inactiveDistricts,
    });
    if (discovered.active.length === 0) {
      return { kind: 'format', directory, url: indexRes.finalUrl };
    }
    resolvedTargets = discovered.active.map((form) => ({
      name: form.name,
      url: form.url,
      asOf: form.asOf,
    }));
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const target of resolvedTargets) {
    if (inactiveDistricts.has(normalizeTxMontgomeryDistrictKey(target.name))) {
      continue;
    }
    const pdfRes = await streamBytes(ctx, target.url);
    if (pdfRes.kind !== 'ok') {
      if (pdfRes.read.kind === 'refused') refused.push(pdfRes.read.url);
      else failed.push(target.url);
      continue;
    }
    try {
      const fields = await extractFields(pdfRes.bytes);
      documents += 1;
      const parsed = parseTxMontgomeryPdfFormFields(fields, {
        districtName: target.name,
        tceqDistrictNumber: target.tceqDistrictNumber ?? null,
        sourceUrl: pdfRes.finalUrl,
        readOn: ctx.today,
        asOf: target.asOf ?? parseMontgomeryTimestamp(pdfRes.finalUrl).asOf,
        inactiveDistricts,
      });
      allRows.push(...parsed.rows);
      droppedContact += parsed.droppedContact;
      unreadLines.push(...parsed.unread);
    } catch {
      failed.push(pdfRes.finalUrl);
    }
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? TX_MONTGOMERY_TAX_INDEX_URL,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? TX_MONTGOMERY_TAX_INDEX_URL };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      droppedContact + clean.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}

// ---------------------------------------------------------------------------------------------
// 4. Verified Texas Census-Address Own District Sites (`tx-census-district-sites`)

export type TxCensusDistrictSiteTarget = {
  readonly unitName: string;
  readonly unitKey: string;
  readonly county: string;
  readonly seats: number;
  readonly url: string;
  readonly officeTitle: string;
};

/**
 * Verified open Texas district sites discovered from Census unit web addresses.
 * Explicitly EXCLUDES Woodside MUD 1 (`census:253252`, `woodlandswater.org/mud-1/`, which belongs
 * to The Woodlands MUD 1 in Montgomery County — Woodside MUD 1 is read from the Williamson County
 * Tax Office list instead), plus all HOLD / DO NOT USE pages (Orange County WCID 1, East Texas
 * MUD, Angelina-Nacogdoches WCID 1, Medina FWSD 5, Tom Green WCID 1, Nueces WCID 4).
 */
export const EXCLUDED_TX_CENSUS_DISTRICT_SITES: ReadonlySet<string> = new Set([
  'census:253252', // Woodside MUD 1: URL belongs to The Woodlands MUD 1 in Montgomery County
  'census:158189', // Orange County WCID 1: page carries injected spam
  'census:135707', // East Texas MUD of Smith County: undated
  'census:113749', // Angelina-Nacogdoches WCID 1: undated
  'census:253193', // Medina County FWSD 5: URL belongs to a water supply corporation
  'census:158311', // Tom Green County WCID 1: page from 2013
  'census:135677', // Nueces County WCID 4: expired 2022/2024 terms
  'census:158004', // Fort Clark MUD: fortclark.com is a private owners' association, not the MUD
  'census:157201', // Mackenzie Municipal Water Authority: board selection method unproven
]);

export const TX_CENSUS_OPEN_DISTRICT_SITES: readonly TxCensusDistrictSiteTarget[] = Object.freeze([
  {
    unitName: 'Lake Placid Wcid 1',
    unitKey: 'census:250891',
    county: 'Guadalupe County',
    seats: 5,
    url: 'https://lakeplacidwcid1.com/board-of-directors',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Bridgestone Mud',
    unitKey: 'census:157772',
    county: 'Harris County',
    seats: 5,
    url: 'https://bridgestonemud.com/board-and-consultants/',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Brazoria County Mud 43',
    unitKey: 'census:237189',
    county: 'Brazoria County',
    seats: 5,
    url: 'https://www.bcmud43.org/transparency/',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Dallas County Park Cities Municipal Utility District',
    unitKey: 'census:113810',
    county: 'Dallas County',
    seats: 5,
    url: 'https://parkcitieswater.com/board-staff/',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Brazoria County Drainage District 5',
    unitKey: 'census:157176',
    county: 'Brazoria County',
    seats: 3,
    url: 'https://bcdd5.com/board-members/',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Wimberley Village Library District',
    unitKey: 'census:216715',
    county: 'Hays County',
    seats: 5,
    url: 'https://wimberleylibrary.org/district/',
    officeTitle: 'Board of Trustees',
  },
  {
    unitName: 'Forest Hill Library District',
    unitKey: 'census:216703',
    county: 'Tarrant County',
    seats: 5,
    url: 'https://www.foresthilllibrary.org/board-of-trustees',
    officeTitle: 'Board of Trustees',
  },
  {
    unitName: 'Orange County Emergency Services District 3',
    unitKey: 'census:158195',
    county: 'Orange County',
    seats: 5,
    url: 'https://ocesd3.net/meet-our-team/',
    officeTitle: 'Board of Commissioners',
  },
  {
    unitName: 'Gainesville Hospital District',
    unitKey: 'census:157300',
    county: 'Cooke County',
    seats: 9,
    url: 'https://sites.google.com/ghdtx.com/home/board-members',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Laguna Madre Water District',
    unitKey: 'census:135347',
    county: 'Cameron County',
    seats: 5,
    url: 'https://www.lmwd.org/board-of-directors',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Athens Municipal Water Authority',
    unitKey: 'census:157888',
    county: 'Henderson County',
    seats: 5,
    url: 'https://www.athenstxwater.org/who-we-are',
    officeTitle: 'Board of Directors',
  },
  {
    unitName: 'Willacy County Navigation District',
    unitKey: 'census:135759',
    county: 'Willacy County',
    seats: 5,
    url: 'https://www.willacynavigation.gov/about-the-port/board-directory',
    officeTitle: 'Board of Commissioners',
  },
  {
    unitName: 'El Paso County Water Improvement District 1',
    unitKey: 'census:113831',
    county: 'El Paso County',
    seats: 5,
    url: 'https://www.epcwid1.org/organization/board-of-directors',
    officeTitle: 'Board of Directors',
  },
]);

export const TX_CENSUS_DISTRICT_SITES: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'TX',
  name: 'Texas Open Special Districts — Verified Own Board Pages',
  publisher: 'Texas Special-Purpose Districts',
  url: 'https://bridgestonemud.com/board-and-consultants/',
  hosts: [
    'lakeplacidwcid1.com',
    'bridgestonemud.com',
    'www.bcmud43.org',
    'parkcitieswater.com',
    'bcdd5.com',
    'wimberleylibrary.org',
    'www.foresthilllibrary.org',
    'ocesd3.net',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://bridgestonemud.com/board-and-consultants/',
    sentence:
      'Public Texas special-district official board pages naming current elected directors and trustees.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd'],
  notes:
    'Reads verified open Texas special-district board pages discovered from Census unit web addresses, explicitly excluding Woodside MUD 1 and all held/stale/mismatched sites.',
};

/**
 * Fallback parser for board pages structured as a `Board of Commissioners` / `Board of Directors`
 * heading followed by repeating `<h4>Name</h4>` and `<h6>Role</h6>` cards (such as `ocesd3.net`),
 * stopping immediately at the next major section heading (`Command Staff`, etc.).
 */
function parseHeadingCardBoardHtml(html: string): readonly {
  readonly name: string;
  readonly role: string | null;
  readonly term: string | null;
}[] {
  const $ = load(html);
  const headings = $('h1, h2, h3, h4, h5, h6').toArray();
  const members: {
    readonly name: string;
    readonly role: string | null;
    readonly term: string | null;
  }[] = [];
  let inBoardSection = false;
  let pendingName: string | null = null;

  const BOARD_SECTION_RE = /\bboard\s+of\s+(?:commissioners|directors|trustees)\b/iu;
  const STOP_SECTION_RE = /\b(?:command\s+staff|staff|chief|captains?|contact|copyright|links)\b/iu;
  const COMMISSIONER_ROLE_RE =
    /^(?:(?:board\s+)?(?:president|vice[\s-]+president|secretary|treasurer|assistant\s+secretary|assistant\s+treasurer|secretary\s*\/\s*treasurer|chair(?:man|woman|person)?|vice[\s-]+chair(?:man|woman|person)?|member|commissioner|director|trustee))$/iu;

  for (const el of headings) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      if (BOARD_SECTION_RE.test(text)) {
        inBoardSection = true;
        pendingName = null;
        continue;
      }
      if (inBoardSection && STOP_SECTION_RE.test(text)) {
        break;
      }
      if (inBoardSection) {
        break;
      }
      continue;
    }

    if (!inBoardSection) continue;

    if (tag === 'h4') {
      if (pendingName !== null) {
        members.push({ name: pendingName, role: null, term: null });
      }
      pendingName = text;
    } else if ((tag === 'h5' || tag === 'h6') && pendingName !== null) {
      const role = COMMISSIONER_ROLE_RE.test(text) ? text : null;
      if (role !== null) {
        members.push({ name: pendingName, role, term: null });
      }
      pendingName = null;
    }
  }
  if (inBoardSection && pendingName !== null) {
    members.push({ name: pendingName, role: null, term: null });
  }
  return members;
}

/** Parses one verified Texas special-district own board page into PII-free `DirectoryRow` records. */
export function parseTxDistrictBoardPageHtml(
  html: string,
  target: TxCensusDistrictSiteTarget,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} {
  if (
    !IsoDateSchema.safeParse(opts.readOn).success ||
    EXCLUDED_TX_CENSUS_DISTRICT_SITES.has(target.unitKey)
  ) {
    return { rows: [], droppedContact: 0, unread: [] };
  }
  const parsed = parseTxDirectoryBoardHtml(html);
  const boardMembers =
    parsed !== null && !parsed.temporary
      ? parsed.board
      : parsed?.temporary === true
        ? []
        : parseHeadingCardBoardHtml(html);
  if (boardMembers.length === 0) {
    return { rows: [], droppedContact: 0, unread: [] };
  }
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const member of boardMembers) {
    if (member.name === 'VACANT') continue;
    // Drop ended terms (whole day, month, or year).
    if (member.term !== null) {
      if (/^\d{4}-\d{2}-\d{2}$/u.test(member.term) && member.term <= opts.readOn) continue;
      if (/^\d{4}-\d{2}$/u.test(member.term)) {
        const resolved = resolveTxDistrictTermEnd(member.term);
        if (resolved !== null ? resolved <= opts.readOn : member.term < opts.readOn.slice(0, 7)) {
          continue;
        }
      }
      if (/^\d{4}$/u.test(member.term) && member.term <= opts.readOn.slice(0, 4)) continue;
    }
    if (looksPersonal(member.name)) continue;
    const holder = holderName(member.name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(member.name, holder)
    ) {
      unread.push(`${target.unitName} | ${member.name}`);
      continue;
    }
    const dedup = holder.full.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const resolvedTerm =
      member.term === null
        ? null
        : /^\d{4}-\d{2}-\d{2}$/u.test(member.term)
          ? member.term
          : /^\d{4}-\d{2}$/u.test(member.term)
            ? (resolveTxDistrictTermEnd(member.term) ?? member.term)
            : null;

    rawRows.push(
      directoryRow({
        directory: TX_CENSUS_DISTRICT_SITES.key,
        unit: {
          state: 'TX',
          name: target.unitName,
          kind: 'special_district',
          county: target.county,
        },
        officeTitle: target.officeTitle,
        bodyName: `${target.unitName} ${target.officeTitle}`,
        holder,
        role: member.role,
        termEnd: resolvedTerm,
        bodySize: target.seats,
        bodyPage: opts.sourceUrl,
        sourceUrl: opts.sourceUrl,
        quote: words(
          [
            target.unitName,
            holder.full,
            ...(member.role ? [member.role] : []),
            ...(member.term ? [`Term: ${member.term}`] : []),
          ].join(' | '),
        ),
        readOn: opts.readOn,
        asOf: opts.readOn,
      }),
    );
  }

  rawRows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  const clean = cleanRows(rawRows);
  return { rows: clean.rows, droppedContact: clean.droppedContact, unread: withoutContact(unread) };
}

export async function readTxCensusDistrictSites(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  targets: readonly TxCensusDistrictSiteTarget[] = TX_CENSUS_OPEN_DISTRICT_SITES,
): Promise<DirectoryRead> {
  const directory = TX_CENSUS_DISTRICT_SITES.key;
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const target of targets) {
    if (EXCLUDED_TX_CENSUS_DISTRICT_SITES.has(target.unitKey)) continue;
    const res = await streamBytes(ctx, target.url);
    if (res.kind !== 'ok') {
      if (res.read.kind === 'refused') refused.push(res.read.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const parsed = parseTxDistrictBoardPageHtml(Buffer.from(res.bytes).toString('utf8'), target, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unreadLines.push(...parsed.unread);
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? TX_CENSUS_DISTRICT_SITES.url,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? TX_CENSUS_DISTRICT_SITES.url };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      droppedContact + clean.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
