// Missouri Regional Planning Commission (RPC) municipal elected-officials directory readers
// covering 18 additional Missouri counties across three open public regional directories:
//
// 1. Northwest Missouri Regional Council of Governments (NWMORCOG — Atchison, Gentry, Holt,
//    Nodaway, and Worth counties): Public Officials Directory PDF listing Mayors, City Council
//    Members, Boards of Aldermen, Boards of Trustees, and official municipal websites.
// 2. Mark Twain Regional Council of Governments (MTRCOG — Audrain, Macon, Marion, Monroe, Pike,
//    Ralls, Randolph, and Shelby counties): per-county Local Government Officials HTML pages
//    listing municipal Mayors, Village Chairmen, and official municipal websites.
// 3. Ozark Foothills Regional Planning Commission (OFRPC — Butler, Carter, Reynolds, Ripley, and
//    Wayne counties): Cities in the Region HTML index and `/citiesDetail.php` city pages listing
//    sitting Mayors and counties.
//
// Emits ONLY printed elected municipal offices (Mayor, Chairman, Council Member, Alderperson,
// Trustee), strictly discards appointed staff (Clerks, City Administrators, Treasurers, Chiefs),
// strips all street addresses, phone numbers, and emails in memory, and enforces the Missouri
// April 6, 2027 municipal election turnover hold.
import { load } from 'cheerio';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import { finalizeMoRows, MO_APRIL_2027_ELECTION } from './mo-local-directories.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = [
  'mo-nwmorcog-municipal-directory',
  'mo-marktwaincog-municipal-directory',
  'mo-ofrpc-municipal-directory',
] as const;

export const MO_NWMORCOG_KEY = SOURCE_IDS[0];
export const MO_MARKTWAINCOG_KEY = SOURCE_IDS[1];
export const MO_OFRPC_KEY = SOURCE_IDS[2];

export const MO_NWMORCOG_LANDING_URL = 'https://www.nwmorcog.org/resources';
export const MO_MARKTWAINCOG_LANDING_URL = 'https://www.marktwaincog.com/member-counties';
export const MO_OFRPC_LANDING_URL = 'https://www.ofrpc.org/cities.php';

const NWMORCOG_HOSTS: ReadonlySet<string> = new Set(['www.nwmorcog.org', 'nwmorcog.org']);
const MARKTWAINCOG_HOSTS: ReadonlySet<string> = new Set([
  'www.marktwaincog.com',
  'marktwaincog.com',
]);
const OFRPC_HOSTS: ReadonlySet<string> = new Set(['www.ofrpc.org', 'ofrpc.org']);

export const MO_NWMORCOG_DIRECTORY: DirectorySource = {
  key: MO_NWMORCOG_KEY,
  state: 'MO',
  name: 'Northwest Missouri Regional Council of Governments Public Officials Directory',
  publisher: 'Northwest Missouri Regional Council of Governments',
  url: MO_NWMORCOG_LANDING_URL,
  hosts: [...NWMORCOG_HOSTS],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: MO_NWMORCOG_LANDING_URL,
    sentence:
      'Public regional directory of municipal Mayors, Council Members, Aldermen, and Trustees across Atchison, Gentry, Holt, Nodaway, and Worth counties; strips all staff and contact PII in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'unitSite', 'asOf'],
  notes:
    'Streams the NWMORCOG Public Officials Directory PDF in memory, skips federal/state/county pages, emits municipal elected officials across 5 NW Missouri counties, and holds on 2027-04-06.',
};

export const MO_MARKTWAINCOG_DIRECTORY: DirectorySource = {
  key: MO_MARKTWAINCOG_KEY,
  state: 'MO',
  name: 'Mark Twain Regional Council of Governments Municipal Officials Directory',
  publisher: 'Mark Twain Regional Council of Governments',
  url: MO_MARKTWAINCOG_LANDING_URL,
  hosts: [...MARKTWAINCOG_HOSTS],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: MO_MARKTWAINCOG_LANDING_URL,
    sentence:
      'Public regional directory of local government officials across Audrain, Macon, Marion, Monroe, Pike, Ralls, Randolph, and Shelby counties; emits printed municipal Mayors and village Chairmen and strips staff and contact details.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'unitSite', 'asOf'],
  notes:
    'Reads all 8 Mark Twain COG county local-officials pages, emits printed municipal Mayors and village Chairmen, excludes county officers and municipal clerks, and holds on 2027-04-06.',
};

