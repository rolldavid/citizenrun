// Ohio sitting elected County Commissioners, County Executives, Charter County Council members,
// and County Row Officers (Auditors, Clerks of the Court of Common Pleas, Coroners, Engineers,
// Prosecuting Attorneys, Recorders, Sheriffs, Treasurers, and Summit County Fiscal Officer) across
// all 88 Ohio counties from the County Commissioners Association of Ohio annual Roster PDF linked
// from `https://ccao.org/`.
//
// Streams the PDF without caching so raw bytes containing personal phone/address columns never
// enter storage. Reads ONLY county headers, `OTHER ELECTED OFFICIALS` rows, and Commissioner /
// Executive / Council member name, party, district/at-large seat, and President role lines.
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['oh-ccao-county-officials'] as const;

export const OH_CCAO_HOME_URL = 'https://ccao.org/';

export const OH_CCAO_COUNTY_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'County Commissioners Association of Ohio (CCAO) County Roster',
  publisher: 'County Commissioners Association of Ohio',
  url: OH_CCAO_HOME_URL,
  hosts: ['ccao.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Discovers the current CCAO Roster PDF from https://ccao.org/ and streams it without caching. Extracts sitting elected County Commissioners, Charter County Executives and Council members, and County Row Officers across all 88 Ohio counties while discarding all addresses, phone numbers, emails, and appointed staff lines at parse.',
};

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 60_000_000;
const IsoDateSchema = z.iso.date();

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  D: 'Democratic',
  R: 'Republican',
  I: 'Independent',
});

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unfilled|none|tbd|tba|unknown|open|pending|interim|acting)\b/iu;

const ROW_OFFICER_MAP: Readonly<Record<string, string>> = Object.freeze({
  AUDITOR: 'Auditor',
  'CLERK OF COURTS': 'Clerk of the Court of Common Pleas',
  CORONER: 'Coroner',
  ENGINEER: 'Engineer',
  'PROSECUTING ATTORNEY': 'Prosecuting Attorney',
  RECORDER: 'Recorder',
  SHERIFF: 'Sheriff',
  TREASURER: 'Treasurer',
  'FISCAL OFFICER': 'Fiscal Officer',
});

// Cuyahoga County elects only its Executive, 11-member Council, and Prosecuting Attorney.
const CUYAHOGA_ELECTED_ROW_ROLES = new Set(['Prosecuting Attorney']);
// Summit County elects its Executive, 11-member Council, Fiscal Officer, Clerk of Courts,
// Engineer, Prosecuting Attorney, and Sheriff (its Medical Examiner is appointed).
const SUMMIT_ELECTED_ROW_ROLES = new Set([
  'Clerk of the Court of Common Pleas',
  'Engineer',
  'Fiscal Officer',
  'Prosecuting Attorney',
  'Sheriff',
]);

const OHIO_COUNTIES: ReadonlySet<string> = new Set([
  'Adams County',
  'Allen County',
  'Ashland County',
  'Ashtabula County',
  'Athens County',
  'Auglaize County',
  'Belmont County',
  'Brown County',
  'Butler County',
  'Carroll County',
  'Champaign County',
  'Clark County',
  'Clermont County',
  'Clinton County',
  'Columbiana County',
  'Coshocton County',
  'Crawford County',
  'Cuyahoga County',
  'Darke County',
  'Defiance County',
  'Delaware County',
  'Erie County',
  'Fairfield County',
  'Fayette County',
  'Franklin County',
  'Fulton County',
  'Gallia County',
  'Geauga County',
  'Greene County',
  'Guernsey County',
  'Hamilton County',
  'Hancock County',
  'Hardin County',
  'Harrison County',
  'Henry County',
  'Highland County',
  'Hocking County',
  'Holmes County',
  'Huron County',
  'Jackson County',
  'Jefferson County',
  'Knox County',
  'Lake County',
  'Lawrence County',
  'Licking County',
  'Logan County',
  'Lorain County',
  'Lucas County',
  'Madison County',
  'Mahoning County',
  'Marion County',
  'Medina County',
  'Meigs County',
  'Mercer County',
  'Miami County',
  'Monroe County',
  'Montgomery County',
  'Morgan County',
  'Morrow County',
  'Muskingum County',
  'Noble County',
  'Ottawa County',
  'Paulding County',
  'Perry County',
  'Pickaway County',
  'Pike County',
  'Portage County',
  'Preble County',
  'Putnam County',
  'Richland County',
  'Ross County',
  'Sandusky County',
  'Scioto County',
  'Seneca County',
  'Shelby County',
  'Stark County',
  'Summit County',
  'Trumbull County',
  'Tuscarawas County',
  'Union County',
  'Van Wert County',
  'Vinton County',
  'Warren County',
  'Washington County',
  'Wayne County',
  'Williams County',
  'Wood County',
  'Wyandot County',
]);

