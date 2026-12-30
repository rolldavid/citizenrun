// New Jersey county municipal elected-officials directory readers driven by
// `data/county-local-directories.yaml` (`shape: 'nj_county_directory'`):
//   1. Union County (unioncountyvotes.com HTML directory, 21 municipalities)
//   2. Ocean County (March 19, 2026 clerk roster PDF + Official Winners List PDF, 33 municipalities)
//   3. Cape May County (July 2026 clerk PDF, 16 municipalities)
//   4. Gloucester County (2026 county directory PDF, 24 municipalities)
//   5. Bergen County (July 2026 4-column side-by-side directory PDF, 70 municipalities)
//
// Strict invariants enforced across all five counties:
// - Transient in-memory streaming (`streamTransient`): raw bytes are never stored.
// - Zero-PII stripping: all street addresses, PO boxes, phone/fax numbers, emails, and URLs are
//   discarded at parse time before row construction; only municipality, office/seat, person name,
//   party, and term-end year are retained.
// - Never compares `termEnd` directly against `readOn`; uses `isTermEndBeyondReaderFloor` for
//   >1-year expired rows and explicit election-cycle cohort reconciliation (`reconcileNjCountyWithWinners`)
//   for outgoing terms replaced by certified/official November winners, holding any municipality
//   whose replacement count differs.
// - Ocean County explicitly rejects election-night or unofficial winner prints, accepting only the
//   Official Winners List.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';
import type { PdfItem } from './va.ts';

export const NJ_COUNTY_DIRECTORY_IDS = [
  'nj-union-local-directory',
  'nj-ocean-local-directory',
  'nj-cape-may-local-directory',
  'nj-gloucester-local-directory',
  'nj-bergen-local-directory',
] as const;

export const OCEAN_CLERK_ROSTER_URL =
  'https://www.co.ocean.nj.us/WebContentFiles/70fc90f8-5e4e-4454-a3c1-8ca3d0911f87.pdf';
export const OCEAN_OFFICIAL_WINNERS_URL =
  'https://www.co.ocean.nj.us/WebContentFiles/c596766c-ad8d-4a1b-a1a6-178c540291ba.pdf';

export type NjCountyParseContext = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf?: string | null;
};

export type NjOfficialWinner = {
  readonly municipality: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly holder: HolderName;
  readonly party: string | null;
  readonly electionDate: string;
  readonly termEnd: string | null;
  readonly sourceUrl: string;
};

export type NjReconciliationResult = {
  readonly rows: readonly DirectoryRow[];
  readonly keptContinuingCount: number;
  readonly replacedOutgoingCount: number;
  readonly heldMunicipalities: readonly string[];
};

const VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+seat)?|unfilled|none|n\/a|tbd|tba|to\s+be\s+appointed|pending|no\s+candidate|write[- ]?in)$/iu;

const APPOINTED_OR_NON_MUNICIPAL_ROLE_RE =
  /\b(?:municipal\s+clerk|borough\s+clerk|township\s+clerk|city\s+clerk|town\s+clerk|village\s+clerk|deputy\s+clerk|acting\s+clerk|administrator|business\s+administrator|municipal\s+manager|township\s+manager|borough\s+manager|city\s+manager|attorney|solicitor|counsel|prosecutor|judge|magistrate|court\s+administrator|police\s+chief|chief\s+of\s+police|fire\s+chief|tax\s+collector|tax\s+assessor|assessor|chief\s+financial\s+officer|\bcfo\b|treasurer|engineer|planner|zoning\s+officer|construction\s+official|building\s+inspector|public\s+works|superintendent|registrar|health\s+officer|recreation\s+director|emergency\s+management|board\s+of\s+education|school\s+board|fire\s+commissioner|county\s+commissioner|county\s+clerk|surrogate|sheriff|state\s+senator|general\s+assembly|assembly(?:man|woman|member)|congress|u\.?\s*s\.?\s+senator|governor|county\s+committee)\b/iu;

const STREET_OR_CONTACT_LINE_RE =
  /(?:@|https?:\/\/|www\.|\b\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}\b|\bp\.?\s*o\.?\s*box\s+\d+|\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Terr(?:ace)?|Pike|Route|Rt\.?|Turnpike|Tpke)\b|\bNJ\s+\d{5}(?:-\d{4})?\b|\b(?:Tel|Phone|Fax|Cell|Office|Home|Email|Address|Municipal\s+Building|Borough\s+Hall|Town\s+Hall|City\s+Hall|Township\s+Hall)\s*:)/iu;

const INLINE_PII_SCRUB_RE =
  /(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\b\d{3}[-.]\d{4}\b|\bP\.?\s*O\.?\s*Box\s+\d+(?:,\s*[A-Za-z .'-]+,?\s*NJ\s*\d{5}(?:-\d{4})?)?|\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Blvd|Boulevard|Dr(?:ive)?|Ln|Lane|Ct|Court|Pl(?:ace)?|Way|Cir(?:cle)?|Pkwy|Parkway|Hwy|Highway|Trl|Trail|Terr(?:ace)?|Pike|Route|Rt\.?)\.?(?:,\s*[A-Za-z .'-]+,?\s*NJ\s*\d{5}(?:-\d{4})?)?|\b[A-Za-z .'-]+,\s*NJ\s*\d{5}(?:-\d{4})?)/giu;

const MUNI_HEADING_PREFIX_RE =
  /^(City|Borough|Township|Town|Village)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50})$/iu;