export const MO_OFRPC_DIRECTORY: DirectorySource = {
  key: MO_OFRPC_KEY,
  state: 'MO',
  name: 'Ozark Foothills Regional Planning Commission Municipal Directory',
  publisher: 'Ozark Foothills Regional Planning Commission',
  url: MO_OFRPC_LANDING_URL,
  hosts: [...OFRPC_HOSTS],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: MO_OFRPC_LANDING_URL,
    sentence:
      'Public regional municipal directory covering Butler, Carter, Reynolds, Ripley, and Wayne counties; emits printed city Mayors and excludes City Clerks, Treasurers, and contact information.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'asOf'],
  notes:
    'Walks the OFRPC cities.php index and /citiesDetail.php city pages, emitting printed city Mayors while stripping clerks, treasurers, and contact PII; held on 2027-04-06.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 15_000_000;

const MO_VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+position.*)?|none|n\/a|tbd|unfilled|pending|\?+|no\s+one|unknown)$/iu;

const MO_STAFF_EXCLUDE_RE =
  /\b(?:clerk|administrator|city\s+manager|manager|attorney|treasurer|collector|finance|police\s+chief|fire\s+chief|marshal|superintendent|public\s+works|engineer|secretary|staff|deputy)\b/iu;

const NWMORCOG_COUNTIES: ReadonlySet<string> = new Set([
  'Atchison',
  'Gentry',
  'Holt',
  'Nodaway',
  'Worth',
]);

const MARKTWAIN_COUNTY_SLUGS: readonly { readonly slug: string; readonly county: string }[] = [
  { slug: 'audrain', county: 'Audrain' },
  { slug: 'macon', county: 'Macon' },
  { slug: 'marion', county: 'Marion' },
  { slug: 'monroe', county: 'Monroe' },
  { slug: 'pike', county: 'Pike' },
  { slug: 'ralls', county: 'Ralls' },
  { slug: 'randolph', county: 'Randolph' },
  { slug: 'shelby', county: 'Shelby' },
];

const OFRPC_COUNTIES_RE = /\b(Butler|Carter|Reynolds|Ripley|Wayne)\s+County\b/iu;

function isHeldByMoTurnover(readOn: string, editionDate: string | null): boolean {
  return (
    readOn >= MO_APRIL_2027_ELECTION &&
    (editionDate === null || editionDate < MO_APRIL_2027_ELECTION)
  );
}

function cleanRpcPerson(raw: string): HolderName | null {
  let text = words(
    raw
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/\S+@\S+/gu, ' ')
      .replace(/\(?\d{3}\)?[-.\s]+\d{3}[-.\s]+\d{4}.*$/u, ' ')
      .replace(
        /\s+-\s*(?:city\s+hall|village\s+hall|town\s+hall|mayor|president|treasurer|secretary|pro[- ]?tem|chair(?:man|person)?).*$/iu,
        '',
      )
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.|Honorable)\s+/iu, '')
      .replace(
        /,\s*(?:Mayor(?:\s+Pro\s*Tem)?|Chair(?:man|woman|person)?|President|Vice\s*President|Treasurer|Secretary|Pro[- ]?Tem)\s*$/iu,
        '',
      )
      .replace(/[,:;.*]+$/u, ''),
  );
  if (text === '' || MO_VACANT_RE.test(text)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(text)) return null;
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (MO_VACANT_RE.test(holder.full)) return null;
  return holder;
}

function makeRpcRow(opts: {
  readonly directory: string;
  readonly county: string | null;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly holder: HolderName;
  readonly unitSite?: string | null;
  readonly asOf: string | null;
  readonly readOn: string;
  readonly sourceUrl: string;
}): DirectoryRow | null {
  const quoteParts = [opts.unitName, opts.officeTitle, opts.holder.full];
  if (opts.county) quoteParts.push(`${opts.county} County`);
  const row = directoryRow({
    directory: opts.directory,
    unit: {
      state: 'MO',
      kind: opts.unitKind,
      county: opts.county,
      name: opts.unitName,
    },
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName,
    seat: null,
    role: opts.role,
    holder: opts.holder,
    selection: 'elected',
    unitSite: opts.unitSite ?? null,
    asOf: opts.asOf,
    readOn: opts.readOn,
    sourceUrl: opts.sourceUrl,
    quote: words(quoteParts.join(' | ')),
  });
  if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return null;
  return row;
}

