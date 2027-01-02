// Ohio Ashtabula & Franklin county township directory readers, statutory trustee vs fiscal
// term separation (CR-74), and expired-term vs subsequent dated service reconciliation (CR-76).
//
// Invariants:
// - Ashtabula (`https://www.ashtabulacounty.gov/638/Townships`): enumerates all 27 DocumentCenter
//   Township links, records edition year from each anchor independently of service dates, computes
//   per-role-block SHA-256 hashes, emits current rows only for >=2026 county editions (18 towns),
//   retains the 9 older editions (2023-2025) as historical/discovery links, parses strictly from
//   `Board of Township Trustees` up to `Fiscal Officer` (stopping at any subsequent role header),
//   strips chair labels (Wayne) and term notes (Cherry Valley), and holds malformed trailing
//   suffixes (Trumbull) without silent repair even when repeated on direct township pages.
// - Franklin County Township Association (`https://www.fctaoh.org/townships`): merges only
//   adjacent identical township headings, requires exactly 3 comma-separated trustees and 1
//   fiscal officer before the next heading, and holds all unconfirmed association entries until
//   corroborated by direct township evidence (Blendon, Jackson, Plain).
// - Statutory 2027/2028 separation: seeds exactly ONE regular trustee contest and ONE fiscal
//   officer contest per township on 2027-11-02 (never one contest per role observation), keeping
//   Trustee term start (`2028-01-01`, ORC 505.01) distinct from Fiscal Officer term start
//   (`2028-04-01`, ORC 507.01).
// - Past-term vs subsequent dated service separation (CR-76): attaches later dated meeting
//   appearances (Geneva July/Aug/Sept 2026 rolls; Vanlue Mar/Apr/May 2026 mayor meetings) WITHOUT
//   mutating or extending `printedEnd` (e.g. `2025-12-31`), keeps surname-only matches held as
//   disambiguation leads, reads page 5 Fiscal Officer credit separately without inferring
//   attendance or a new mandate, excludes visitors/staff, and upgrades `http://` minutes links
//   ONLY on explicitly approved public hosts.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  confirmOh2023WinnerAgainstFranklinSchedule,
  parseFranklin2027ScheduleLines,
  parseFranklin2027SchedulePdf,
  type FranklinScheduleEntry,
  type FranklinScheduleOfficeKind,
  type FranklinWinnerConfirmation,
} from './oh-franklin-2027-schedule.ts';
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
  type HolderName,
} from './types.ts';

export const OH_ASHTABULA_INDEX_URL = 'https://www.ashtabulacounty.gov/638/Townships';
export const OH_FRANKLIN_FCTA_URL = 'https://www.fctaoh.org/townships';

export const OH_TOWNSHIP_NEXT_VOTE_2027 = '2027-11-02';
export const OH_TOWNSHIP_TRUSTEE_TERM_START_2028 = '2028-01-01';
export const OH_TOWNSHIP_FISCAL_TERM_START_2028 = '2028-04-01';
export const OH_TOWNSHIP_PETITION_DEADLINE_2027 = '2027-08-04T16:00:00-04:00';
export const OH_TOWNSHIP_WRITEIN_WINDOW_2027 = Object.freeze({
  earliest: '2027-08-20',
  latest: '2027-08-23',
  statutoryDayNote:
    'ORC 3513.041 72nd day falls on Sunday; ORC 1.14 office closure rule may move deadline to Monday 2027-08-23',
});