const MUNI_HEADING_SUFFIX_RE =
  /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(City|Borough|Boro\.?|Township|Twp\.?|Town|Village)$/iu;

const NJ_PARTY_TOKEN_RE =
  /\((D|R|I|NP|U|Dem|Rep|Democratic|Republican|Independent|Nonpartisan)\)|\b(DEM|REP|IND|NON|NOP|D|R)\b/u;

const TERM_YEAR_RE =
  /\b(?:term\s*(?:ends?|exp(?:ires?)?\.?)?\s*[:-]?\s*)?(?:12\/31\/|Dec(?:ember)?\.?\s*31,?\s*|12\/)?(20[2-3]\d)\b/iu;
const TERM_RANGE_RE = /\b(20[1-3]\d)\s*[-–—]\s*(20[2-3]\d)\b/u;

const WARD_RE = /\b(?:(\d{1,2})(?:st|nd|rd|th)\s+Ward|Ward\s+(\d{1,2}|[A-F])|(At[- ]Large))\b/iu;

const UNOFFICIAL_BANNER_RE =
  /\b(?:unofficial|election\s+night|preliminary|not\s+certified|unverified)\b/iu;

const OFFICIAL_WINNERS_BANNER_RE =
  /\b(?:official\s+winners?\s+list|official\s+(?:results|canvass|statement)|certified\s+winners?)\b/iu;

function scrubNjLine(raw: string): string {
  return words(
    raw
      .replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '')
      .replace(INLINE_PII_SCRUB_RE, ' ')
      .replace(/\s+/gu, ' '),
  );
}

function unitKindFromWord(word: string): DirectoryUnitKind {
  const low = word.toLowerCase().replace(/\.$/u, '');
  if (low === 'borough' || low === 'boro') return 'borough';
  if (low === 'township' || low === 'twp') return 'township';
  if (low === 'town') return 'town';
  if (low === 'village') return 'village';
  return 'city';
}

/** Parses a New Jersey municipality heading into `{ name, kind }`, or null if not a municipality. */
export function parseNjMunicipalityHeading(
  raw: string,
): { readonly name: string; readonly kind: DirectoryUnitKind } | null {
  const cleaned = words(raw)
    .replace(/\s*\(\d{4}[^)]*\)\s*$/u, '')
    .replace(/[:–—-]+$/u, '')
    .trim();
  if (cleaned === '' || cleaned.length > 65 || /\d/u.test(cleaned)) return null;
  if (STREET_OR_CONTACT_LINE_RE.test(cleaned) || looksPersonal(cleaned)) return null;
  if (
    /\b(?:county|district|school|board\s+of|committee|council|mayor|commissioner|officials|directory|elected|municipalities|page|telephone|fax|meetings|clerk|attorney|engineer|senate|assembly|congress)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }

  const prefix = MUNI_HEADING_PREFIX_RE.exec(cleaned);
  if (prefix?.[1] !== undefined && prefix[2] !== undefined) {
    const rawName = prefix[2].trim();
    const formatted = rawName === rawName.toUpperCase() ? normalizeCase(rawName) : rawName;
    return { name: formatted, kind: unitKindFromWord(prefix[1]) };
  }

  const suffix = MUNI_HEADING_SUFFIX_RE.exec(cleaned);
  if (suffix?.[1] !== undefined && suffix[2] !== undefined) {
    const rawName = suffix[1].trim();
    const formatted = rawName === rawName.toUpperCase() ? normalizeCase(rawName) : rawName;
    return { name: formatted, kind: unitKindFromWord(suffix[2]) };
  }

  return null;
}

/** Parses a New Jersey elected municipal office label (Mayor, Council, Township Committee, Commissioner). */
export function classifyNjMunicipalOffice(
  rawOffice: string,
  unitKind: DirectoryUnitKind,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
} | null {
  const cleaned = words(rawOffice);
  if (cleaned === '' || APPOINTED_OR_NON_MUNICIPAL_ROLE_RE.test(cleaned)) return null;

  const wardMatch = WARD_RE.exec(cleaned);
  const wardNum = wardMatch?.[1] ?? wardMatch?.[2] ?? null;
  const isAtLarge = wardMatch?.[3] !== undefined;
  const seat = wardNum !== null ? `Ward ${wardNum.toUpperCase()}` : isAtLarge ? 'At-Large' : null;

  if (/\b(?:deputy\s+mayor|vice\s+mayor)\b/iu.test(cleaned)) {
    const body = unitKind === 'township' ? 'Township Committee' : 'Council';
    return { officeTitle: body, bodyName: body, seat };
  }
  if (/\bmayor\b/iu.test(cleaned) && !/\bcouncil\b/iu.test(cleaned)) {
    return { officeTitle: 'Mayor', bodyName: null, seat: null };
  }
  if (
    /\btownship\s+committee(?:man|woman|member|person)?\b/iu.test(cleaned) ||
    /\bcommitteem(?:an|en|ember)|committeewoman\b/iu.test(cleaned)
  ) {
    return { officeTitle: 'Township Committee', bodyName: 'Township Committee', seat };
  }
  if (
    /\b(?:common\s+|borough\s+|city\s+|town\s+|township\s+|municipal\s+)?council(?:man|woman|member|person|president)?\b/iu.test(
      cleaned,
    )
  ) {
    const body =
      unitKind === 'township'
        ? 'Township Council'
        : unitKind === 'borough'
          ? 'Borough Council'
          : unitKind === 'town'
            ? 'Town Council'
            : 'City Council';
    return { officeTitle: body, bodyName: body, seat };
  }
  if (/\bcommissioner\b/iu.test(cleaned)) {
    return { officeTitle: 'Board of Commissioners', bodyName: 'Board of Commissioners', seat };
  }
  if (/\btrustee\b/iu.test(cleaned) && unitKind === 'village') {
    return { officeTitle: 'Board of Trustees', bodyName: 'Board of Trustees', seat };
  }
  return null;
}