function safeSameHostUrl(
  href: string,
  baseUrl: string,
  allowedHosts: ReadonlySet<string>,
): string | null {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#') || /^(?:mailto|tel|javascript):/iu.test(trimmed)) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') return null;
    if (!allowedHosts.has(resolved.hostname.toLowerCase())) return null;
    resolved.hash = '';
    return resolved.href;
  } catch {
    return null;
  }
}

function sanitizeOfficialSite(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = words(raw)
    .replace(/^website\s*:\s*/iu, '')
    .trim();
  if (trimmed === '' || /\s/u.test(trimmed)) return null;
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const cleaned = officialUrl(candidate);
  if (cleaned === null) return null;
  try {
    const host = new URL(cleaned).hostname.toLowerCase();
    if (
      host.includes('facebook.com') ||
      host.includes('twitter.com') ||
      host.includes('instagram.com') ||
      host.includes('linkedin.com') ||
      host.includes('google.com') ||
      host.includes('nwmorcog.org') ||
      host.includes('marktwaincog.com') ||
      host.includes('ofrpc.org')
    ) {
      return null;
    }
    return cleaned;
  } catch {
    return null;
  }
}

// ============================================================================
// 1. Northwest Missouri RCOG (NWMORCOG) Public Officials Directory PDF
// ============================================================================

