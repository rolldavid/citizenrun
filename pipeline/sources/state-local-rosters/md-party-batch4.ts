// Maryland Manual On-Line (Maryland State Archives) local Democratic and Republican
// Central Committee rosters (Md. Code, Election Law §§ 4-202, 4-203) for the 2026-2030
// term. Excludes county-party committees already covered by dedicated county adapters
// and strips all mailing addresses, phone numbers, email addresses, and vacancies.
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
  'md-manual-democratic-central-committees',
  'md-manual-republican-central-committees',
] as const;

const DEM_URL = 'https://msa.maryland.gov/msa/mdmanual/40party/html/deml.html';
const REP_URL = 'https://msa.maryland.gov/msa/mdmanual/40party/html/repl.html';
const HOST = 'msa.maryland.gov';
const MAX_BYTES = 500_000;
const SEP = ' … ';

export const MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES: DirectorySource = {
  key: 'md-manual-democratic-central-committees',
  state: 'MD',
  name: 'Maryland Democratic Party - Local Central Committees (2026-2030)',
  publisher: 'Maryland State Archives',
  url: DEM_URL,
  hosts: [HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'role', 'termEnd', 'termYears'],
  notes:
    'Official Maryland Manual On-Line local Democratic central committee rosters with explicit "Terms expire 2030" confirmation. Excludes Montgomery, Worcester, Frederick, Anne Arundel, and Carroll counties (covered by county adapters); omits addresses, phones, emails, and vacancies.',
};

export const MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES: DirectorySource = {
  key: 'md-manual-republican-central-committees',
  state: 'MD',
  name: 'Maryland Republican Party - Local Central Committees (2026-2030)',
  publisher: 'Maryland State Archives',
  url: REP_URL,
  hosts: [HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'role', 'termEnd', 'termYears'],
  notes:
    'Official Maryland Manual On-Line local Republican central committee rosters with explicit "Terms expire 2030" confirmation. Excludes Baltimore, Calvert, Frederick, Anne Arundel, and Carroll counties (covered by county adapters); omits addresses, phones, emails, and vacancies.',
};

const SKIP_DEM_COUNTIES = new Set([
  'Montgomery County',
  'Worcester County',
  'Frederick County',
  'Anne Arundel County',
  'Carroll County',
]);

const SKIP_REP_COUNTIES = new Set([
  'Baltimore County',
  'Calvert County',
  'Frederick County',
  'Anne Arundel County',
  'Carroll County',
]);

const CANONICAL_JURISDICTIONS: Readonly<Record<string, string>> = {
  'ALLEGANY COUNTY': 'Allegany County',
  'ANNE ARUNDEL COUNTY': 'Anne Arundel County',
  'BALTIMORE CITY': 'Baltimore City',
  'BALTIMORE COUNTY': 'Baltimore County',
  'CALVERT COUNTY': 'Calvert County',
  'CAROLINE COUNTY': 'Caroline County',
  'CARROLL COUNTY': 'Carroll County',
  'CECIL COUNTY': 'Cecil County',
  'CHARLES COUNTY': 'Charles County',
  'DORCHESTER COUNTY': 'Dorchester County',
  'FREDERICK COUNTY': 'Frederick County',
  'GARRETT COUNTY': 'Garrett County',
  'HARFORD COUNTY': 'Harford County',
  'HOWARD COUNTY': 'Howard County',
  'KENT COUNTY': 'Kent County',
  'MONTGOMERY COUNTY': 'Montgomery County',
  "PRINCE GEORGE'S COUNTY": "Prince George's County",
  "QUEEN ANNE'S COUNTY": "Queen Anne's County",
  "ST. MARY'S COUNTY": "St. Mary's County",
  'SOMERSET COUNTY': 'Somerset County',
  'TALBOT COUNTY': 'Talbot County',
  'WASHINGTON COUNTY': 'Washington County',
  'WICOMICO COUNTY': 'Wicomico County',
  'WORCESTER COUNTY': 'Worcester County',
};

const NON_INCUMBENT =
  /\b(?:vacan\w*|unfilled|open|pending|resigned|deceased|removed|ex officio|nonvoting|non-voting|chosen by|effective|chapters?\s+\d|acts of \d{4}|terms? expire|to be appointed|to be filled|none)\b/iu;

const HONORIFIC_PREFIX =
  /^(?:Rev\.|Dr\.|Hon\.|Bishop|Del\.|Sen\.|Pastor|Rabbi|Col\.|Maj\.|Capt\.)\s+/iu;