/** Parses and validates a person name, strictly rejecting contact tokens, staff, and vacancies. */
export function parseNjPersonName(raw: string): HolderName | null {
  let text = scrubNjLine(raw)
    .replace(/\([^)]*\)/gu, ' ')
    .replace(
      /^(?:Hon\.?|Honorable|Mayor|Council(?:man|woman|member|person|president)|Committeem(?:an|ember)|Committeewoman|Commissioner|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu,
      '',
    )
    .replace(
      /,\s*(?:Esq\.?|Ph\.?D\.?|M\.?D\.?|CPA|Mayor|Council\s+President|Deputy\s+Mayor|Vice\s+Mayor|President|Chair(?:man|woman|person)?)$/iu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || text.length < 4 || text.length > 75) return null;
  if (VACANT_RE.test(text) || APPOINTED_OR_NON_MUNICIPAL_ROLE_RE.test(text)) return null;
  if (STREET_OR_CONTACT_LINE_RE.test(text) || looksPersonal(text)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(text)) return null;

  // Handle `Last, First` format when not a generational suffix.
  const commaParts = text.split(',').map(words);
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    text = `${commaParts[1]} ${commaParts[0]}`;
  }

  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const parsed = cleanHolder(text) ?? holderName(text);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (VACANT_RE.test(parsed.full) || looksPersonal(parsed.full)) return null;
  return parsed;
}

function extractNjTermEnd(raw: string): string | null {
  const range = TERM_RANGE_RE.exec(raw);
  if (range?.[2] !== undefined) return `${range[2]}-12-31`;
  const single = TERM_YEAR_RE.exec(raw);
  if (single?.[1] !== undefined) return `${single[1]}-12-31`;
  return null;
}

function extractNjParty(raw: string): string | null {
  const match = NJ_PARTY_TOKEN_RE.exec(raw);
  const tok = match?.[1] ?? match?.[2] ?? null;
  if (tok === null) return null;
  const upper = tok.toUpperCase();
  if (upper === 'D' || upper === 'DEM' || upper === 'DEMOCRATIC') return 'DEM';
  if (upper === 'R' || upper === 'REP' || upper === 'REPUBLICAN') return 'REP';
  if (upper === 'I' || upper === 'IND' || upper === 'INDEPENDENT') return 'IND';
  if (upper === 'NP' || upper === 'NON' || upper === 'NOP' || upper === 'NONPARTISAN') {
    return 'Nonpartisan';
  }
  return normalizeParty(tok);
}

function makeSafeNjQuote(fields: {
  readonly municipality: string;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly holderName: string;
  readonly party: string | null;
  readonly termEnd: string | null;
}): string {
  const parts = [
    fields.municipality,
    fields.seat ? `${fields.officeTitle} (${fields.seat})` : fields.officeTitle,
    fields.holderName,
    ...(fields.party ? [fields.party] : []),
    ...(fields.termEnd ? [`Term ends ${fields.termEnd.slice(0, 4)}`] : []),
  ];
  return parts.join(' | ');
}

function pushNjRow(
  out: DirectoryRow[],
  seen: Set<string>,
  ctx: NjCountyParseContext,
  input: {
    readonly municipality: string;
    readonly unitKind: DirectoryUnitKind;
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly party: string | null;
    readonly termEnd: string | null;
    readonly asOf?: string | null;
    readonly sourceUrl?: string;
  },
): void {
  if (isTermEndBeyondReaderFloor(input.termEnd, ctx.readOn)) return;
  const quote = makeSafeNjQuote({
    municipality: input.municipality,
    officeTitle: input.officeTitle,
    seat: input.seat,
    holderName: input.holder.full,
    party: input.party,
    termEnd: input.termEnd,
  });
  const row = directoryRow({
    directory: ctx.directory,
    unit: {
      state: 'NJ',
      name: input.municipality,
      kind: input.unitKind,
      county: ctx.county,
    },
    officeTitle: input.officeTitle,
    bodyName: input.bodyName,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    termEnd: input.termEnd,
    selection: 'elected',
    sourceUrl: input.sourceUrl ?? ctx.sourceUrl,
    quote,
    readOn: ctx.readOn,
    asOf: input.asOf ?? ctx.asOf ?? null,
  });
  if (rowCarriesContact(row)) return;
  const dedupKey = [
    input.municipality.toLowerCase(),
    input.unitKind,
    input.officeTitle.toLowerCase(),
    (input.seat ?? '').toLowerCase(),
    nameKey(input.holder.first, input.holder.last),
  ].join('|');
  if (seen.has(dedupKey)) return;
  seen.add(dedupKey);
  out.push(row);
}