/** Discovers the Public Officials Directory PDF link from `https://www.nwmorcog.org/resources`. */
export function discoverNwmorcogPdfUrl(
  html: string,
  baseUrl = MO_NWMORCOG_LANDING_URL,
): string | null {
  const $ = load(html);
  let fallbackPdf: string | null = null;
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    const resolved = safeSameHostUrl(href, baseUrl, NWMORCOG_HOSTS);
    if (resolved === null || !/\.pdf(?:[?#]|$)/iu.test(resolved)) continue;
    const text = words($(el).text()).toLowerCase();
    if (/public\s+officials|directory/u.test(text)) return resolved;
    fallbackPdf ??= resolved;
  }
  return fallbackPdf;
}

function normalizeMoCityTitle(raw: string): string {
  const cleaned = words(raw)
    .replace(/,\s*(?:mo|missouri)\b.*$/iu, '')
    .replace(/,\s*population\b.*$/iu, '')
    .replace(/\bcity\s+of\s+/iu, '')
    .replace(/\bvillage\s+of\s+/iu, '')
    .replace(/\btown\s+of\s+/iu, '')
    .trim();
  if (cleaned === '') return '';
  if (cleaned === cleaned.toUpperCase()) return normalizeCase(cleaned);
  return cleaned;
}

/**
 * Parses extracted pages of the Northwest Missouri RCOG Public Officials Directory PDF.
 * Emits municipal Mayors, Council Members, Boards of Aldermen, and Boards of Trustees across
 * Atchison, Gentry, Holt, Nodaway, and Worth counties; skips federal/state/county commission pages
 * and strictly discards municipal Clerks, City Administrators, and contact PII.
 */
export function parseNwmorcogDirectoryPages(
  pages: readonly string[],
  options: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly editionYear: string | null } {
  const fullHead = pages.slice(0, 2).join('\n');
  const yearMatch = /\b(202[4-9]|203\d)\b/u.exec(fullHead);
  const editionYear = yearMatch?.[1] ?? null;
  const asOf = editionYear !== null ? `${editionYear}-04` : null;

  if (isHeldByMoTurnover(options.readOn, asOf)) {
    return { rows: [], editionYear };
  }

  const rows: DirectoryRow[] = [];
  let activeCounty: string | null = null;

  for (const page of pages) {
    const lines = page
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter(Boolean);
    if (lines.length === 0) continue;

    // Skip federal, state, and county-commission overview pages ("ATCHISON COUNTY, POPULATION 5,305").
    const pageJoined = lines.join('\n');
    if (
      /\b(?:FEDERAL\s+OFFICIALS|STATE\s+OFFICIALS|MISSOURI\s+STATE\s+LEGISLATORS)\b/iu.test(
        pageJoined,
      )
    ) {
      continue;
    }
    if (/^[A-Z]+\s+COUNTY,\s*POPULATION\b/im.test(pageJoined)) {
      const ctyMatch = /^([A-Z]+)\s+COUNTY\b/im.exec(pageJoined);
      if (ctyMatch?.[1] !== undefined) {
        const candidate = normalizeCase(ctyMatch[1]);
        if (NWMORCOG_COUNTIES.has(candidate)) activeCounty = candidate;
      }
      continue;
    }

    // Track current county banner at top of municipal pages (e.g. "ATCHISON COUNTY").
    for (const topLine of lines.slice(0, 4)) {
      const countyBanner = /^([A-Za-z]+)\s+COUNTY$/iu.exec(topLine);
      if (countyBanner?.[1] !== undefined) {
        const candidate = normalizeCase(countyBanner[1]);
        if (NWMORCOG_COUNTIES.has(candidate)) activeCounty = candidate;
      }
    }

    // Segment lines into per-municipality blocks headed by "<CITY>, population <N>".
    type MuniBlock = {
      readonly unitName: string;
      readonly county: string | null;
      readonly lines: string[];
    };
    const blocks: MuniBlock[] = [];
    let current: MuniBlock | null = null;

    for (const line of lines) {
      if (/^PUBLIC\s+OFFICIALS\s+DIRECTORY$/iu.test(line) || /^\d{1,3}$/u.test(line)) continue;
      const countyBanner = /^([A-Za-z]+)\s+COUNTY$/iu.exec(line);
      if (countyBanner?.[1] !== undefined) {
        const candidate = normalizeCase(countyBanner[1]);
        if (NWMORCOG_COUNTIES.has(candidate)) {
          activeCounty = candidate;
          continue;
        }
      }
      const muniHeader = /^([A-Za-z][A-Za-z .'-]{1,40}),\s*population\s+[\d,]+$/iu.exec(line);
      if (muniHeader?.[1] !== undefined) {
        const unitName = normalizeMoCityTitle(muniHeader[1]);
        if (unitName !== '') {
          current = { unitName, county: activeCounty, lines: [] };
          blocks.push(current);
          continue;
        }
      }
      if (current !== null) {
        current.lines.push(line);
      }
    }

    for (const block of blocks) {
      let unitSite: string | null = null;
      for (const l of block.lines) {
        if (/^website\s*:/iu.test(l)) {
          unitSite = sanitizeOfficialSite(l);
          break;
        }
      }

      const blockRows: DirectoryRow[] = [];
      let isVillage = false;

      for (let i = 0; i < block.lines.length; i += 1) {
        const line = block.lines[i] ?? '';

        // Skip contact/address/meeting metadata lines immediately.
        if (
          /^(?:phone|email|fax|address|website|office\s+hours|council\s+meetings?|city\s+council\s+meetings?|board\s+of\s+(?:aldermen|trustees)\s+meetings?)\s*:/iu.test(
            line,
          )
        ) {
          continue;
        }

        // "<Name>, Mayor" or "<Name>, Mayor and City Administrator" or "<Name>, Chairman"
        const execMatch =
          /^([^,]{3,60}),\s*(Mayor(?:\s+and\s+City\s+Administrator)?|Chairman|Board\s+Chairman|Village\s+Chairman)$/iu.exec(
            line,
          );
        if (execMatch?.[1] !== undefined && execMatch[2] !== undefined) {
          const holder = cleanRpcPerson(execMatch[1]);
          if (holder !== null) {
            const isChair = /chair/iu.test(execMatch[2]);
            if (isChair) isVillage = true;
            const row = makeRpcRow({
              directory: MO_NWMORCOG_KEY,
              county: block.county,
              unitName: block.unitName,
              unitKind: isChair ? 'village' : 'municipality',
              officeTitle: isChair ? 'Chairman' : 'Mayor',
              bodyName: isChair ? 'Board of Trustees' : 'City Council',
              role: isChair ? 'Chairman' : 'Mayor',
              holder,
              unitSite,
              asOf,
              readOn: options.readOn,
              sourceUrl: options.sourceUrl,
            });
            if (row !== null) blockRows.push(row);
          }
          continue;
        }

        // Strictly skip appointed Clerk / City Administrator / Treasurer lines.
        if (
          /^[^,]+,\s*(?:City\s+|Village\s+)?(?:Clerk|Administrator|Manager|Treasurer|Attorney)/iu.test(
            line,
          )
        ) {
          continue;
        }

        // Multi-member governing-body roster line (may wrap onto subsequent lines until next labeled line).
        const bodyMatch =
          /^(Council\s+Members|City\s+Council|Board\s+of\s+Aldermen|Aldermen|Board\s+of\s+Trustees|Trustees)\s*:\s*(.*)$/iu.exec(
            line,
          );
        if (bodyMatch?.[1] !== undefined) {
          const label = bodyMatch[1];
          const isBoardTrustees = /trustee/iu.test(label);
          const isAldermen = /alder/iu.test(label);
          if (isBoardTrustees) isVillage = true;
          const officeTitle = isBoardTrustees
            ? 'Trustee'
            : isAldermen
              ? 'Alderperson'
              : 'Council Member';
          const bodyName = isBoardTrustees
            ? 'Board of Trustees'
            : isAldermen
              ? 'Board of Aldermen'
              : 'City Council';

          const collected: string[] = [bodyMatch[2] ?? ''];
          while (i + 1 < block.lines.length) {
            const next = block.lines[i + 1] ?? '';
            if (
              /^(?:phone|email|fax|address|website|council\s+meetings?|city\s+council\s+meetings?|board\s+of\s+(?:aldermen|trustees)\s+meetings?|office\s+hours)\s*:/iu.test(
                next,
              ) ||
              /^[^,]+,\s*(?:Mayor|Clerk|Chairman|Administrator|Manager|Treasurer)/iu.test(next)
            ) {
              break;
            }
            collected.push(next);
            i += 1;
          }

          const rawNames = collected
            .join(' ')
            .replace(/\band\b/giu, ',')
            .split(/[,;]/u)
            .map((part) => words(part))
            .filter(Boolean);

          for (const rawName of rawNames) {
            if (
              MO_STAFF_EXCLUDE_RE.test(rawName) &&
              !/-\s*(?:treasurer|secretary|president|chair)/iu.test(rawName)
            ) {
              continue;
            }
            const holder = cleanRpcPerson(rawName);
            if (holder === null) continue;
            const row = makeRpcRow({
              directory: MO_NWMORCOG_KEY,
              county: block.county,
              unitName: block.unitName,
              unitKind: isVillage ? 'village' : 'municipality',
              officeTitle,
              bodyName,
              role: null,
              holder,
              unitSite,
              asOf,
              readOn: options.readOn,
              sourceUrl: options.sourceUrl,
            });
            if (row !== null) blockRows.push(row);
          }
        }
      }

      rows.push(...blockRows);
    }
  }

  return { rows: finalizeMoRows(rows), editionYear };
}

async function streamAllowedRpcUrl(
  ctx: RunContext,
  url: string,
  allowedHosts: ReadonlySet<string>,
  maxBytes: number,
): Promise<Awaited<ReturnType<typeof streamTransient>>> {
  const safe = safeSameHostUrl(url, url, allowedHosts);
  if (safe === null) {
    return { kind: 'fetch_error', url };
  }
  const res = await streamTransient(ctx, safe, 'MO', maxBytes);
  if (res.kind === 'ok' && safeSameHostUrl(res.finalUrl, res.finalUrl, allowedHosts) === null) {
    return { kind: 'fetch_error', url: res.finalUrl };
  }
  return res;
}

/** Networked reader for the Northwest Missouri RCOG Public Officials Directory PDF. */
export async function readMoNwmorcogDirectory(
  ctx: RunContext,
  options: { readonly landingUrl?: string; readonly pdfUrl?: string } = {},
): Promise<DirectoryRead> {
  const landingUrl = options.landingUrl ?? MO_NWMORCOG_LANDING_URL;
  let pdfUrl = options.pdfUrl ?? null;

  if (pdfUrl === null) {
    const landing = await streamAllowedRpcUrl(ctx, landingUrl, NWMORCOG_HOSTS, MAX_HTML_BYTES);
    if (landing.kind !== 'ok') return readFailure(MO_NWMORCOG_KEY, landing);
    pdfUrl = discoverNwmorcogPdfUrl(landing.bytes.toString('utf8'), landing.finalUrl);
    if (pdfUrl === null) {
      return { kind: 'format', directory: MO_NWMORCOG_KEY, url: landing.finalUrl };
    }
  }

  const pdfRes = await streamAllowedRpcUrl(ctx, pdfUrl, NWMORCOG_HOSTS, MAX_PDF_BYTES);
  if (pdfRes.kind !== 'ok') return readFailure(MO_NWMORCOG_KEY, pdfRes);
  if (!isPdfBytes(pdfRes.bytes)) {
    return { kind: 'format', directory: MO_NWMORCOG_KEY, url: pdfRes.finalUrl };
  }

  const extracted = await extractPdfText(pdfRes.bytes, pdfRes.finalUrl);
  const pages = extracted.text.split('\f');
  const parsed = parseNwmorcogDirectoryPages(pages, {
    sourceUrl: pdfRes.finalUrl,
    readOn: ctx.today,
  });
  return finalizeDirectoryRead(MO_NWMORCOG_KEY, pdfRes.finalUrl, parsed.rows, 1, []);
}

// ============================================================================
// 2. Mark Twain Regional Council of Governments (MTRCOG) — 8 Counties
// ============================================================================

/** Discovers county local-officials page URLs from the Mark Twain COG member-counties page. */
export function discoverMarkTwainCountyUrls(
  html: string,
  baseUrl = MO_MARKTWAINCOG_LANDING_URL,
): readonly { readonly url: string; readonly county: string }[] {
  const $ = load(html);
  const bySlug = new Map<string, { readonly url: string; readonly county: string }>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const safe = safeSameHostUrl(href, baseUrl, MARKTWAINCOG_HOSTS);
    if (safe === null) return;
    const m = /\/([a-z-]+)-county-local-officials\/?$/iu.exec(new URL(safe).pathname);
    if (m?.[1] === undefined) return;
    const slug = m[1].toLowerCase();
    const known = MARKTWAIN_COUNTY_SLUGS.find((c) => c.slug === slug);
    const county = known?.county ?? normalizeCase(slug.replace(/-/gu, ' '));
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { url: safe, county });
    }
  });

  if (bySlug.size === 0) {
    return MARKTWAIN_COUNTY_SLUGS.map(({ slug, county }) => ({
      url: `https://www.marktwaincog.com/${slug}-county-local-officials`,
      county,
    }));
  }

  return [...bySlug.values()].sort((a, b) => a.county.localeCompare(b.county));
}