const CREDENTIAL_SUFFIX =
  /(?:,\s*(?:M\.D\.|Ph\.D\.|Ed\.D\.|J\.D\.|D\.D\.S\.|D\.O\.|Esq\.|CPA|R\.N\.|P\.E\.|MPH|M\.S\.W\.|LCSW-C|M\.B\.A\.|D\.Min\.|M\.Div\.|Ret\.|USN|USAF|USA))+$/iu;

function cleanMdMemberName(raw: string): HolderName | null {
  let s = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'").replace(/\*+/gu, ''));
  s = s.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
  s = s.replace(/[.;:,]+$/u, '').trim();
  if (!s || NON_INCUMBENT.test(s) || /\d|@/u.test(s)) return null;
  s = words(s.replace(HONORIFIC_PREFIX, '').replace(CREDENTIAL_SUFFIX, ''));
  s = s.replace(/^At[- ]Large(?:\s*[,:–—-]\s*|\s+)/iu, '').trim();
  s = s.replace(/,\s*$/u, '').trim();
  if (!s || NON_INCUMBENT.test(s)) return null;
  const holder = holderName(s);
  if (!holder || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(holder.full, holder)) return null;
  return holder;
}

function mdPartyPeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-11-01' && day < '2030-12-01';
}

const CONTACT_PARAGRAPH =
  /^(?:P\.?\s*O\.?\s*Box|\d+\s+[A-Za-z]|e-?mail:|web:|mailing address:|fax:|\(\d{3}\)|\d{3}-\d{3}-\d{4})/iu;

const DISTRICT_PREFIX =
  /^((?:(?:Legislative|Councilmanic|County Council|Commissioner|Delegate|Subdistrict)\s+)?Dist(?:rict)?\.?\s*[0-9A-Za-z&/-]+|At[- ]Large(?:\s*\([^)]*\))?):\s*/iu;

const DISTRICT_SPLIT =
  /(?=(?:(?:(?:Legislative|Councilmanic|County Council|Commissioner|Delegate|Subdistrict)\s+)?Dist(?:rict)?\.?\s*[0-9A-Za-z&/-]+|At[- ]Large(?:\s*\([^)]*\))?):)/iu;