const OHIO_COUNTY_BY_UPPER: ReadonlyMap<string, string> = new Map(
  [...OHIO_COUNTIES].map((name) => [name.toUpperCase(), name]),
);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Exact title resolver for `s09-local` (`exactTitles`). */
export function ohCcaoCountyOfficialTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (role === 'Board of Commissioners') {
    return `${unitName} Board of Commissioners`;
  }
  if (role === 'County Executive') {
    return `${unitName} Executive`;
  }
  if (role === 'County Council') {
    if (seat === 'At Large') return `${unitName} Council, At Large`;
    if (seat !== null && /^District \d+$/u.test(seat)) return `${unitName} Council, ${seat}`;
    return null;
  }
  if (
    role === 'Auditor' ||
    role === 'Clerk of the Court of Common Pleas' ||
    role === 'Coroner' ||
    role === 'Engineer' ||
    role === 'Fiscal Officer' ||
    role === 'Prosecuting Attorney' ||
    role === 'Recorder' ||
    role === 'Sheriff' ||
    role === 'Treasurer'
  ) {
    return `${unitName} ${role}`;
  }
  return null;
}

/** Discovers the current CCAO Roster PDF URL from the CCAO homepage HTML. */
export function findOhCcaoRosterPdfUrl(
  html: string,
  baseUrl: string = OH_CCAO_HOME_URL,
): string | null {
  const $ = load(html);
  const candidates: { readonly year: number; readonly url: string }[] = [];

  $('a[href]').each((_, el) => {
    const text = words($(el).text());
    const href = words($(el).attr('href') ?? '');
    if (!/\bCCAO\s+Roster\b/iu.test(text)) return;
    if (!/get_file|\.pdf/iu.test(href)) return;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.hostname !== 'ccao.org') return;
      resolved.protocol = 'https:';
      const ym = /\b(20\d\d)\b/u.exec(text);
      const year = ym?.[1] ? Number.parseInt(ym[1], 10) : 0;
      candidates.push({ year, url: resolved.toString() });
    } catch {
      // ignore invalid URLs
    }
  });

  candidates.sort((a, b) => b.year - a.year || byteOrder(a.url, b.url));
  return candidates[0]?.url ?? null;
}

function cleanPersonName(raw: string): string {
  return words(
    raw
      .replace(/\s*\([^)]{1,20}\)\s*/gu, ' ')
      .replace(
        /,\s*(?:M\.?D\.?|D\.?O\.?|P\.?E\.?|P\.?S\.?|Esq\.?|CPA|Ph\.?D\.?|J\.?D\.?|RN)(?=\s|,|$)/giu,
        '',
      )
      .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
      .replace(/,?\s+(II|III|IV|V|VI)\s*$/u, ', $1')
      .replace(/\s+,/gu, ',')
      .replace(/,\s*$/u, ''),
  );
}

function isContactOrAdminLine(line: string): boolean {
  return (
    /@/u.test(line) ||
    /^(?:B\.|C\.|H\.)\s*Ph\./iu.test(line) ||
    /\(\d{3}\)\s*\d{3}-\d{4}/u.test(line) ||
    /^www\./iu.test(line) ||
    /^POPULATION:/iu.test(line) ||
    /^(?:EXECUTIVE|COUNCIL)\s+OFFICE\b/iu.test(line) ||
    /\b(?:OH|Ohio)\s+\d{5}\b/u.test(line) ||
    /^\d{1,5}\s+[A-Za-z]/u.test(line) ||
    /^P\.?\s*O\.?\s*Box\b/iu.test(line) ||
    /,\s*(?:Administrator|Assistant Administrator|Clerk|Deputy Clerk|Chief of Staff)\b/iu.test(line)
  );
}