/**
 * Parses one Mark Twain COG `/{county}-county-local-officials` HTML page.
 * Emits ONLY printed municipal Mayors and village Chairmen (plus official municipal website URLs),
 * skipping the county courthouse section, municipal Clerks, and all street addresses/phones/emails.
 */
export function parseMarkTwainCountyPage(
  html: string,
  county: string,
  options: { readonly sourceUrl: string; readonly readOn: string },
): readonly DirectoryRow[] {
  if (isHeldByMoTurnover(options.readOn, null)) return [];

  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  const rows: DirectoryRow[] = [];

  // Squarespace places each municipality card inside a `.sqs-html-content` block (or generic block fallback).
  const blocks = $('.sqs-html-content');
  const containers = blocks.length > 0 ? blocks.toArray() : $('section, article, div').toArray();

  for (const node of containers) {
    const $block = $(node);
    // Avoid double-processing nested generic containers when falling back outside Squarespace.
    if (blocks.length === 0 && $block.find('h2, h3, h4').length > 1) continue;

    // Extract lines preserving <br> and <p> boundaries.
    const rawHtml = $block.html() ?? '';
    const lineHtml = rawHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|h[1-6]|li)>/giu, '\n');
    const lines = load(lineHtml)
      .text()
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter(Boolean);

    if (lines.length === 0) continue;
    const joined = lines.join('\n');

    // Skip map headers, county courthouse blocks, and non-municipal blocks.
    if (/^Map\s+of\s+/iu.test(lines[0] ?? '')) continue;
    if (
      /\b(?:Presiding\s+Commissioner|Associate\s+Commissioners?|County\s+Courthouse|County\s+Clerk)\b/iu.test(
        joined,
      )
    ) {
      continue;
    }
    if (!/\b(?:Mayor|Chairman)\s*:/iu.test(joined)) continue;

    // First line / heading gives the municipality name (e.g. "Benton City", "Atlanta, Missouri").
    const headingText = words($block.find('h1, h2, h3, h4, strong').first().text());
    const rawTitle =
      headingText !== '' && !/^(?:Mayor|Chairman|Clerk|Population)\b/iu.test(headingText)
        ? headingText
        : (lines[0] ?? '');
    if (/\bCounty\b/iu.test(rawTitle)) continue;

    const unitName = normalizeMoCityTitle(rawTitle);
    if (unitName === '' || unitName.length < 2) continue;

    // Optional official municipal website link inside the block.
    let unitSite: string | null = null;
    for (const a of $block.find('a[href]').toArray()) {
      const href = $(a).attr('href') ?? '';
      const cleaned = sanitizeOfficialSite(href);
      if (cleaned !== null) {
        unitSite = cleaned;
        break;
      }
    }

    for (const line of lines) {
      // Strictly skip municipal Clerk / staff lines.
      if (
        /^(?:City\s+|Village\s+)?(?:Clerk|Administrator|Manager|Treasurer|Attorney|Phone|Fax|Email|Address|P\.?\s*O\.?\s*Box)\s*:/iu.test(
          line,
        )
      ) {
        continue;
      }

      const execMatch = /^(Mayor|Chairman|Board\s+Chairman|Village\s+Chairman)\s*:\s*(.+)$/iu.exec(
        line,
      );
      if (execMatch?.[1] === undefined || execMatch[2] === undefined) continue;

      const holder = cleanRpcPerson(execMatch[2]);
      if (holder === null) continue;

      const isChair = /chair/iu.test(execMatch[1]);
      const row = makeRpcRow({
        directory: MO_MARKTWAINCOG_KEY,
        county,
        unitName,
        unitKind: isChair ? 'village' : 'municipality',
        officeTitle: isChair ? 'Chairman' : 'Mayor',
        bodyName: isChair ? 'Board of Trustees' : 'City Council',
        role: isChair ? 'Chairman' : 'Mayor',
        holder,
        unitSite,
        asOf: null,
        readOn: options.readOn,
        sourceUrl: options.sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

/** Networked reader for all 8 Mark Twain COG county local-officials pages. */
export async function readMoMarkTwainCogDirectory(
  ctx: RunContext,
  options: { readonly landingUrl?: string } = {},
): Promise<DirectoryRead> {
  const landingUrl = options.landingUrl ?? MO_MARKTWAINCOG_LANDING_URL;
  const landing = await streamAllowedRpcUrl(ctx, landingUrl, MARKTWAINCOG_HOSTS, MAX_HTML_BYTES);
  if (landing.kind !== 'ok') return readFailure(MO_MARKTWAINCOG_KEY, landing);

  const countyPages = discoverMarkTwainCountyUrls(landing.bytes.toString('utf8'), landing.finalUrl);
  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const target of countyPages) {
    const page = await streamAllowedRpcUrl(ctx, target.url, MARKTWAINCOG_HOSTS, MAX_HTML_BYTES);
    if (page.kind !== 'ok') {
      failed.push(target.url);
      continue;
    }
    documents += 1;
    allRows.push(
      ...parseMarkTwainCountyPage(page.bytes.toString('utf8'), target.county, {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      }),
    );
  }

  return finalizeDirectoryRead(
    MO_MARKTWAINCOG_KEY,
    landing.finalUrl,
    finalizeMoRows(allRows),
    documents,
    [],
    failed.length > 0 ? { failed } : undefined,
  );
}

// ============================================================================
// 3. Ozark Foothills Regional Planning Commission (OFRPC) — 5 Counties
// ============================================================================

/** Discovers `/citiesDetail.php?...` city links from `https://www.ofrpc.org/cities.php`. */
export function discoverOfrpcCityUrls(
  html: string,
  baseUrl = MO_OFRPC_LANDING_URL,
): readonly string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const urls: string[] = [];

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const safe = safeSameHostUrl(href, baseUrl, OFRPC_HOSTS);
    if (safe === null) return;
    if (!/\/citiesDetail\.php\?/iu.test(safe)) return;
    if (seen.has(safe)) return;
    seen.add(safe);
    urls.push(safe);
  });

  return urls.sort();
}