export function parseMdManualCentralCommittees(
  html: string,
  party: 'democratic' | 'republican',
  today: string,
): DirectoryRead {
  const directory =
    party === 'democratic'
      ? MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES.key
      : MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES.key;
  const sourceUrl = party === 'democratic' ? DEM_URL : REP_URL;
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const skipSet = party === 'democratic' ? SKIP_DEM_COUNTIES : SKIP_REP_COUNTIES;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;

  if (!mdPartyPeriod(today)) return invalid;
  const $ = load(html);
  const title = words($('title').text());
  if (
    !title.toLowerCase().includes(`${partyLabel.toLowerCase()} party - local central committees`)
  ) {
    return invalid;
  }

  // Split by <h2 class="smaller-h2"> headings so even a section missing a closing </section> tag (e.g., Worcester Rep) is parsed intact.
  const headings = $('h2.smaller-h2').toArray();
  if (headings.length < 20) return invalid;

  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (const h2 of headings) {
    const headingText = words($(h2).text().replace(/[‘’]/gu, "'")).toUpperCase();
    const suffix = ` ${partyLabel.toUpperCase()} CENTRAL COMMITTEE`;
    if (!headingText.endsWith(suffix)) continue;
    const rawJurisdiction = headingText.slice(0, -suffix.length).trim();
    const jurisdiction = CANONICAL_JURISDICTIONS[rawJurisdiction];
    if (!jurisdiction || skipSet.has(jurisdiction)) continue;

    // Collect sibling <p> elements until the next h2 or section divider, preserving <br> line
    // breaks so two people stacked in one cell/paragraph are split before name parsing.
    const paragraphs: string[] = [];
    let cursor = $(h2).next();
    while (cursor.length > 0) {
      if (cursor.is('h2') || cursor.hasClass('section-divider')) break;
      if (cursor.is('p')) {
        const clone = cursor.clone();
        clone.find('br').replaceWith('\n');
        const preserved = clone
          .text()
          .replace(/[‘’]/gu, "'")
          .split(/\r?\n/u)
          .map((line) => words(line))
          .filter(Boolean)
          .join('\n');
        if (preserved) paragraphs.push(preserved);
      }
      cursor = cursor.next();
    }

    const joined = paragraphs.join(' ');
    if (!/Terms expire 2030/iu.test(joined)) continue;

    const unitName = `${jurisdiction} ${partyLabel} Party`;
    const countyLabel = jurisdiction.endsWith('County') ? jurisdiction : null;

    let inTerm = false;
    let chairName: HolderName | null = null;
    let chairKey: string | null = null;
    const membersByKey = new Map<
      string,
      { holder: HolderName; seat: string | null; role: string | null; excerpt: string }
    >();

    for (const para of paragraphs) {
      if (/Elected by .*? to 4-year terms:/iu.test(para)) inTerm = true;
      if (!inTerm) continue;
      if (CONTACT_PARAGRAPH.test(para)) break;

      const hasTermEnd = /Terms expire 2030/iu.test(para);
      let body = para
        .replace(/^.*?Elected by [^:]+:\s*/iu, '')
        .replace(/Terms expire 2030\.?/giu, '')
        .trim();

      // Extract leading Chair declaration if present
      const chairMatch = /^([^;]+?)(?:,\s*Chair\s*\([^)]*\)(?:,\s*\d{4})?)\s*/iu.exec(body);
      if (chairMatch?.[1]) {
        const candidateChair = chairMatch[1].replace(/;$/u, '').trim();
        const parsedChair = cleanMdMemberName(candidateChair);
        if (parsedChair) {
          chairName = parsedChair;
          chairKey = nameKey(parsedChair.first, parsedChair.last) ?? parsedChair.full.toLowerCase();
        }
        body = body.slice(chairMatch[0].length).trim();
      }

      if (body) {
        const segments = body.split(DISTRICT_SPLIT);
        for (const rawSeg of segments) {
          let seg = rawSeg.trim();
          if (!seg) continue;
          let seat: string | null = null;
          const dm = DISTRICT_PREFIX.exec(seg);
          if (dm?.[1]) {
            seat = words(dm[1].replace(/\s*\([^)]*\)/gu, ''));
            seg = seg.slice(dm[0].length).trim();
          }
          for (const rawItem of seg.split(/[;\n]/u)) {
            const item = words(rawItem)
              .replace(/\.\s*$/u, '')
              .trim();
            if (!item || NON_INCUMBENT.test(item)) continue;
            const holder = cleanMdMemberName(item);
            if (!holder) {
              if (!/\b(?:vacanc|vacancy|vacancies)\b/iu.test(item)) unread++;
              continue;
            }
            const pk = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
            const isChair = chairKey !== null && pk === chairKey;
            const prev = membersByKey.get(pk);
            if (!prev) {
              membersByKey.set(pk, {
                holder,
                seat,
                role: isChair ? 'Chair' : null,
                excerpt: seat ? `${seat}: ${holder.full}` : holder.full,
              });
            } else if (isChair && prev.role === null) {
              membersByKey.set(pk, { ...prev, role: 'Chair' });
            }
          }
        }
      }

      if (hasTermEnd) break;
    }

    // If Chair was named only in the Chair line (at-large counties like Allegany / Caroline / Calvert), add them once.
    if (chairName && chairKey && !membersByKey.has(chairKey)) {
      membersByKey.set(chairKey, {
        holder: chairName,
        seat: null,
        role: 'Chair',
        excerpt: `${chairName.full}, Chair`,
      });
    }

    for (const entry of membersByKey.values()) {
      const row = directoryRow({
        directory,
        unit: { state: 'MD', kind: null, name: unitName, county: countyLabel },
        officeTitle: 'Central Committee Member',
        seat: entry.seat,
        holder: entry.holder,
        role: entry.role,
        party,
        termEnd: '2030',
        termYears: 4,
        selection: 'elected',
        sourceUrl,
        quote: [headingText, entry.excerpt, 'Terms expire 2030'].join(SEP),
        readOn: today,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function readMdManualParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const source =
    party === 'democratic'
      ? MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES
      : MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES;
  if (!mdPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: source.key, url: source.url };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: source.url,
      state: 'MD',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > MAX_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(source.key, failureOf(source.url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== source.url) {
    return { kind: 'fetch_error', directory: source.key, url: source.url };
  }
  return parseMdManualCentralCommittees(Buffer.concat(parts).toString('utf8'), party, ctx.today);
}

export function readMdManualDemocraticCentralCommittees(ctx: RunContext): Promise<DirectoryRead> {
  return readMdManualParty(ctx, 'democratic');
}

export function readMdManualRepublicanCentralCommittees(ctx: RunContext): Promise<DirectoryRead> {
  return readMdManualParty(ctx, 'republican');
}