/**
 * Parses the County Directory pages of the CCAO Roster PDF text into `DirectoryRow` records.
 * Retains only county, office title, district/at-large seat, name, party, and President role.
 */
export function parseOhCcaoRosterText(
  text: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const pages = text.split('\f');
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let inCountyDirectory = false;
  let inOtherElected = false;
  const executiveSeenForCounty = new Set<string>();

  const emitRow = (opts: {
    readonly county: string;
    readonly officeTitle: string;
    readonly bodyName?: string | null;
    readonly seat?: string | null;
    readonly rawName: string;
    readonly party: string | null;
    readonly role?: string | null;
  }): void => {
    const cleaned = cleanPersonName(opts.rawName);
    if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return;
    if (isContactOrAdminLine(cleaned)) return;
    const holder = holderName(cleaned);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleaned, holder)
    ) {
      unread.push(`${opts.county} | ${opts.officeTitle} | ${cleaned}`);
      return;
    }

    const dedupKey = `${opts.county}|${opts.officeTitle}|${opts.seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: OH_CCAO_COUNTY_OFFICIALS.key,
        unit: { state: 'OH', name: opts.county, kind: 'county', county: null },
        officeTitle: opts.officeTitle,
        bodyName: opts.bodyName ?? null,
        seat: opts.seat ?? null,
        holder,
        role: opts.role ?? null,
        party: opts.party,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${opts.county} ${opts.officeTitle}${opts.seat ? ` (${opts.seat})` : ''}: ${holder.full}${opts.party ? ` (${opts.party})` : ''}${opts.role ? `, ${opts.role}` : ''}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const page of pages) {
    const lines = page
      .split(/\r?\n/u)
      .map((l) => words(l))
      .filter((l) => l !== '');

    // Stop once we reach the Alphabetical Listing / CCAO MEMBERS section after Wyandot County.
    if (
      lines.some((l) => /^CCAO MEMBERS$/u.test(l) || /^OHIO CONGRESSIONAL DELEGATION$/u.test(l))
    ) {
      break;
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';

      // Detect county header like "ADAMS COUNTY" or "SUMMIT COUNTY (CONT)"
      const countyHeaderMatch = /^([A-Z][A-Z ]+? COUNTY)(?:\s*\(CONT\.?\))?$/u.exec(line);
      if (countyHeaderMatch?.[1]) {
        const canonical = OHIO_COUNTY_BY_UPPER.get(countyHeaderMatch[1].trim());
        if (canonical !== undefined) {
          currentCounty = canonical;
          inCountyDirectory = true;
          inOtherElected = false;
          continue;
        }
      }

      if (!inCountyDirectory || currentCounty === null) continue;

      if (/^OTHER ELECTED OFFICIALS$/u.test(line)) {
        inOtherElected = true;
        continue;
      }

      if (inOtherElected) {
        const officerRe =
          /^(AUDITOR|CLERK OF COURTS|CORONER|ENGINEER|PROSECUTING ATTORNEY|RECORDER|SHERIFF|TREASURER|FISCAL OFFICER)\s*[-–—]\s*(.+)$/u;
        const om = officerRe.exec(line);
        if (om?.[1] && om[2]) {
          const canonicalRole = ROW_OFFICER_MAP[om[1]];
          if (canonicalRole !== undefined) {
            let valueText = om[2];
            // Handle party or name wrapping onto the immediately next line (e.g., "(D)").
            const nextLine = lines[i + 1] ?? '';
            if (!/\([DRI]\)\s*$/u.test(valueText) && /^\([DRI]\)$/u.test(nextLine)) {
              valueText = `${valueText} ${nextLine}`;
              i += 1;
            }
            const pm = /\s*\(([DRI])\)\s*$/u.exec(valueText);
            const party = pm?.[1] ? (PARTY_MAP[pm[1]] ?? null) : null;
            const rawName = pm ? valueText.slice(0, pm.index).trim() : valueText.trim();

            const allowedForCounty =
              currentCounty === 'Cuyahoga County'
                ? CUYAHOGA_ELECTED_ROW_ROLES.has(canonicalRole)
                : currentCounty === 'Summit County'
                  ? SUMMIT_ELECTED_ROW_ROLES.has(canonicalRole)
                  : canonicalRole !== 'Fiscal Officer';

            if (allowedForCounty && !BLOCKED_NAME_RE.test(rawName)) {
              emitRow({
                county: currentCounty,
                officeTitle: canonicalRole,
                rawName,
                party,
              });
            }
          }
          continue;
        }

        // End of OTHER ELECTED OFFICIALS block when commissioner cards start.
        if (
          /,\s*\([DRI]\)/u.test(line) ||
          (/,\s*$/u.test(line) && /^\([DRI]\)/u.test(lines[i + 1] ?? ''))
        ) {
          inOtherElected = false;
        } else {
          continue;
        }
      }

      if (isContactOrAdminLine(line)) continue;

      // Match Commissioner / Executive / Council member card header:
      // Single-line: "Dave McMillen, (R)" or "Matt Martin, (R), Pres."
      // Wrapped: "Jonathan Hofstetter," followed by "(R)" or "(R), Pres."
      // Or "Larry D. Schmidt, (R)," followed by "Pres."
      let rawName: string | null = null;
      let party: string | null = null;
      let isPres = false;

      const single = /^([A-Za-z][^,]{2,60}),\s*\(([DRI])\)(?:,\s*(Pres\.?|President))?$/u.exec(
        line,
      );
      if (single?.[1] && single[2]) {
        rawName = single[1];
        party = PARTY_MAP[single[2]] ?? null;
        isPres = single[3] !== undefined;
        if (!isPres && /^Pres\.?$/iu.test(lines[i + 1] ?? '')) {
          isPres = true;
          i += 1;
        }
      } else {
        const trailComma = /^([A-Za-z][^,]{2,60}),\s*\(([DRI])\),\s*$/u.exec(line);
        if (trailComma?.[1] && trailComma[2]) {
          rawName = trailComma[1];
          party = PARTY_MAP[trailComma[2]] ?? null;
          if (/^Pres\.?$/iu.test(lines[i + 1] ?? '')) {
            isPres = true;
            i += 1;
          }
        } else if (
          /^([A-Za-z][^,]{2,60}),\s*$/u.test(line) &&
          /^\(([DRI])\)(?:,\s*(Pres\.?))?$/u.test(lines[i + 1] ?? '')
        ) {
          const pm = /^\(([DRI])\)(?:,\s*(Pres\.?))?$/u.exec(lines[i + 1] ?? '');
          if (pm?.[1]) {
            rawName = line.replace(/,\s*$/u, '').trim();
            party = PARTY_MAP[pm[1]] ?? null;
            isPres = pm[2] !== undefined;
            i += 1;
            if (!isPres && /^Pres\.?$/iu.test(lines[i + 1] ?? '')) {
              isPres = true;
              i += 1;
            }
          }
        } else if (
          // Handle suffix before party: "John Doe, Jr., (R)"
          /^([A-Za-z][^,]{2,50},\s*(?:Jr\.?|Sr\.?|II|III|IV)),\s*\(([DRI])\)(?:,\s*(Pres\.?))?$/u.test(
            line,
          )
        ) {
          const sm =
            /^([A-Za-z][^,]{2,50},\s*(?:Jr\.?|Sr\.?|II|III|IV)),\s*\(([DRI])\)(?:,\s*(Pres\.?))?$/u.exec(
              line,
            );
          if (sm?.[1] && sm[2]) {
            rawName = sm[1];
            party = PARTY_MAP[sm[2]] ?? null;
            isPres = sm[3] !== undefined;
            if (!isPres && /^Pres\.?$/iu.test(lines[i + 1] ?? '')) {
              isPres = true;
              i += 1;
            }
          }
        }
      }

      if (rawName === null) continue;

      // Rejoin long commissioner names that wrap across two PDF lines (e.g., "Morgan R." +
      // "Holloway, (R), Pres." or "Jordan Ellis-" + "Brooks, (R)").
      if (!/\s/u.test(rawName) && i > 0) {
        const prev = lines[i - 1] ?? '';
        if (
          prev !== '' &&
          !isContactOrAdminLine(prev) &&
          !/^(?:AUDITOR|CLERK OF COURTS|CORONER|ENGINEER|PROSECUTING ATTORNEY|RECORDER|SHERIFF|TREASURER|FISCAL OFFICER)\s*[-–—]/u.test(
            prev,
          ) &&
          /^[A-Z][A-Za-z .'-]{1,40}$/u.test(prev)
        ) {
          rawName = prev.endsWith('-') ? `${prev}${rawName}` : `${prev} ${rawName}`;
        }
      }

      const isCharter = currentCounty === 'Cuyahoga County' || currentCounty === 'Summit County';
      if (isCharter) {
        const nextLine = lines[i + 1] ?? '';
        const distMatch = /^District\s+(\d{1,2})$/iu.exec(nextLine);
        const atLargeMatch = /^At\s*[- ]?Large$/iu.test(nextLine);
        if (distMatch?.[1]) {
          i += 1;
          emitRow({
            county: currentCounty,
            officeTitle: 'County Council',
            bodyName: `${currentCounty} Council`,
            seat: `District ${String(Number.parseInt(distMatch[1], 10))}`,
            rawName,
            party,
            role: isPres ? 'President' : null,
          });
        } else if (atLargeMatch) {
          i += 1;
          emitRow({
            county: currentCounty,
            officeTitle: 'County Council',
            bodyName: `${currentCounty} Council`,
            seat: 'At Large',
            rawName,
            party,
            role: isPres ? 'President' : null,
          });
        } else if (!executiveSeenForCounty.has(currentCounty)) {
          executiveSeenForCounty.add(currentCounty);
          emitRow({
            county: currentCounty,
            officeTitle: 'County Executive',
            rawName,
            party,
          });
        }
      } else {
        emitRow({
          county: currentCounty,
          officeTitle: 'Board of Commissioners',
          bodyName: `${currentCounty} Board of Commissioners`,
          rawName,
          party,
          role: isPres ? 'President' : null,
        });
      }
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Fetches the CCAO homepage, streams the current CCAO Roster PDF without caching, and parses it. */
export async function readOhCcaoCountyOfficials(
  ctx: RunContext,
  opts?: { readonly homeUrl?: string },
): Promise<DirectoryRead> {
  const homeUrl = opts?.homeUrl ?? OH_CCAO_HOME_URL;
  const homeBody = await fetchBody(ctx, homeUrl, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'OH',
  });
  if (homeBody.kind !== 'ok') {
    return readFailure(OH_CCAO_COUNTY_OFFICIALS.key, homeBody);
  }

  const pdfUrl = findOhCcaoRosterPdfUrl(
    new TextDecoder().decode(homeBody.bytes),
    homeBody.finalUrl,
  );
  if (pdfUrl === null) {
    return { kind: 'format', directory: OH_CCAO_COUNTY_OFFICIALS.key, url: homeUrl };
  }

  // Stream the PDF without caching so raw bytes containing personal contact columns never enter storage.
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: pdfUrl,
      class: 'adapter',
      state: 'OH',
      maxBytes: MAX_PDF_BYTES,
    },
    async (stream, meta) => {
      const ct = meta.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
      if (ct !== '' && ct !== 'application/pdf' && ct !== 'application/octet-stream') {
        return 'abort';
      }
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (streamed.kind !== 'streamed') {
    return readFailure(OH_CCAO_COUNTY_OFFICIALS.key, failureOf(pdfUrl, streamed));
  }
  if (streamed.status !== 200 || streamed.aborted) {
    return { kind: 'format', directory: OH_CCAO_COUNTY_OFFICIALS.key, url: pdfUrl };
  }

  const pdfBytes = concatChunks(chunks);
  const extracted = await extractPdfText(pdfBytes);
  const parsed = parseOhCcaoRosterText(extracted.text, {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: OH_CCAO_COUNTY_OFFICIALS.key, url: pdfUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: OH_CCAO_COUNTY_OFFICIALS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