/**
 * Parses one Ozark Foothills RPC `/citiesDetail.php?...` city page.
 * Emits ONLY the city's printed Mayor (with county extracted from body text), strictly excluding
 * City Clerk, City Treasurer, state legislators, and all phone numbers and street addresses.
 */
export function parseOfrpcCityPage(
  html: string,
  options: { readonly sourceUrl: string; readonly readOn: string },
): readonly DirectoryRow[] {
  if (isHeldByMoTurnover(options.readOn, null)) return [];

  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  // Heading: "City of Bunker", "City of Doniphan", etc.
  let rawHeading = '';
  for (const el of $('h1, h2, h3').toArray()) {
    const text = words($(el).text());
    if (/^(?:City|Village|Town)\s+of\s+/iu.test(text)) {
      rawHeading = text;
      break;
    }
  }
  const unitName = normalizeMoCityTitle(rawHeading);
  if (unitName === '') return [];

  const isVillage = /^Village\s+of\s+/iu.test(rawHeading);
  const bodyText = words($.root().text());
  const countyMatch = OFRPC_COUNTIES_RE.exec(bodyText);
  const county = countyMatch?.[1] !== undefined ? normalizeCase(countyMatch[1]) : null;

  const rows: DirectoryRow[] = [];

  $('ul.archive-list li, li').each((_, el) => {
    const text = words($(el).text());
    if (
      /^(?:City\s+|Village\s+)?(?:Clerk|Treasurer|Administrator|Manager|Attorney)\s*:/iu.test(text)
    ) {
      return;
    }
    const execMatch = /^(Mayor|Chairman|Board\s+Chairman)\s*:\s*(.+)$/iu.exec(text);
    if (execMatch?.[1] === undefined || execMatch[2] === undefined) return;
    const holder = cleanRpcPerson(execMatch[2]);
    if (holder === null) return;

    const isChair = /chair/iu.test(execMatch[1]);
    const row = makeRpcRow({
      directory: MO_OFRPC_KEY,
      county,
      unitName,
      unitKind: isVillage || isChair ? 'village' : 'municipality',
      officeTitle: isChair ? 'Chairman' : 'Mayor',
      bodyName: isVillage || isChair ? 'Board of Trustees' : 'City Council',
      role: isChair ? 'Chairman' : 'Mayor',
      holder,
      asOf: null,
      readOn: options.readOn,
      sourceUrl: options.sourceUrl,
    });
    if (row !== null) rows.push(row);
  });

  return finalizeMoRows(rows);
}