export const OH_ASHTABULA_TOWNSHIPS: DirectorySource = {
  key: 'oh-ashtabula-townships',
  state: 'OH',
  name: 'Ashtabula County — Township Community Directories',
  publisher: 'Ashtabula County, Ohio',
  url: OH_ASHTABULA_INDEX_URL,
  hosts: ['www.ashtabulacounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Enumerates 27 Ashtabula County Township DocumentCenter PDF links, reads only >=2026 editions as current while retaining older editions as historical discovery links, strips contacts in memory, and holds malformed suffixes.',
};

export const OH_FRANKLIN_TOWNSHIPS: DirectorySource = {
  key: 'oh-franklin-townships',
  state: 'OH',
  name: 'Franklin County Township Association — Township Directory (Discovery)',
  publisher: 'Franklin County Township Association',
  url: OH_FRANKLIN_FCTA_URL,
  hosts: ['www.fctaoh.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: ['officeTitle', 'bodyName', 'holder'],
  notes:
    'Reads undated FCTA township directory blocks (exact 3 comma-separated trustees + 1 fiscal officer) and holds unconfirmed association entries until corroborated by direct township evidence.',
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// --- Malformed suffix detection (Trumbull guard) -------------------------------------------------

const VALID_NAME_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

/**
 * Detects malformed or non-standard trailing name suffixes (e.g. garbled Roman numerals,
 * punctuation-mangled suffixes, or trailing single/two-letter non-suffix fragments after a comma
 * or surname) that must be held as `unresolved_suffix` rather than silently repaired.
 */
export function hasMalformedNameSuffix(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return false;
  // Trailing comma followed by anything other than a valid generational suffix (Jr/Sr/II/III/IV/V)
  const commaMatch = /,\s*([^,]+)$/u.exec(cleaned);
  if (commaMatch?.[1] !== undefined) {
    const tail = commaMatch[1].trim();
    if (!VALID_NAME_SUFFIX_RE.test(tail)) return true;
  }
  // Trailing corrupted Roman-like or mixed-case/digit suffix token (e.g. "IIl", "Jrr", "IIIx", "Sr2", "Jr/")
  const tokens = cleaned.split(/\s+/u);
  const last = tokens.at(-1) ?? '';
  if (tokens.length >= 3) {
    if (/^(?:J[rR]{2,}|S[rR]{2,}|I{1,3}[l1xX]|I{4,}|[IVX]+\d|\d+[a-z]{2})$/u.test(last)) {
      return true;
    }
    if (/[^A-Za-z.'-]/u.test(last)) {
      return true;
    }
    // Single stray lowercase/ambiguous trailing letter without period after surname
    if (/^[a-z]$/u.test(last)) {
      return true;
    }
  }
  return false;
}

function stripChairAndTermNotes(raw: string): {
  readonly cleaned: string;
  readonly role: string | null;
} {
  let text = words(raw);
  let role: string | null = null;
  if (/\b(?:vice\s*[- ]?chair(?:man|person)?)\b/iu.test(text)) {
    role = 'Vice Chair';
    text = text.replace(/(?:,|\s*[-–—]\s*|\s*\()\s*vice\s*[- ]?chair(?:man|person)?\s*\)?/giu, ' ');
  } else if (/\b(?:chair(?:man|person)?|president)\b/iu.test(text)) {
    role = 'Chair';
    text = text.replace(
      /(?:,|\s*[-–—]\s*|\s*\()\s*(?:chair(?:man|person)?|president)\s*\)?/giu,
      ' ',
    );
  }
  // Strip Cherry Valley-style parenthetical or trailing term notes without erasing name suffixes.
  text = text
    .replace(/\(\s*(?:term\b[^)]*|20\d{2}\s*[-–—]\s*20\d{2}|exp\.?\s*[^)]*)\)/giu, ' ')
    .replace(
      /\bterm\s*(?:ends?|expires?|exp\.?)?\s*:?\s*(?:20\d{2}(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?|\d{1,2}\/\d{1,2}\/20\d{2}).*$/iu,
      '',
    )
    .replace(/\s+\d{4}\s*[-–—]\s*\d{4}\s*$/u, '')
    .replace(/[,;:\-–—]+$/u, '');
  return { cleaned: words(text), role };
}

// --- 1. Ashtabula County Township Index & PDF Parser (CR-74) ------------------------------------

export type AshtabulaIndexEntry = {
  readonly township: string;
  readonly url: string;
  readonly documentId: string | null;
  readonly indexEditionYear: number | null;
  readonly currentFor2026: boolean;
  readonly anchorText: string;
};

/**
 * Enumerates all Ashtabula County Township DocumentCenter PDF links from
 * `https://www.ashtabulacounty.gov/638/Townships`, keeping `indexEditionYear` separate
 * from service dates and distinguishing >=2026 current editions from older discovery links.
 */
export function extractAshtabulaTownshipIndexLinks(
  html: string,
  baseUrl: string = OH_ASHTABULA_INDEX_URL,
  minCurrentYear = 2026,
): AshtabulaIndexEntry[] {
  const $ = load(html);
  const baseHost = new URL(baseUrl).hostname.toLowerCase();
  const seen = new Set<string>();
  const out: AshtabulaIndexEntry[] = [];

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsed = new URL(safe);
    if (parsed.hostname.toLowerCase() !== baseHost) return;
    if (!/\/DocumentCenter\/View\/(\d+)/iu.test(parsed.pathname)) return;
    if (seen.has(safe)) return;

    const anchorText = words($(el).text());
    const combined = `${anchorText} ${decodeURIComponent(parsed.pathname)}`;
    const twpMatch =
      /\b([A-Za-z][A-Za-z .'-]+?)\s+(?:Twp\.?|Township)\b/iu.exec(anchorText) ??
      /\/([A-Za-z][A-Za-z-]+?)-(?:Twp|Township)(?:-|$)/iu.exec(parsed.pathname);
    if (!twpMatch?.[1]) return;

    const township = normalizeCase(words(twpMatch[1].replace(/-/gu, ' ')));
    const yearMatch = /\b(20\d{2})\b/u.exec(combined);
    const indexEditionYear = yearMatch?.[1] ? Number(yearMatch[1]) : null;
    const docIdMatch = /\/DocumentCenter\/View\/(\d+)/iu.exec(parsed.pathname);

    seen.add(safe);
    out.push({
      township,
      url: safe,
      documentId: docIdMatch?.[1] ?? null,
      indexEditionYear,
      currentFor2026: indexEditionYear !== null && indexEditionYear >= minCurrentYear,
      anchorText,
    });
  });

  return out.sort((a, b) => a.township.localeCompare(b.township));
}

export type AshtabulaTownshipParseAudit = {
  readonly township: string;
  readonly indexEditionYear: number | null;
  readonly rows: readonly DirectoryRow[];
  readonly heldMalformedNames: readonly {
    readonly role: 'Trustee' | 'Fiscal Officer';
    readonly raw: string;
  }[];
  readonly roleBlockHashes: {
    readonly trustees: string | null;
    readonly fiscalOfficer: string | null;
  };
  readonly historicalOnly: boolean;
};

const ASHTABULA_STOP_SECTION_RE =
  /^(?:zoning(?:\s+inspector|\s+board|\s+commission|\s+appeals)?|road\s+(?:superintendent|foreman|department|supervisor)|fire\s+(?:chief|department|district)|police|cemetery|hall\s+rental|meetings?|township\s+hall|website|contact\s+information|board\s+of\s+zoning)/iu;

const ASHTABULA_CONTACT_LINE_RE =
  /(?:@|https?:\/\/|www\.|\b\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}\b|\b\d{3}-\d{4}\b|\bp\.?\s*o\.?\s*box\b|\b440\d{2}\b|\b\d{2,5}\s+[A-Za-z0-9.]+\s+(?:rd\.?|road|st\.?|street|ave\.?|avenue|dr\.?|drive|ln\.?|lane|rt\.?|route|hwy)\b)/iu;

/**
 * Parses one Ashtabula County Township Community Directory PDF:
 * - Reads strictly from `Board of Township Trustees` up to `Fiscal Officer`, then ONE fiscal officer.
 * - Stops immediately at any new role header (zoning, road, fire, cemetery, meetings).
 * - Computes independent SHA-256 hashes per role block so unrelated edits do not renew proof.
 * - Strips chair labels (Wayne) and term notes (Cherry Valley).
 * - Holds malformed suffixes (Trumbull) without silent repair.
 * - Emits zero current rows when `indexEditionYear < 2026` (retaining historical flag).
 */
export function parseAshtabulaTownshipPdf(input: {
  readonly township: string;
  readonly lines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly indexEditionYear: number | null;
  readonly directory?: string;
}): AshtabulaTownshipParseAudit {
  const directory = input.directory ?? OH_ASHTABULA_TOWNSHIPS.key;
  const historicalOnly = input.indexEditionYear === null || input.indexEditionYear < 2026;
  let section: 'none' | 'trustees' | 'fiscal' = 'none';
  const trusteeBlockLines: string[] = [];
  const fiscalBlockLines: string[] = [];
  const rows: DirectoryRow[] = [];
  const heldMalformedNames: {
    readonly role: 'Trustee' | 'Fiscal Officer';
    readonly raw: string;
  }[] = [];

  for (const rawLine of input.lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (/^Board\s+of\s+Township\s+Trustees\b|^Township\s+Trustees\b/iu.test(line)) {
      section = 'trustees';
      continue;
    }
    if (/^(?:Township\s+)?Fiscal\s+Officer\b/iu.test(line)) {
      section = 'fiscal';
      const inline = line.replace(/^(?:Township\s+)?Fiscal\s+Officer\s*:?\s*/iu, '').trim();
      if (inline !== '') fiscalBlockLines.push(inline);
      continue;
    }
    if (section !== 'none' && ASHTABULA_STOP_SECTION_RE.test(line)) {
      section = 'none';
      continue;
    }
    if (section === 'trustees') {
      trusteeBlockLines.push(line);
    } else if (section === 'fiscal') {
      fiscalBlockLines.push(line);
    }
  }

  const roleBlockHashes = {
    trustees: trusteeBlockLines.length > 0 ? sha256Hex(trusteeBlockLines.join('\n')) : null,
    fiscalOfficer: fiscalBlockLines.length > 0 ? sha256Hex(fiscalBlockLines.join('\n')) : null,
  };

  const extractRoleNames = (
    blockLines: readonly string[],
    officeTitle: 'Trustee' | 'Fiscal Officer',
    limit: number,
  ): void => {
    let emitted = 0;
    for (const raw of blockLines) {
      if (emitted >= limit) break;
      if (ASHTABULA_CONTACT_LINE_RE.test(raw)) continue;
      const { cleaned, role } = stripChairAndTermNotes(raw);
      if (cleaned === '' || /\d|@/u.test(cleaned)) continue;
      if (hasMalformedNameSuffix(cleaned)) {
        heldMalformedNames.push({ role: officeTitle, raw: cleaned });
        continue;
      }
      const normalized = /^[A-Z\s.'-]+$/u.test(cleaned) ? normalizeCase(cleaned) : cleaned;
      const holder = cleanHolder(normalized) ?? holderName(normalized);
      if (holder === null || !holder.first || !holder.last) continue;
      emitted += 1;
      if (!historicalOnly) {
        const built = directoryRow({
          directory,
          unit: { state: 'OH', county: 'Ashtabula', kind: 'township', name: input.township },
          officeTitle,
          bodyName: officeTitle === 'Trustee' ? 'Board of Trustees' : null,
          holder,
          role: officeTitle === 'Trustee' ? role : null,
          selection: 'elected',
          sourceUrl: input.sourceUrl,
          quote: words(
            `${input.township} Township | ${officeTitle} | ${holder.full} | edition ${String(input.indexEditionYear)}`,
          ),
          readOn: input.readOn,
          asOf: String(input.indexEditionYear),
        });
        if (!rowCarriesContact(built)) rows.push(built);
      }
    }
  };

  extractRoleNames(trusteeBlockLines, 'Trustee', 3);
  extractRoleNames(fiscalBlockLines, 'Fiscal Officer', 1);

  return {
    township: input.township,
    indexEditionYear: input.indexEditionYear,
    rows,
    heldMalformedNames,
    roleBlockHashes,
    historicalOnly,
  };
}

/**
 * Parses direct Ashtabula township HTML pages (Ashtabula Twp repeated trustee headings + separate
 * fiscal page, New Lyme inline labels, Plymouth, Saybrook) while holding malformed suffixes
 * (Trumbull) and discarding all contacts.
 */
export function parseAshtabulaDirectTownshipHtml(input: {
  readonly township: string;
  readonly html: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly mode: 'trustees_only' | 'fiscal_only' | 'combined';
  readonly directory?: string;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly heldMalformedNames: readonly string[];
} {
  const directory = input.directory ?? OH_ASHTABULA_TOWNSHIPS.key;
  const $ = load(input.html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('p, div, li, h1, h2, h3, h4, h5, tr, td').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  const lines = $.text()
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const heldMalformedNames: string[] = [];
  const seen = new Set<string>();
  let currentRole: 'Trustee' | 'Fiscal Officer' | null =
    input.mode === 'trustees_only'
      ? 'Trustee'
      : input.mode === 'fiscal_only'
        ? 'Fiscal Officer'
        : null;

  for (const line of lines) {
    if (ASHTABULA_STOP_SECTION_RE.test(line)) {
      if (input.mode === 'combined') currentRole = null;
      continue;
    }
    // Inline labels (e.g., New Lyme: "Trustee: Alex Mercer", "Fiscal Officer - Jordan Vale")
    const inlineMatch = /^(Trustee|Fiscal\s+Officer)\s*[:–—-]\s*(.+)$/iu.exec(line);
    if (inlineMatch?.[1] && inlineMatch[2]) {
      const officeTitle = /fiscal/iu.test(inlineMatch[1]) ? 'Fiscal Officer' : 'Trustee';
      const { cleaned, role } = stripChairAndTermNotes(inlineMatch[2]);
      if (ASHTABULA_CONTACT_LINE_RE.test(cleaned)) continue;
      if (hasMalformedNameSuffix(cleaned)) {
        heldMalformedNames.push(cleaned);
        continue;
      }
      const holder = cleanHolder(cleaned) ?? holderName(cleaned);
      if (holder && holder.first && holder.last) {
        const k = `${officeTitle}|${holder.full.toLowerCase()}`;
        if (!seen.has(k)) {
          seen.add(k);
          const built = directoryRow({
            directory,
            unit: { state: 'OH', county: 'Ashtabula', kind: 'township', name: input.township },
            officeTitle,
            bodyName: officeTitle === 'Trustee' ? 'Board of Trustees' : null,
            holder,
            role: officeTitle === 'Trustee' ? role : null,
            selection: 'elected',
            sourceUrl: input.sourceUrl,
            quote: `${input.township} Township | ${officeTitle} | ${holder.full}`,
            readOn: input.readOn,
          });
          if (!rowCarriesContact(built)) rows.push(built);
        }
      }
      continue;
    }

    // Standalone role headings (Ashtabula Twp repeated "Trustee" heading, Plymouth, Saybrook)
    if (/^(?:Board\s+of\s+)?(?:Township\s+)?Trustees?$/iu.test(line)) {
      currentRole = 'Trustee';
      continue;
    }
    if (/^(?:Township\s+)?Fiscal\s+Officer$/iu.test(line)) {
      currentRole = 'Fiscal Officer';
      continue;
    }
    if (currentRole === null || ASHTABULA_CONTACT_LINE_RE.test(line)) continue;

    // Name followed by trailing title ("Alex Mercer, Trustee" / "Jordan Vale - Fiscal Officer")
    const trailingMatch = /^(.+?)\s*(?:,|[-–—])\s*(Trustee|Fiscal\s+Officer)$/iu.exec(line);
    const officeTitle: 'Trustee' | 'Fiscal Officer' = trailingMatch?.[2]
      ? /fiscal/iu.test(trailingMatch[2])
        ? 'Fiscal Officer'
        : 'Trustee'
      : currentRole;
    const rawCandidate = trailingMatch?.[1] ?? line;
    const { cleaned, role } = stripChairAndTermNotes(rawCandidate);
    if (cleaned === '' || /\d|@/u.test(cleaned)) continue;
    if (hasMalformedNameSuffix(cleaned)) {
      heldMalformedNames.push(cleaned);
      continue;
    }
    const holder = cleanHolder(cleaned) ?? holderName(cleaned);
    if (!holder || !holder.first || !holder.last) continue;
    const k = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const built = directoryRow({
      directory,
      unit: { state: 'OH', county: 'Ashtabula', kind: 'township', name: input.township },
      officeTitle,
      bodyName: officeTitle === 'Trustee' ? 'Board of Trustees' : null,
      holder,
      role: officeTitle === 'Trustee' ? role : null,
      selection: 'elected',
      sourceUrl: input.sourceUrl,
      quote: `${input.township} Township | ${officeTitle} | ${holder.full}`,
      readOn: input.readOn,
    });
    if (!rowCarriesContact(built)) rows.push(built);
  }

  return { rows, heldMalformedNames };
}

// --- 2. Franklin County Township Association Parser (CR-74) -------------------------------------

export type FranklinAssociationObservation = {
  readonly township: string;
  readonly officeTitle: 'Trustee' | 'Fiscal Officer';
  readonly holder: HolderName;
  readonly blockHash: string;
  readonly corroborationStatus: 'unconfirmed_association_hold' | 'corroborated_direct_township';
  readonly corroboratedByUrl: string | null;
};

export type FranklinFctaParseResult = {
  readonly observations: readonly FranklinAssociationObservation[];
  readonly skippedMalformedTownships: readonly string[];
  readonly townshipsParsed: number;
};

/**
 * Parses `https://www.fctaoh.org/townships`:
 * - Merges ONLY adjacent identical township headings.
 * - Requires EXACTLY 3 comma-separated trustees and 1 fiscal officer before the next heading.
 * - Excludes all other text, addresses, phones, emails, and staff.
 * - Marks EVERY observation `unconfirmed_association_hold` until corroborated by direct township
 *   evidence (`corroborateFranklinWithDirectTownship`).
 */
export function parseFranklinFctaHtml(html: string): FranklinFctaParseResult {
  const $ = load(html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, p, div, li, tr').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  const lines = $.text()
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  type Section = { township: string; lines: string[] };
  const sections: Section[] = [];

  for (const line of lines) {
    const twpHeading = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(line);
    if (twpHeading?.[1]) {
      const name = normalizeCase(words(twpHeading[1]));
      const prev = sections.at(-1);
      // Merge ONLY adjacent identical headings (when no body lines occurred between repeated headings).
      if (
        prev !== undefined &&
        prev.township.toLowerCase() === name.toLowerCase() &&
        prev.lines.length === 0
      ) {
        continue;
      }
      if (prev !== undefined && prev.township.toLowerCase() === name.toLowerCase()) {
        // Adjacent repeated heading for same township block: keep accumulating in same section.
        continue;
      }
      sections.push({ township: name, lines: [] });
      continue;
    }
    const current = sections.at(-1);
    if (current !== undefined) {
      current.lines.push(line);
    }
  }

  const observations: FranklinAssociationObservation[] = [];
  const skippedMalformedTownships: string[] = [];
  let townshipsParsed = 0;

  for (const sec of sections) {
    let trusteesRaw: string | null = null;
    let fiscalRaw: string | null = null;

    for (const line of sec.lines) {
      if (trusteesRaw === null) {
        const tm = /^Trustees?\s*:\s*(.+)$/iu.exec(line);
        if (tm?.[1]) trusteesRaw = words(tm[1]);
      }
      if (fiscalRaw === null) {
        const fm = /^Fiscal\s+Officer\s*:\s*(.+)$/iu.exec(line);
        if (fm?.[1]) fiscalRaw = words(fm[1]);
      }
    }

    if (trusteesRaw === null || fiscalRaw === null) {
      skippedMalformedTownships.push(sec.township);
      continue;
    }

    // Require EXACTLY 3 comma-separated trustees and 1 fiscal officer.
    const trusteeParts = trusteesRaw
      .split(',')
      .map((p) => words(p))
      .filter((p) => p !== '');
    const trustees = trusteeParts
      .map((p) => {
        const { cleaned } = stripChairAndTermNotes(p);
        if (ASHTABULA_CONTACT_LINE_RE.test(cleaned) || hasMalformedNameSuffix(cleaned)) return null;
        return cleanHolder(cleaned) ?? holderName(cleaned);
      })
      .filter((h): h is HolderName => h !== null && Boolean(h.first) && Boolean(h.last));

    const { cleaned: cleanedFiscal } = stripChairAndTermNotes(fiscalRaw);
    const fiscal =
      !ASHTABULA_CONTACT_LINE_RE.test(cleanedFiscal) && !hasMalformedNameSuffix(cleanedFiscal)
        ? (cleanHolder(cleanedFiscal) ?? holderName(cleanedFiscal))
        : null;

    if (trustees.length !== 3 || fiscal === null || !fiscal.first || !fiscal.last) {
      skippedMalformedTownships.push(sec.township);
      continue;
    }

    const trusteeHash = sha256Hex(
      `${sec.township}|Trustees|${trustees.map((t) => t.full).join(',')}`,
    );
    const fiscalHash = sha256Hex(`${sec.township}|Fiscal Officer|${fiscal.full}`);
    townshipsParsed += 1;

    for (const t of trustees) {
      observations.push({
        township: sec.township,
        officeTitle: 'Trustee',
        holder: t,
        blockHash: trusteeHash,
        corroborationStatus: 'unconfirmed_association_hold',
        corroboratedByUrl: null,
      });
    }
    observations.push({
      township: sec.township,
      officeTitle: 'Fiscal Officer',
      holder: fiscal,
      blockHash: fiscalHash,
      corroborationStatus: 'unconfirmed_association_hold',
      corroboratedByUrl: null,
    });
  }

  return { observations, skippedMalformedTownships, townshipsParsed };
}

/**
 * Joins undated Franklin County Township Association observations against direct township
 * observations: only corroborated entries advance to admitted `DirectoryRow` records, while all
 * unconfirmed association entries remain explicitly held (`heldUnconfirmed`).
 */
export function corroborateFranklinWithDirectTownship(input: {
  readonly associationObservations: readonly FranklinAssociationObservation[];
  readonly directObservations: readonly {
    readonly township: string;
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly fullName: string;
    readonly sourceUrl: string;
  }[];
  readonly readOn: string;
  readonly directory?: string;
}): {
  readonly admittedRows: readonly DirectoryRow[];
  readonly heldUnconfirmed: readonly FranklinAssociationObservation[];
  readonly corroboratedCount: number;
} {
  const directory = input.directory ?? OH_FRANKLIN_TOWNSHIPS.key;
  const directMap = new Map<string, string>();
  for (const d of input.directObservations) {
    const h = cleanHolder(d.fullName) ?? holderName(d.fullName);
    if (!h?.first || !h.last) continue;
    const key = `${d.township.toLowerCase()}|${d.officeTitle.toLowerCase()}|${h.first.toLowerCase()}|${h.last.toLowerCase()}`;
    directMap.set(key, d.sourceUrl);
  }

  const admittedRows: DirectoryRow[] = [];
  const heldUnconfirmed: FranklinAssociationObservation[] = [];

  for (const obs of input.associationObservations) {
    const key = `${obs.township.toLowerCase()}|${obs.officeTitle.toLowerCase()}|${(obs.holder.first ?? '').toLowerCase()}|${(obs.holder.last ?? '').toLowerCase()}`;
    const directUrl = directMap.get(key);
    if (directUrl === undefined) {
      heldUnconfirmed.push(obs);
      continue;
    }
    const built = directoryRow({
      directory,
      unit: { state: 'OH', county: 'Franklin', kind: 'township', name: obs.township },
      officeTitle: obs.officeTitle,
      bodyName: obs.officeTitle === 'Trustee' ? 'Board of Trustees' : null,
      holder: obs.holder,
      selection: 'elected',
      sourceUrl: directUrl,
      quote: `${obs.township} Township | ${obs.officeTitle} | ${obs.holder.full} | corroborated`,
      readOn: input.readOn,
    });
    if (!rowCarriesContact(built)) {
      admittedRows.push(built);
    }
  }

  return {
    admittedRows,
    heldUnconfirmed,
    corroboratedCount: admittedRows.length,
  };
}

// --- 3. Ohio Township Statutory Watch & Contest Plan (88 watches, 2028 start split) --------------

export type OhTownshipWatchEntry = {
  readonly countyFips: string;
  readonly township: string;
  readonly unitKey: string;
  readonly officeSlug: string;
  readonly officeRole: 'trustee' | 'fiscal_officer';
  readonly nextElectionDate: string;
  /** Strictly 1 regular trustee seat and 1 fiscal officer seat up in 2027 (never 1 per observation). */
  readonly ordinarySeatsUpIn2027: 1;
  /** ORC 505.01: 2028-01-01 for Trustees; ORC 507.01: 2028-04-01 for Fiscal Officers. */
  readonly nextTermStart: '2028-01-01' | '2028-04-01';
  readonly petitionDeadline: string;
  readonly writeInWindow: typeof OH_TOWNSHIP_WRITEIN_WINDOW_2027;
};

/**
 * Generates paired township watches (1 trustee board watch + 1 fiscal officer watch per township =
 * 88 watches for 44 townships) with exactly one regular 2027 contest per office and distinct
 * 2028 statutory term start dates (Jan 1 for Trustees, Apr 1 for Fiscal Officers).
 */
export function buildOhTownshipWatchPlan(
  townships: readonly {
    readonly countyFips: string;
    readonly township: string;
    readonly unitKey: string;
    readonly trusteeSlug: string;
    readonly fiscalSlug: string;
  }[],
): readonly OhTownshipWatchEntry[] {
  const watches: OhTownshipWatchEntry[] = [];
  for (const t of townships) {
    watches.push(
      {
        countyFips: t.countyFips,
        township: t.township,
        unitKey: t.unitKey,
        officeSlug: t.trusteeSlug,
        officeRole: 'trustee',
        nextElectionDate: OH_TOWNSHIP_NEXT_VOTE_2027,
        ordinarySeatsUpIn2027: 1,
        nextTermStart: OH_TOWNSHIP_TRUSTEE_TERM_START_2028,
        petitionDeadline: OH_TOWNSHIP_PETITION_DEADLINE_2027,
        writeInWindow: OH_TOWNSHIP_WRITEIN_WINDOW_2027,
      },
      {
        countyFips: t.countyFips,
        township: t.township,
        unitKey: t.unitKey,
        officeSlug: t.fiscalSlug,
        officeRole: 'fiscal_officer',
        nextElectionDate: OH_TOWNSHIP_NEXT_VOTE_2027,
        ordinarySeatsUpIn2027: 1,
        nextTermStart: OH_TOWNSHIP_FISCAL_TERM_START_2028,
        petitionDeadline: OH_TOWNSHIP_PETITION_DEADLINE_2027,
        writeInWindow: OH_TOWNSHIP_WRITEIN_WINDOW_2027,
      },
    );
  }
  return watches;
}

// --- 4. CR-76: Past Terms vs Subsequent Dated Service Separation ---------------------------------

export type OhServiceAppearance = {
  readonly meetingDate: string;
  readonly sourceRef: string;
  readonly locator: string;
  readonly printedName: string;
  readonly roleCredit: 'roll_call' | 'fiscal_officer_credit' | 'convening_mayor';
};

export type OhTermServiceStatus =
  | 'term_spans_read'
  | 'expired_with_subsequent_service'
  | 'fiscal_credit_only'
  | 'surname_lead_only'
  | 'expired_print'
  | 'historical_only'
  | 'unresolved_suffix';

export type OhComparedAppearance = {
  readonly meetingDate: string;
  readonly sourceRef: string;
  readonly locator: string;
  readonly agreement: 'full' | 'surname' | 'none';
  readonly roleCredit: OhServiceAppearance['roleCredit'];
  readonly provesAttendance: boolean;
};

export type OhSeparatedTermServiceRecord = {
  readonly slug: string;
  readonly role: 'trustee' | 'fiscal' | 'mayor';
  readonly cardName: string;
  readonly printedStart: string | null;
  /** Strictly preserved from the printed card — NEVER extended by subsequent meeting appearances. */
  readonly printedEnd: string | null;
  readonly editionYear: number | null;
  readonly status: OhTermServiceStatus;
  readonly inferredNewTerm: false;
  readonly latestFullServiceDate: string | null;
  readonly fullMatchCount: number;
  readonly surnameLeadCount: number;
  readonly comparisons: readonly OhComparedAppearance[];
  readonly requiresTermRecheck: boolean;
};

function normNameCompare(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[-–—]+/gu, ' ')
    .replace(/[^a-z\s]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function compareNameToCard(cardName: string, appearanceName: string): 'full' | 'surname' | 'none' {
  const cardNorm = normNameCompare(cardName);
  const appNorm = normNameCompare(appearanceName);
  if (cardNorm === '' || appNorm === '') return 'none';
  if (cardNorm === appNorm) return 'full';

  const cardTokens = cardNorm.split(' ');
  const appTokens = appNorm.split(' ');
  const cardFirst = cardTokens[0] ?? '';
  const cardLast = cardTokens.at(-1) ?? '';
  const appFirst = appTokens[0] ?? '';
  const appLast = appTokens.at(-1) ?? '';

  if (appTokens.length >= 2 && cardFirst === appFirst && cardLast === appLast) {
    return 'full';
  }
  if (cardLast !== '' && appLast === cardLast) {
    return 'surname';
  }
  return 'none';
}

/**
 * Evaluates a printed directory/card record alongside subsequent dated meeting appearances (CR-76):
 * - NEVER extends `printedEnd` when later meetings appear after a printed expiration (e.g. Geneva
 *   2025-12-31 trustee card + July/Aug/Sept 2026 rolls; Vanlue 2025-12-31 mayor card + Mar/Apr/May
 *   2026 meetings).
 * - NEVER promotes a surname-only match to a full identity match (`surname_lead_only`).
 * - Keeps `fiscal_officer_credit` (e.g. Geneva p5 "Prepared by Fiscal Officer") dated for the role
 *   with `provesAttendance: false`.
 * - Preserves `unresolved_suffix` holds (Trumbull) even when repeated across two pages.
 */
export function attachSubsequentDatedService(input: {
  readonly slug: string;
  readonly role: 'trustee' | 'fiscal' | 'mayor';
  readonly cardName: string;
  readonly printedStart: string | null;
  readonly printedEnd: string | null;
  readonly editionYear: number | null;
  readonly readOn: string;
  readonly appearances: readonly OhServiceAppearance[];
  readonly countyComparisonName?: string | null;
}): OhSeparatedTermServiceRecord {
  if (hasMalformedNameSuffix(input.cardName)) {
    return {
      slug: input.slug,
      role: input.role,
      cardName: input.cardName,
      printedStart: input.printedStart,
      printedEnd: input.printedEnd,
      editionYear: input.editionYear,
      status: 'unresolved_suffix',
      inferredNewTerm: false,
      latestFullServiceDate: null,
      fullMatchCount: 0,
      surnameLeadCount: 0,
      comparisons: [],
      requiresTermRecheck: true,
    };
  }

  const comparisons: OhComparedAppearance[] = input.appearances.map((app) => {
    const agreement = compareNameToCard(input.cardName, app.printedName);
    return {
      meetingDate: app.meetingDate,
      sourceRef: app.sourceRef,
      locator: app.locator,
      agreement,
      roleCredit: app.roleCredit,
      provesAttendance: app.roleCredit !== 'fiscal_officer_credit',
    };
  });

  const fullMatches = comparisons.filter((c) => c.agreement === 'full');
  const surnameLeads = comparisons.filter((c) => c.agreement === 'surname');
  const latestFullServiceDate =
    fullMatches.length > 0
      ? ([...fullMatches]
          .map((c) => c.meetingDate)
          .sort()
          .at(-1) ?? null)
      : null;

  const termSpansRead =
    input.printedEnd !== null &&
    input.printedEnd >= input.readOn &&
    (input.countyComparisonName === undefined ||
      input.countyComparisonName === null ||
      compareNameToCard(input.cardName, input.countyComparisonName) === 'full');

  let status: OhTermServiceStatus;
  if (termSpansRead) {
    status = 'term_spans_read';
  } else if (fullMatches.length > 0) {
    const allFiscalCredits = fullMatches.every((c) => c.roleCredit === 'fiscal_officer_credit');
    status = allFiscalCredits ? 'fiscal_credit_only' : 'expired_with_subsequent_service';
  } else if (surnameLeads.length > 0) {
    status = 'surname_lead_only';
  } else if (input.printedEnd !== null && input.printedEnd < input.readOn) {
    status = 'expired_print';
  } else {
    status = 'historical_only';
  }

  return {
    slug: input.slug,
    role: input.role,
    cardName: input.cardName,
    printedStart: input.printedStart,
    printedEnd: input.printedEnd, // NEVER mutated or extended!
    editionYear: input.editionYear,
    status,
    inferredNewTerm: false,
    latestFullServiceDate,
    fullMatchCount: fullMatches.length,
    surnameLeadCount: surnameLeads.length,
    comparisons,
    requiresTermRecheck: true,
  };
}

/**
 * Rebuilds an `http://` minutes PDF link to `https://` ONLY when it belongs to an approved public
 * host and is a township meeting PDF (excluding zoning minutes and empty future-year headings).
 */
export function upgradeApprovedHttpMinutesUrl(
  href: string,
  approvedHost: string,
  anchorText = '',
): string | null {
  const combined = `${anchorText} ${href}`;
  if (/\bzoning\b/iu.test(combined)) return null;
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  const normHost = parsed.hostname.toLowerCase().replace(/^www\./u, '');
  const normApproved = approvedHost.toLowerCase().replace(/^www\./u, '');
  if (normHost !== normApproved) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!/\.pdf$/iu.test(parsed.pathname)) return null;
  parsed.protocol = 'https:';
  return officialUrl(parsed.toString());
}

/**
 * Parses a Geneva Township minutes PDF (page 1 roll call stopping strictly before visitors/guests,
 * plus optional page 5 `Prepared by ... Fiscal Officer` credit) without admitting visitors or staff.
 */
export function parseGenevaTownshipMinutesRoll(input: {
  readonly page1Lines: readonly string[];
  readonly laterPageLines?: readonly string[];
  readonly meetingDate: string;
  readonly sourceRef: string;
}): readonly OhServiceAppearance[] {
  const appearances: OhServiceAppearance[] = [];
  let inRollCall = false;

  for (const rawLine of input.page1Lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (
      /\b(?:visitors?|guests?|public\s+present|audience|citizens?\s+present|minutes\s+approval|old\s+business|new\s+business|bills)\b/iu.test(
        line,
      )
    ) {
      if (inRollCall) break;
      continue;
    }
    if (/\broll\s*call\b/iu.test(line)) {
      inRollCall = true;
      const inline = line.replace(/^.*?\broll\s*call\s*:?\s*/iu, '').trim();
      if (inline !== '') {
        for (const token of inline.split(/[,;]+/u)) {
          const name = words(
            token
              .replace(
                /\b(?:present|absent|excused|late|trustee|fiscal\s+officer|chairman|chair)\b/giu,
                '',
              )
              .replace(/[:\-–—()]+/gu, ' '),
          );
          if (name !== '' && !/\d/u.test(name)) {
            appearances.push({
              meetingDate: input.meetingDate,
              sourceRef: input.sourceRef,
              locator: 'p1 roll call',
              printedName: name,
              roleCredit: 'roll_call',
            });
          }
        }
      }
      continue;
    }
    if (!inRollCall) continue;
    if (/^[A-Z][A-Z\s]{4,}:$/u.test(line)) break;

    for (const token of line.split(/[,;]+/u)) {
      const name = words(
        token
          .replace(
            /\b(?:present|absent|excused|late|trustee|fiscal\s+officer|chairman|chair)\b/giu,
            '',
          )
          .replace(/[:\-–—()]+/gu, ' '),
      );
      if (name !== '' && !/\d/u.test(name)) {
        appearances.push({
          meetingDate: input.meetingDate,
          sourceRef: input.sourceRef,
          locator: 'p1 roll call',
          printedName: name,
          roleCredit: 'roll_call',
        });
      }
    }
  }

  for (const rawLine of input.laterPageLines ?? []) {
    const line = words(rawLine);
    const foMatch =
      /(?:prepared|submitted|attested)\s+by\s*:?\s*([A-Za-z.' -]{3,60}?)(?:,\s*|\s*[-–—]\s*|\s+)Fiscal\s+Officer\b/iu.exec(
        line,
      ) ?? /\bFiscal\s+Officer\s*[:–—-]\s*([A-Za-z.' -]{3,60})$/iu.exec(line);
    if (foMatch?.[1]) {
      const name = words(foMatch[1]);
      if (name !== '' && !/\d/u.test(name)) {
        appearances.push({
          meetingDate: input.meetingDate,
          sourceRef: input.sourceRef,
          locator: 'p5 prepared by Fiscal Officer',
          printedName: name,
          roleCredit: 'fiscal_officer_credit',
        });
      }
    }
  }

  return appearances;
}

/**
 * Extracts Vanlue Village mayor service evidence strictly from page 1 heading / convening sentence
 * without altering the expired 2025-12-31 card term end.
 */
export function parseVanlueMayorMeetingHeader(input: {
  readonly page1Lines: readonly string[];
  readonly meetingDate: string;
  readonly sourceRef: string;
}): OhServiceAppearance | null {
  for (const rawLine of input.page1Lines) {
    const line = words(rawLine);
    const m =
      /\bMayor\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,2})\s+(?:called\s+the\s+meeting|convened|presided)/u.exec(
        line,
      ) ?? /\bMayor\s*[:–—-]\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,2})\b/u.exec(line);
    if (m?.[1]) {
      const name = words(m[1]);
      if (cleanHolder(name) !== null) {
        return {
          meetingDate: input.meetingDate,
          sourceRef: input.sourceRef,
          locator: 'p1 convening mayor',
          printedName: name,
          roleCredit: 'convening_mayor',
        };
      }
    }
  }
  return null;
}

// --- Live Transient Readers (wired into pipeline/stages/local/readers/oh.ts) ---------------------

/** Streams Ashtabula County's township index and reads all >=2026 county township PDFs in memory. */
export async function readOhAshtabulaTownships(ctx: RunContext): Promise<DirectoryRead> {
  const index = await streamTransient(ctx, OH_ASHTABULA_INDEX_URL, 'OH');
  if (index.kind !== 'ok') return readFailure(OH_ASHTABULA_TOWNSHIPS.key, index);
  const links = extractAshtabulaTownshipIndexLinks(index.bytes.toString('utf8'), index.finalUrl);
  const currentLinks = links.filter((l) => l.currentFor2026);
  if (currentLinks.length === 0) {
    return { kind: 'not_found', directory: OH_ASHTABULA_TOWNSHIPS.key, url: index.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  let documents = 1;
  for (const entry of currentLinks) {
    const fetched = await streamTransient(ctx, entry.url, 'OH');
    if (fetched.kind !== 'ok' || !isPdfBytes(fetched.bytes)) continue;
    documents += 1;
    const pages: readonly (readonly PdfLine[])[] = await pdfPageLines(fetched.bytes);
    const lines = pages.flatMap((page) =>
      page.map((ln) => words(ln.map((it) => it.str).join(' '))),
    );
    const audit = parseAshtabulaTownshipPdf({
      township: entry.township,
      lines,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      indexEditionYear: entry.indexEditionYear,
    });
    allRows.push(...audit.rows);
  }
  const safeRows = allRows.filter(
    (r) => !rowCarriesContact(r) && withoutContact([r.quote]).length === 1,
  );
  return finalizeDirectoryRead(OH_ASHTABULA_TOWNSHIPS.key, index.finalUrl, safeRows, documents);
}

/**
 * Streams the undated Franklin County Township Association directory for discovery only.
 * Because unconfirmed association entries must stay held without direct township corroboration,
 * the standalone reader emits zero unconfirmed rows unless corroborating direct records are supplied.
 */
export async function readOhFranklinTownships(
  ctx: RunContext,
  directCorroboration: readonly {
    readonly township: string;
    readonly officeTitle: 'Trustee' | 'Fiscal Officer';
    readonly fullName: string;
    readonly sourceUrl: string;
  }[] = [],
): Promise<DirectoryRead> {
  const fetched = await streamTransient(ctx, OH_FRANKLIN_FCTA_URL, 'OH');
  if (fetched.kind !== 'ok') return readFailure(OH_FRANKLIN_TOWNSHIPS.key, fetched);
  const parsed = parseFranklinFctaHtml(fetched.bytes.toString('utf8'));
  if (parsed.townshipsParsed === 0) {
    return { kind: 'format', directory: OH_FRANKLIN_TOWNSHIPS.key, url: fetched.finalUrl };
  }
  const reconciled = corroborateFranklinWithDirectTownship({
    associationObservations: parsed.observations,
    directObservations: directCorroboration,
    readOn: ctx.today,
  });
  return finalizeDirectoryRead(
    OH_FRANKLIN_TOWNSHIPS.key,
    fetched.finalUrl,
    [...reconciled.admittedRows],
    1,
    reconciled.heldUnconfirmed.map(
      (h) => `${h.township} Township | ${h.officeTitle} | held_unconfirmed_association`,
    ),
  );
}

/**
 * Cross-checks certified full-name Franklin County township/municipal holders against the
 * Franklin County Board of Elections 2027 General Election Schedule (confirm-only: never emits
 * standalone officeholders from bracketed surnames).
 */
export function confirmFranklinTownshipHoldersAgainst2027Schedule(input: {
  readonly holders: readonly {
    readonly fullName: string;
    readonly place: string;
    readonly officeKind: FranklinScheduleOfficeKind;
  }[];
  readonly schedule: readonly FranklinScheduleEntry[];
}): readonly (FranklinWinnerConfirmation & {
  readonly fullName: string;
  readonly place: string;
  readonly officeKind: FranklinScheduleOfficeKind;
})[] {
  return input.holders.map((holder) => ({
    ...holder,
    ...confirmOh2023WinnerAgainstFranklinSchedule(
      holder.fullName,
      holder.place,
      holder.officeKind,
      input.schedule,
    ),
  }));
}

export { parseFranklin2027ScheduleLines, parseFranklin2027SchedulePdf };