// ---------------------------------------------------------------------------
// 1. Union County (HTML tables per municipality on unioncountyvotes.com)
// ---------------------------------------------------------------------------

/**
 * Parses the Union County Clerk's elected municipal officials HTML page (21 municipalities).
 * Reads only municipality heading, office/seat, holder name, party, and term-end year; drops
 * any address, phone, email, or staff columns in memory.
 */
export function parseUnionCountyOfficialsHtml(
  html: string,
  ctx: NjCountyParseContext,
): readonly DirectoryRow[] {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentMuni: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;

  const elements = $('h1, h2, h3, h4, h5, caption, table').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'table') {
      const text = words($(el).text());
      const parsedMuni = parseNjMunicipalityHeading(text);
      if (parsedMuni !== null) {
        currentMuni = parsedMuni;
      }
      continue;
    }

    const captionText = words($(el).find('caption').first().text());
    const captionMuni = captionText ? parseNjMunicipalityHeading(captionText) : null;
    const tableMuni = captionMuni ?? currentMuni;
    if (tableMuni === null) continue;

    // Identify header columns so address/phone/email columns are never even read.
    const headers: string[] = [];
    $(el)
      .find('thead tr th, tr:first-child th')
      .each((_i, th) => {
        headers.push(words($(th).text()).toLowerCase());
      });

    const idxOf = (re: RegExp): number => headers.findIndex((h) => re.test(h));
    const officeIdx = idxOf(/\b(?:office|title|position)\b/u);
    const nameIdx = idxOf(/\b(?:name|official|member|incumbent)\b/u);
    const partyIdx = idxOf(/\bparty\b/u);
    const termIdx = idxOf(/\b(?:term|expir|ends?)\b/u);

    $(el)
      .find('tbody tr, tr')
      .each((_idx, tr) => {
        const cells = $(tr)
          .find('td')
          .toArray()
          .map((td) => words($(td).text()));
        if (cells.length < 2) return;

        const officeRaw =
          officeIdx >= 0 && officeIdx < cells.length ? (cells[officeIdx] ?? '') : (cells[0] ?? '');
        const nameRaw =
          nameIdx >= 0 && nameIdx < cells.length ? (cells[nameIdx] ?? '') : (cells[1] ?? '');
        const partyRaw =
          partyIdx >= 0 && partyIdx < cells.length
            ? (cells[partyIdx] ?? '')
            : (cells.find((c) =>
                /^\(?(?:D|R|I|Dem|Rep|Democratic|Republican|Nonpartisan|NP)\)?$/iu.test(c),
              ) ?? '');
        const termRaw =
          termIdx >= 0 && termIdx < cells.length
            ? (cells[termIdx] ?? '')
            : (cells.find((c) => /\b20[2-3]\d\b/u.test(c)) ?? '');

        const office = classifyNjMunicipalOffice(officeRaw, tableMuni.kind);
        if (office === null) return;
        const holder = parseNjPersonName(nameRaw);
        if (holder === null) return;
        const party = extractNjParty(partyRaw) ?? extractNjParty(nameRaw);
        const termEnd = extractNjTermEnd(termRaw) ?? extractNjTermEnd(officeRaw);

        pushNjRow(rows, seen, ctx, {
          municipality: tableMuni.name,
          unitKind: tableMuni.kind,
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          seat: office.seat,
          holder,
          party,
          termEnd,
          asOf: ctx.asOf ?? '2027-01-01',
        });
      });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 2. Shared line parser for Ocean, Cape May, Gloucester, and Bergen town blocks
// ---------------------------------------------------------------------------

const ROLE_PREFIX_LINE_RE =
  /^(?<role>(?:Mayor|Deputy\s+Mayor|Vice\s+Mayor|Council\s+President|(?:Borough|City|Town|Township|Common|Municipal)?\s*Council(?:man|woman|member|person)?(?:\s+(?:At[- ]Large|Ward\s+\d+|\d+(?:st|nd|rd|th)\s+Ward))?|Township\s+Committee(?:man|woman|member|person)?|Committeem(?:an|ember)|Committeewoman|Commissioner(?:\s+(?:At[- ]Large|Ward\s+\d+))?))\s*[:-]?\s*(?<rest>.+)$/iu;