/** Networked reader for the Ozark Foothills RPC municipal directory (`/cities.php` -> `/citiesDetail.php`). */
export async function readMoOfrpcDirectory(
  ctx: RunContext,
  options: { readonly landingUrl?: string } = {},
): Promise<DirectoryRead> {
  const landingUrl = options.landingUrl ?? MO_OFRPC_LANDING_URL;
  const landing = await streamAllowedRpcUrl(ctx, landingUrl, OFRPC_HOSTS, MAX_HTML_BYTES);
  if (landing.kind !== 'ok') return readFailure(MO_OFRPC_KEY, landing);

  const cityUrls = discoverOfrpcCityUrls(landing.bytes.toString('utf8'), landing.finalUrl);
  if (cityUrls.length === 0) {
    return { kind: 'format', directory: MO_OFRPC_KEY, url: landing.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const cityUrl of cityUrls) {
    const page = await streamAllowedRpcUrl(ctx, cityUrl, OFRPC_HOSTS, MAX_HTML_BYTES);
    if (page.kind !== 'ok') {
      failed.push(cityUrl);
      continue;
    }
    documents += 1;
    allRows.push(
      ...parseOfrpcCityPage(page.bytes.toString('utf8'), {
        sourceUrl: page.finalUrl,
        readOn: ctx.today,
      }),
    );
  }

  return finalizeDirectoryRead(
    MO_OFRPC_KEY,
    landing.finalUrl,
    finalizeMoRows(allRows),
    documents,
    [],
    failed.length > 0 ? { failed } : undefined,
  );
}