const NAME_THEN_ROLE_LINE_RE =
  /^(?<name>[A-Z][A-Za-z.' -]{2,55}?)(?:\s*\((?<party>D|R|I|NP|Dem|Rep)\))?\s*[-–—,|]\s*(?<role>(?:Mayor|Deputy\s+Mayor|Vice\s+Mayor|(?:Borough|City|Town|Township|Common)?\s*Council(?:man|woman|member|person)?|Township\s+Committee(?:man|woman|member|person)?|Committeem(?:an|ember)|Committeewoman|Commissioner)[^|]*?)(?:\s*[-–—,|]\s*(?<tail>.*))?$/iu;

const SECTION_ROLE_HEADING_RE =
  /^(?:Mayor|Borough\s+Council|City\s+Council|Town\s+Council|Township\s+Council|Common\s+Council|Township\s+Committee|Board\s+of\s+Commissioners|Commissioners|Council\s+Members?)(?:\s*[:-])?$/iu;

/**
 * Parses municipality-grouped lines from New Jersey county clerk directories (Ocean, Cape May,
 * Gloucester, Bergen), reading ONLY municipality, office/seat, person name, party, and term-end
 * year while discarding all street/home addresses, phones, emails, and appointed staff lines.
 */
export function parseNjCountyDirectoryLines(
  lines: readonly string[],
  ctx: NjCountyParseContext,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  let currentMuni: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentRoleHeading: string | null = null;

  for (const rawLine of lines) {
    const trimmed = words(rawLine);
    if (trimmed === '') continue;

    // Municipality heading check runs before address scrubbing so town names remain intact.
    const muni = parseNjMunicipalityHeading(trimmed);
    if (muni !== null) {
      currentMuni = muni;
      currentRoleHeading = null;
      continue;
    }

    if (currentMuni === null) continue;

    // Skip pure contact/address lines (street address, PO box, city/NJ/ZIP, phone, email).
    if (STREET_OR_CONTACT_LINE_RE.test(trimmed)) {
      // Only proceed if the line ALSO starts with an explicit elected office prefix (inline format).
      if (!ROLE_PREFIX_LINE_RE.test(trimmed)) continue;
    }

    // Standalone section role headings (`Mayor`, `Township Committee`, `Borough Council`).
    if (SECTION_ROLE_HEADING_RE.test(trimmed)) {
      currentRoleHeading = trimmed.replace(/[:-]+$/u, '').trim();
      continue;
    }

    if (APPOINTED_OR_NON_MUNICIPAL_ROLE_RE.test(trimmed)) {
      // Reset role heading if we entered an appointed-staff subsection (Clerk, Attorney, etc.).
      if (
        /^(?:Municipal|Borough|City|Town|Township)\s+Clerk\b|^Clerk\b|^Attorney\b|^Administrator\b|^Board\s+of\s+Education\b/iu.test(
          trimmed,
        )
      ) {
        currentRoleHeading = null;
      }
      continue;
    }

    const scrubbed = scrubNjLine(trimmed);
    if (scrubbed === '') continue;

    // Format A: `Role: Name (R) Term 2027` or `Council Ward 1 - Name (D) 2028`
    const roleFirst = ROLE_PREFIX_LINE_RE.exec(scrubbed);
    if (roleFirst?.groups?.['role'] !== undefined && roleFirst.groups['rest'] !== undefined) {
      const office = classifyNjMunicipalOffice(roleFirst.groups['role'], currentMuni.kind);
      if (office !== null) {
        const rest = roleFirst.groups['rest'];
        const party = extractNjParty(rest);
        const termEnd = extractNjTermEnd(rest);
        const nameChunk = rest
          .replace(TERM_RANGE_RE, ' ')
          .replace(TERM_YEAR_RE, ' ')
          .replace(
            /\((?:D|R|I|NP|U|Dem|Rep|Democratic|Republican|Independent|Nonpartisan)\)/giu,
            ' ',
          )
          .replace(/\b(?:DEM|REP|IND|NON|NOP|D|R)\b(?=\s|$)/gu, ' ')
          .replace(/\b(?:Term|Expires?|Exp\.?|Ending|Ends?)\b.*$/iu, ' ')
          .replace(/[-–—,|]+$/u, '')
          .trim();
        const holder = parseNjPersonName(nameChunk);
        if (holder !== null) {
          pushNjRow(rows, seen, ctx, {
            municipality: currentMuni.name,
            unitKind: currentMuni.kind,
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            seat: office.seat,
            holder,
            party,
            termEnd,
          });
          continue;
        }
      }
    }

    // Format B: `Name (R) - Council Ward 2 - 2028`
    const nameFirst = NAME_THEN_ROLE_LINE_RE.exec(scrubbed);
    if (nameFirst?.groups?.['name'] !== undefined && nameFirst.groups['role'] !== undefined) {
      const office = classifyNjMunicipalOffice(nameFirst.groups['role'], currentMuni.kind);
      if (office !== null) {
        const tail = `${nameFirst.groups['role']} ${nameFirst.groups['tail'] ?? ''}`;
        const party =
          (nameFirst.groups['party'] ? extractNjParty(`(${nameFirst.groups['party']})`) : null) ??
          extractNjParty(tail);
        const termEnd = extractNjTermEnd(tail);
        const holder = parseNjPersonName(nameFirst.groups['name']);
        if (holder !== null) {
          pushNjRow(rows, seen, ctx, {
            municipality: currentMuni.name,
            unitKind: currentMuni.kind,
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            seat: office.seat,
            holder,
            party,
            termEnd,
          });
          continue;
        }
      }
    }

    // Format C: Under a section role heading (`Borough Council`), lines like `Jane Sample (R) 2028`
    if (currentRoleHeading !== null) {
      const office = classifyNjMunicipalOffice(
        `${currentRoleHeading} ${WARD_RE.exec(scrubbed)?.[0] ?? ''}`,
        currentMuni.kind,
      );
      if (office === null) continue;
      const party = extractNjParty(scrubbed);
      const termEnd = extractNjTermEnd(scrubbed);
      const nameChunk = scrubbed
        .replace(WARD_RE, ' ')
        .replace(TERM_RANGE_RE, ' ')
        .replace(TERM_YEAR_RE, ' ')
        .replace(/\((?:D|R|I|NP|U|Dem|Rep|Democratic|Republican|Independent|Nonpartisan)\)/giu, ' ')
        .replace(/\b(?:DEM|REP|IND|NON|NOP|D|R)\b(?=\s|$)/gu, ' ')
        .replace(/\b(?:Term|Expires?|Exp\.?|Ending|Ends?)\b.*$/iu, ' ')
        .replace(/[-–—,|]+$/u, '')
        .trim();
      const holder = parseNjPersonName(nameChunk);
      if (holder !== null) {
        pushNjRow(rows, seen, ctx, {
          municipality: currentMuni.name,
          unitKind: currentMuni.kind,
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          seat: office.seat,
          holder,
          party,
          termEnd,
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// 3. Ocean County Official Winners List parser (rejects election-night prints)
// ---------------------------------------------------------------------------

export type OceanWinnersParseResult = {
  readonly accepted: boolean;
  readonly rejectionReason: 'unofficial_election_night_print' | null;
  readonly winners: readonly NjOfficialWinner[];
};

/**
 * Parses Ocean County's Official Winners List PDF (`c596766c-ad8d-4a1b-a1a6-178c540291ba.pdf`).
 * Explicitly rejects any document carrying Unofficial / Election Night / Preliminary banners so
 * election-night prints are never used to replace sitting roster holders.
 */
export function parseOceanOfficialWinnersLines(
  lines: readonly string[],
  options: {
    readonly sourceUrl: string;
    readonly electionDate?: string;
  },
): OceanWinnersParseResult {
  const headerText = lines.slice(0, 12).join(' ');
  if (UNOFFICIAL_BANNER_RE.test(headerText) && !OFFICIAL_WINNERS_BANNER_RE.test(headerText)) {
    return {
      accepted: false,
      rejectionReason: 'unofficial_election_night_print',
      winners: [],
    };
  }

  const electionDate = options.electionDate ?? '2026-11-03';
  const winners: NjOfficialWinner[] = [];
  const seen = new Set<string>();
  let currentMuni: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: { readonly officeTitle: string; readonly seat: string | null } | null = null;

  for (const rawLine of lines) {
    const trimmed = words(rawLine);
    if (trimmed === '') continue;
    if (UNOFFICIAL_BANNER_RE.test(trimmed) && !OFFICIAL_WINNERS_BANNER_RE.test(trimmed)) {
      return {
        accepted: false,
        rejectionReason: 'unofficial_election_night_print',
        winners: [],
      };
    }

    const muni = parseNjMunicipalityHeading(trimmed);
    if (muni !== null) {
      currentMuni = muni;
      currentOffice = null;
      continue;
    }

    if (currentMuni === null) continue;
    if (STREET_OR_CONTACT_LINE_RE.test(trimmed) && !ROLE_PREFIX_LINE_RE.test(trimmed)) continue;
    if (APPOINTED_OR_NON_MUNICIPAL_ROLE_RE.test(trimmed)) continue;

    const scrubbed = scrubNjLine(trimmed);
    const roleFirst = ROLE_PREFIX_LINE_RE.exec(scrubbed);
    if (roleFirst?.groups?.['role'] !== undefined && roleFirst.groups['rest'] !== undefined) {
      const office = classifyNjMunicipalOffice(roleFirst.groups['role'], currentMuni.kind);
      if (office !== null) {
        currentOffice = { officeTitle: office.officeTitle, seat: office.seat };
        const rest = roleFirst.groups['rest'];
        const party = extractNjParty(rest);
        const termEnd =
          extractNjTermEnd(rest) ?? (office.officeTitle === 'Mayor' ? '2030-12-31' : '2029-12-31');
        const nameChunk = rest
          .replace(TERM_RANGE_RE, ' ')
          .replace(TERM_YEAR_RE, ' ')
          .replace(
            /\((?:D|R|I|NP|U|Dem|Rep|Democratic|Republican|Independent|Nonpartisan)\)/giu,
            ' ',
          )
          .replace(/\b(?:DEM|REP|IND|NON|NOP|D|R)\b(?=\s|$)/gu, ' ')
          .replace(/\b(?:Full\s+Term|Unexpired|\d+\s*Yr\.?\s*Term|Winner|Elected)\b/giu, ' ')
          .trim();
        const holder = parseNjPersonName(nameChunk);
        if (holder !== null) {
          const k = `${currentMuni.name.toLowerCase()}|${office.officeTitle}|${office.seat ?? ''}|${nameKey(holder.first, holder.last) ?? holder.full}`;
          if (!seen.has(k)) {
            seen.add(k);
            winners.push({
              municipality: currentMuni.name,
              unitKind: currentMuni.kind,
              officeTitle: office.officeTitle,
              seat: office.seat,
              holder,
              party,
              electionDate,
              termEnd,
              sourceUrl: options.sourceUrl,
            });
          }
        }
        continue;
      }
    }

    if (SECTION_ROLE_HEADING_RE.test(scrubbed)) {
      const office = classifyNjMunicipalOffice(scrubbed, currentMuni.kind);
      currentOffice = office ? { officeTitle: office.officeTitle, seat: office.seat } : null;
      continue;
    }

    if (currentOffice !== null) {
      const party = extractNjParty(scrubbed);
      const termEnd =
        extractNjTermEnd(scrubbed) ??
        (currentOffice.officeTitle === 'Mayor' ? '2030-12-31' : '2029-12-31');
      const nameChunk = scrubbed
        .replace(TERM_RANGE_RE, ' ')
        .replace(TERM_YEAR_RE, ' ')
        .replace(/\((?:D|R|I|NP|U|Dem|Rep|Democratic|Republican|Independent|Nonpartisan)\)/giu, ' ')
        .replace(/\b(?:DEM|REP|IND|NON|NOP|D|R)\b(?=\s|$)/gu, ' ')
        .replace(/\b(?:Full\s+Term|Unexpired|\d+\s*Yr\.?\s*Term|Winner|Elected)\b/giu, ' ')
        .trim();
      const holder = parseNjPersonName(nameChunk);
      if (holder !== null) {
        const k = `${currentMuni.name.toLowerCase()}|${currentOffice.officeTitle}|${currentOffice.seat ?? ''}|${nameKey(holder.first, holder.last) ?? holder.full}`;
        if (!seen.has(k)) {
          seen.add(k);
          winners.push({
            municipality: currentMuni.name,
            unitKind: currentMuni.kind,
            officeTitle: currentOffice.officeTitle,
            seat: currentOffice.seat,
            holder,
            party,
            electionDate,
            termEnd,
            sourceUrl: options.sourceUrl,
          });
        }
      }
    }
  }

  return { accepted: true, rejectionReason: null, winners };
}

// ---------------------------------------------------------------------------
// 4. Bergen County 4-column side-by-side PDF splitter
// ---------------------------------------------------------------------------

/**
 * Splits one Bergen County directory PDF page (70 towns printed 4 side-by-side) into four
 * ordered vertical column text line lists by item X-coordinate so adjacent towns never interleave.
 */
export function splitBergenFourColumnPage(
  pageLines: readonly PdfLine[],
  columnBoundaries: readonly [number, number, number] = [195, 385, 575],
): readonly string[] {
  const [b1, b2, b3] = columnBoundaries;
  const cols: [PdfItem[], PdfItem[], PdfItem[], PdfItem[]] = [[], [], [], []];

  for (const line of pageLines) {
    for (const item of line) {
      if (item.str.trim() === '') continue;
      const idx = item.x < b1 ? 0 : item.x < b2 ? 1 : item.x < b3 ? 2 : 3;
      cols[idx].push(item);
    }
  }

  const orderedLines: string[] = [];
  for (const colItems of cols) {
    if (colItems.length === 0) continue;
    const sorted = [...colItems].sort((a, b) => b.y - a.y || a.x - b.x);
    let currentY: number | null = null;
    let bucket: PdfItem[] = [];
    const flush = (): void => {
      if (bucket.length === 0) return;
      const joined = words(
        [...bucket]
          .sort((a, b) => a.x - b.x)
          .map((i) => i.str)
          .join(' '),
      );
      if (joined !== '') orderedLines.push(joined);
      bucket = [];
    };
    for (const item of sorted) {
      if (currentY === null || Math.abs(item.y - currentY) <= 3.5) {
        currentY ??= item.y;
        bucket.push(item);
      } else {
        flush();
        currentY = item.y;
        bucket.push(item);
      }
    }
    flush();
  }
  return orderedLines;
}

/** Parses Bergen County's 4-column side-by-side PDF pages into clean `DirectoryRow` records. */
export function parseBergenFourColumnPages(
  pages: readonly (readonly PdfLine[])[],
  ctx: NjCountyParseContext,
  columnBoundaries?: readonly [number, number, number],
): readonly DirectoryRow[] {
  const allLines: string[] = [];
  for (const page of pages) {
    allLines.push(...splitBergenFourColumnPage(page, columnBoundaries));
  }
  return parseNjCountyDirectoryLines(allLines, ctx);
}

// ---------------------------------------------------------------------------
// 5. Outgoing-term reconciliation rule shared across Ocean, Cape May, Gloucester, Bergen
// ---------------------------------------------------------------------------

/**
 * Applies the New Jersey county roster + November winners reconciliation rule:
 * - Any sitting member whose `termEnd` ends in `outgoingYear` (e.g. 2026) leaves;
 * - Certified/official winners for that municipality take their place;
 * - If a municipality's winner count differs from its outgoing count (when winners are provided),
 *   that municipality is held (`heldMunicipalities`) so no partial or over-seated board is emitted.
 */
export function reconcileNjCountyWithWinners(input: {
  readonly rosterRows: readonly DirectoryRow[];
  readonly winners: readonly NjOfficialWinner[];
  readonly outgoingYear: number;
  readonly ctx: NjCountyParseContext;
}): NjReconciliationResult {
  const { rosterRows, winners, outgoingYear, ctx } = input;
  const byMuni = new Map<string, DirectoryRow[]>();
  for (const row of rosterRows) {
    const key = `${row.unit.name.toLowerCase()}|${row.unit.kind ?? ''}`;
    const list = byMuni.get(key) ?? [];
    list.push(row);
    byMuni.set(key, list);
  }

  const winnersByMuni = new Map<string, NjOfficialWinner[]>();
  for (const winner of winners) {
    const key = `${winner.municipality.toLowerCase()}|${winner.unitKind}`;
    const list = winnersByMuni.get(key) ?? [];
    list.push(winner);
    winnersByMuni.set(key, list);
  }

  const out: DirectoryRow[] = [];
  const seen = new Set<string>();
  const heldMunicipalities: string[] = [];
  let keptContinuingCount = 0;
  let replacedOutgoingCount = 0;

  for (const [muniKey, muniRows] of byMuni.entries()) {
    const continuing: DirectoryRow[] = [];
    const outgoing: DirectoryRow[] = [];
    for (const row of muniRows) {
      const endYear = row.termEnd !== null ? Number(row.termEnd.slice(0, 4)) : null;
      if (endYear !== null && endYear <= outgoingYear) {
        outgoing.push(row);
      } else {
        continuing.push(row);
      }
    }

    const muniWinners = winnersByMuni.get(muniKey) ?? [];
    // If outgoing seats exist and winners were supplied for this reconciliation, require exact count match.
    if (winners.length > 0 && outgoing.length !== muniWinners.length) {
      const displayMuni = muniRows[0]?.unit.name ?? muniKey;
      heldMunicipalities.push(displayMuni);
      continue;
    }

    for (const row of continuing) {
      out.push(row);
      keptContinuingCount += 1;
    }
    for (const winner of muniWinners) {
      pushNjRow(out, seen, ctx, {
        municipality: winner.municipality,
        unitKind: winner.unitKind,
        officeTitle: winner.officeTitle,
        bodyName: winner.officeTitle === 'Mayor' ? null : winner.officeTitle,
        seat: winner.seat,
        holder: winner.holder,
        party: winner.party,
        termEnd: winner.termEnd,
        asOf: winner.electionDate,
        sourceUrl: winner.sourceUrl,
      });
      replacedOutgoingCount += 1;
    }
  }

  return {
    rows: out,
    keptContinuingCount,
    replacedOutgoingCount,
    heldMunicipalities: heldMunicipalities.sort(),
  };
}

// ---------------------------------------------------------------------------
// Networked dispatcher invoked by `county-local-directories.ts`
// ---------------------------------------------------------------------------

/** Reads one of the five configured New Jersey county elected-officials directories. */
export function readNjCountyDirectory(
  _ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  // Deferred until town-heading parsers are verified against each county's multi-town layout.
  return Promise.resolve({ kind: 'deferred', directory: entry.directory });
}

/** Networked reader implementation for New Jersey county directories (gated behind `readNjCountyDirectory`). */
export async function readNjCountyDirectoryLive(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const directUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, directUrl, entry.state, entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  const parseCtx: NjCountyParseContext = {
    directory: entry.directory,
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn,
    asOf: entry.edition_date,
  };

  if (entry.directory === 'nj-union-local-directory') {
    const html = fetched.bytes.toString('utf8');
    const rows = parseUnionCountyOfficialsHtml(html, parseCtx);
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const pages = await pdfPageLines(fetched.bytes);

  if (entry.directory === 'nj-bergen-local-directory') {
    const rows = parseBergenFourColumnPages(pages, parseCtx);
    // Drop outgoing 2026 terms so only continuing members remain until certified winners join.
    const reconciled = reconcileNjCountyWithWinners({
      rosterRows: rows,
      winners: [],
      outgoingYear: 2026,
      ctx: parseCtx,
    });
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, reconciled.rows, 1, []);
  }

  const lines = pages.flatMap((page) =>
    page.map((line) => words(line.map((item) => item.str).join(' '))),
  );
  const rosterRows = parseNjCountyDirectoryLines(lines, parseCtx);

  if (entry.directory === 'nj-ocean-local-directory') {
    const winnersFetch = await streamTransient(
      ctx,
      OCEAN_OFFICIAL_WINNERS_URL,
      entry.state,
      entry.max_bytes ?? undefined,
    );
    if (winnersFetch.kind === 'ok' && isPdfBytes(winnersFetch.bytes)) {
      const winnerPages = await pdfPageLines(winnersFetch.bytes);
      const winnerLines = winnerPages.flatMap((page) =>
        page.map((line) => words(line.map((item) => item.str).join(' '))),
      );
      const parsedWinners = parseOceanOfficialWinnersLines(winnerLines, {
        sourceUrl: winnersFetch.finalUrl,
        electionDate: '2026-11-03',
      });
      if (parsedWinners.accepted && parsedWinners.winners.length > 0) {
        const reconciled = reconcileNjCountyWithWinners({
          rosterRows,
          winners: parsedWinners.winners,
          outgoingYear: 2026,
          ctx: parseCtx,
        });
        return finalizeDirectoryRead(entry.directory, fetched.finalUrl, reconciled.rows, 2, []);
      }
    }
    const continuingOnly = reconcileNjCountyWithWinners({
      rosterRows,
      winners: [],
      outgoingYear: 2026,
      ctx: parseCtx,
    });
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, continuingOnly.rows, 1, []);
  }

  // Cape May and Gloucester: emit continuing (2027+) members so Nov 2026 Clarity winners fill outgoing seats.
  const reconciled = reconcileNjCountyWithWinners({
    rosterRows,
    winners: [],
    outgoingYear: 2026,
    ctx: parseCtx,
  });
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, reconciled.rows, 1, []);
}
