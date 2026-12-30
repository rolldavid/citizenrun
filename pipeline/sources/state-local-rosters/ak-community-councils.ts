// Anchorage Community Councils Contact List PDF reader (Federation of Community Councils /
// Municipality of Anchorage).
//
// Reads the multi-page text PDF listing Anchorage's advisory community councils and their
// elected officers, strictly excluding Federation of Community Councils (FCC) delegates and
// alternates (66+ rows in the PDF), umbrella federation staff/liaisons, committee chairs, and
// vacant lines. Drops all personal contact columns (email, phone, mailing address, city, zip)
// immediately at parse time so zero PII ever enters output rows or quotes.
import { extractPdfLines } from '../../crawlers/text-pdf.ts';
import { NonCensusUnitEntrySchema, type NonCensusUnitEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const AK_COMMUNITY_COUNCILS_URL =
  'https://communitycouncils.org/download/community-council-contact-list/?wpdmdl=10140';

/** Minimum number of Anchorage community councils expected from a healthy contact list PDF. */
export const AK_CC_MIN_EXPECTED_COUNCILS = 30;

const PDF_MAX_BYTES = 10_000_000;

export const AK_COMMUNITY_COUNCILS: DirectorySource = {
  key: 'ak-anchorage-community-councils',
  state: 'AK',
  name: 'Anchorage Community Councils Contact List',
  publisher: 'Federation of Community Councils (Municipality of Anchorage)',
  url: AK_COMMUNITY_COUNCILS_URL,
  hosts: ['communitycouncils.org', 'fcc-backups-communitycouncils-org.s3.amazonaws.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'selection',
    'electionMonth',
    'bodyPage',
    'asOf',
  ],
  notes:
    'Reads elected community council officers and election months from the Federation of Community Councils contact list PDF. Strictly excludes FCC delegate/alternate rows, umbrella federation staff, committee chairs, and vacant rows, and drops all email, phone, and mailing address columns at parse time.',
};

const MONTH_INDEX: Readonly<Record<string, number>> = Object.freeze({
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
});

/** Umbrella federation table at the end of the PDF — not a neighborhood community council. */
const UMBRELLA_FEDERATION_RE = /^FEDERATION OF COMMUNITY COUNCILS$/iu;

/** Matches FCC delegate and alternate rows (including the source typo "FCC Alternare"). */
const DELEGATE_ROLE_RE = /^(?:fcc\b|.*?\b(?:delegate|alternat\w*|alternar\w*)\b)/iu;

/** Non-officer or non-elected roles that must be excluded even when a person is named. */
const EXCLUDED_ROLE_RE =
  /^(?:past\s+president|coalition\s+liaison|executive\s+director|office\s+administrat\w*|committee\b|land\s+use|parks\b|rec\/cemetery|fire\b|housing\b|police,\s*roads|& utilities|department\b)/iu;

/** Vacant or placeholder names to skip. */
const VACANT_NAME_RE = /^(?:vacant|open|tbd|none|n\/a|pending|unknown)$/iu;

/** Canonical officer role prefixes (longest first for splitting merged position+name cells). */
const MERGED_OFFICER_PREFIXES: readonly (readonly [RegExp, string])[] = [
  [/^Secretary\s*\/\s*Treasur(?:er|e)\s+(.+)$/iu, 'Secretary/Treasurer'],
  [/^Supervisor\s*\/\s*Co-Chair\s+(.+)$/iu, 'Supervisor / Co-Chair'],
  [/^Member[-\s]+At[-\s]+Large\s+(.+)$/iu, 'Member-At-Large'],
  [/^Vice\s+President\s+(.+)$/iu, 'Vice President'],
  [/^Vice\s+Chair\s+(.+)$/iu, 'Vice Chair'],
  [/^Board\s+Member\s+(.+)$/iu, 'Board Member'],
  [/^Sgt[-\s]+At[-\s]+Arms\s+(.+)$/iu, 'Sgt-At-Arms'],
  [/^Co-Chair\s+(.+)$/iu, 'Co-Chair'],
  [/^Parli?amentarian\s+(.+)$/iu, 'Parliamentarian'],
  [/^President\s+(.+)$/iu, 'President'],
  [/^Chair\s+(.+)$/iu, 'Chair'],
  [/^Secretary\s+(.+)$/iu, 'Secretary'],
  [/^Treasurer\s+(.+)$/iu, 'Treasurer'],
  [/^Supervisor\s+(.+)$/iu, 'Supervisor'],
  [/^Auditor\s+(.+)$/iu, 'Auditor'],
  [/^Registrar\s+(.+)$/iu, 'Registrar'],
];

/** Exact normalized elected officer roles accepted by the parser. */
const ALLOWED_OFFICER_ROLES: ReadonlyMap<string, string> = new Map([
  ['chair', 'Chair'],
  ['co-chair', 'Co-Chair'],
  ['vice chair', 'Vice Chair'],
  ['president', 'President'],
  ['vice president', 'Vice President'],
  ['secretary', 'Secretary'],
  ['treasurer', 'Treasurer'],
  ['secretary/treasurer', 'Secretary/Treasurer'],
  ['secretary/treasure', 'Secretary/Treasurer'],
  ['member-at-large', 'Member-At-Large'],
  ['member at-large', 'Member-At-Large'],
  ['member at large', 'Member-At-Large'],
  ['board member', 'Board Member'],
  ['supervisor', 'Supervisor'],
  ['supervisor / co-chair', 'Supervisor / Co-Chair'],
  ['sgt-at-arms', 'Sgt-At-Arms'],
  ['parliamentarian', 'Parliamentarian'],
  ['parlimentarian', 'Parliamentarian'],
  ['auditor', 'Auditor'],
  ['registrar', 'Registrar'],
]);

const CONTACT_CELL_RE =
  /@|\b\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}\b|\bp\.?\s*o\.?\s*box\b|\b995\d{2}\b|\b\d{3,5}\s+[A-Za-z]/iu;

const SMALL_WORDS = new Set(['of', 'and', 'the', 'at', 'in']);

export type AkCouncilSummary = {
  readonly name: string;
  readonly slug: string;
  readonly electionMonth: number | null;
  readonly bodyPage: string | null;
  readonly officerCount: number;
};

export type AkCommunityCouncilsParseResult = {
  readonly asOf: string | null;
  readonly councils: readonly AkCouncilSummary[];
  readonly rows: readonly DirectoryRow[];
  readonly excludedDelegates: number;
  readonly excludedNonOfficers: number;
  readonly vacantSkipped: number;
  readonly umbrellaExcluded: boolean;
  readonly unread: readonly string[];
};

/** Converts an ALL-CAPS council heading (`ABBOTT LOOP`, `HUFFMAN/O'MALLEY`) to clean title case. */
export function formatAkCouncilName(raw: string): string {
  const cleaned = words(raw);
  if (/^UMED\s*\/\s*TUDOR$/iu.test(cleaned)) return 'UMED / Tudor';
  return cleaned
    .split(' ')
    .map((word, idx) =>
      word
        .split('/')
        .map((seg) =>
          seg
            .split("'")
            .map((part, pIdx) => {
              const lower = part.toLowerCase();
              if (idx > 0 && pIdx === 0 && SMALL_WORDS.has(lower)) return lower;
              return lower === '' ? '' : lower.charAt(0).toUpperCase() + lower.slice(1);
            })
            .join("'"),
        )
        .join('/'),
    )
    .join(' ');
}

/** Deterministic slug for an Anchorage community council name. */
export function akCouncilSlug(name: string): string {
  return formatAkCouncilName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/** Stable namespaced unit key for `data/added-units.yaml` (`ak-anchorage-cc:<slug>`). */
export function akCcUnitKey(slug: string): string {
  return `ak-anchorage-cc:${slug}`;
}

/** Canonical full name for an Anchorage community council. */
export function akCouncilFullName(name: string): string {
  const formatted = formatAkCouncilName(name);
  if (/(?:community council|board of supervisors)$/iu.test(formatted)) {
    return formatted;
  }
  return `${formatted} Community Council`;
}

/** Converts an Anchorage community council into a validated `data/added-units.yaml` entry. */
export function akCcNonCensusUnitEntry(
  council: { readonly name: string; readonly slug?: string; readonly sourceUrl?: string },
  opts: { readonly verifiedOn?: string; readonly parent?: string } = {},
): NonCensusUnitEntry {
  const slug = council.slug ?? akCouncilSlug(council.name);
  const fullName = akCouncilFullName(council.name);
  return NonCensusUnitEntrySchema.parse({
    key: akCcUnitKey(slug),
    name: fullName,
    kind: 'special_district',
    state: 'AK',
    parent: opts.parent ?? 'state:AK',
    source_url: council.sourceUrl ?? AK_COMMUNITY_COUNCILS_URL,
    class: 'community-council-advisory',
    ...(opts.verifiedOn !== undefined ? { verified_on: opts.verifiedOn } : {}),
    notes: 'Advisory community council in the Municipality of Anchorage.',
  });
}

function parseUsDate(line: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(line.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseElectionMonth(line: string): number | null {
  const m =
    /Elections\s+are\s+in\s+(January|February|March|April|May|June|July|August|September|October|November|December)\b/iu.exec(
      line,
    );
  if (!m?.[1]) return null;
  return MONTH_INDEX[m[1].toLowerCase()] ?? null;
}

function isCouncilHeading(line: string): boolean {
  if (line.includes('\t')) return false;
  if (line.length < 4 || line.length > 60) return false;
  if (/^\d/u.test(line) || /Elections are/iu.test(line)) return false;
  if (/^Board Position/iu.test(line)) return false;
  if (/^(?:VACANT|NONE|FIRE|CHAIR)$/iu.test(line)) return false;
  // Must be all uppercase letters/spaces/punctuation (no lowercase letters).
  if (/[a-z]/u.test(line)) return false;
  return /^[A-Z][A-Z0-9\s/'&-]+$/u.test(line);
}

/** Strips any trailing email, phone, or redacted markers that merged into a name cell. */
function stripContactSuffix(raw: string): string {
  return words(
    raw
      .replace(/\s+[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}.*$/u, '')
      .replace(/\s+\(?\d{3}\)?[-.\s]*\d{3}[-.\s]*\d{4}.*$/u, '')
      .replace(/\s+\[redacted-[^\]]+\].*$/iu, ''),
  );
}

function splitRoleAndName(
  col0: string,
  col1: string | undefined,
): { readonly role: string; readonly name: string } | null {
  const c0 = words(col0);
  const c1 = col1 !== undefined ? stripContactSuffix(col1) : '';

  if (c0 === '' || CONTACT_CELL_RE.test(c0) || /^\[redacted-/iu.test(c0)) {
    return null;
  }

  // Exact role in column 0 with name in column 1.
  const exactRole = ALLOWED_OFFICER_ROLES.get(c0.toLowerCase());
  if (exactRole !== undefined) {
    return { role: exactRole, name: c1 };
  }

  // Merged role + name in column 0 (e.g. "Member-At-Large Dave Gardner", "Secretary/Treasure Val Jokela").
  for (const [pattern, canonicalRole] of MERGED_OFFICER_PREFIXES) {
    const m = pattern.exec(c0);
    if (m?.[1] !== undefined) {
      return { role: canonicalRole, name: stripContactSuffix(m[1]) };
    }
  }

  return null;
}

/**
 * Parses extracted text (`extractPdfLines`) from the Anchorage Federation of Community Councils
 * Contact List PDF. Strictly keeps only elected council officers, excludes FCC delegates and
 * alternates, excludes the umbrella FCC table, and drops all contact PII at parse time.
 */
export function parseAkCommunityCouncilsPdf(
  text: string,
  meta: { readonly sourceUrl: string; readonly readOn: string },
): AkCommunityCouncilsParseResult {
  const rawLines = text
    .split(/\f|\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');

  let asOf: string | null = null;
  const rows: DirectoryRow[] = [];
  const councils: AkCouncilSummary[] = [];
  const unread: string[] = [];

  let excludedDelegates = 0;
  let excludedNonOfficers = 0;
  let vacantSkipped = 0;
  let umbrellaExcluded = false;

  let currentHeading: string | null = null;
  let currentElectionMonth: number | null = null;
  let currentBodyPage: string | null = null;
  let inTable = false;
  let isUmbrella = false;
  let currentOfficerCount = 0;
  const seenKeys = new Set<string>();

  const flushCouncil = () => {
    if (currentHeading === null || isUmbrella) return;
    const formatted = formatAkCouncilName(currentHeading);
    councils.push({
      name: akCouncilFullName(formatted),
      slug: akCouncilSlug(formatted),
      electionMonth: currentElectionMonth,
      bodyPage: currentBodyPage,
      officerCount: currentOfficerCount,
    });
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line === undefined) continue;

    // Page header & document date.
    if (/^Community Councils Contact List\t\d+$/iu.test(line)) {
      inTable = false;
      continue;
    }
    const parsedDate = parseUsDate(line);
    if (parsedDate !== null) {
      asOf ??= parsedDate;
      inTable = false;
      continue;
    }

    // Council heading (all-caps line like ABBOTT LOOP, GIRDWOOD BOARD OF SUPERVISORS, etc.).
    if (isCouncilHeading(line)) {
      flushCouncil();
      currentHeading = line;
      currentElectionMonth = null;
      currentBodyPage = null;
      currentOfficerCount = 0;
      inTable = false;
      isUmbrella = UMBRELLA_FEDERATION_RE.test(line);
      if (isUmbrella) umbrellaExcluded = true;
      continue;
    }

    // Meeting schedule / election month / optional website line before the table header.
    if (!inTable) {
      const month = parseElectionMonth(line);
      if (month !== null) currentElectionMonth = month;
      const urlMatch = /\bhttps?:\/\/[^\s\t]+/iu.exec(line);
      if (urlMatch?.[0] !== undefined) {
        currentBodyPage = officialUrl(urlMatch[0]);
      }
      if (/^Board Position\tName\b/iu.test(line)) {
        inTable = true;
      }
      continue;
    }

    if (currentHeading === null || isUmbrella) continue;

    // Handle Girdwood wrapped role lines:
    //   `Supervisor / Co-` (or `Supervisor / Co-\tHousing &`)
    //   `Jennifer Wingard\t...`
    //   `Chair\t...`
    const cols = line.split('\t');
    const c0 = words(cols[0] ?? '');

    if (/^Supervisor\s*\/\s*Co-$/iu.test(c0)) {
      const nextLine = rawLines[i + 1] ?? '';
      const nextCols = nextLine.split('\t');
      const wrappedName = stripContactSuffix(nextCols[0] ?? '');
      const afterLine = rawLines[i + 2] ?? '';
      if (/^Chair\b/iu.test(words(afterLine.split('\t')[0] ?? '')) && wrappedName !== '') {
        const holder = holderName(wrappedName);
        if (holder !== null) {
          const fullCouncil = akCouncilFullName(currentHeading);
          const dedupeKey = `${fullCouncil}|Supervisor / Co-Chair|${holder.full.toLowerCase()}`;
          if (!seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            currentOfficerCount += 1;
            rows.push(
              directoryRow({
                directory: AK_COMMUNITY_COUNCILS.key,
                unit: {
                  state: 'AK',
                  name: fullCouncil,
                  kind: 'special_district',
                  county: null,
                  key: akCcUnitKey(akCouncilSlug(currentHeading)),
                },
                officeTitle: 'Community Council Officer (Advisory)',
                bodyName: `${fullCouncil} (Advisory)`,
                holder,
                role: 'Supervisor / Co-Chair',
                selection: 'elected',
                electionMonth: currentElectionMonth,
                bodyPage: currentBodyPage,
                sourceUrl: meta.sourceUrl,
                quote: words(`${fullCouncil} | Supervisor / Co-Chair | ${holder.full}`),
                readOn: meta.readOn,
                asOf,
              }),
            );
          }
        }
        i += 2;
        continue;
      }
    }

    // Drop pure contact/address lines (e.g., general council email/address row).
    if (c0 === '' || CONTACT_CELL_RE.test(c0) || /^\[redacted-/iu.test(c0)) {
      continue;
    }

    // Strictly exclude FCC Delegates and Alternates (including typos like "FCC Alternare").
    if (DELEGATE_ROLE_RE.test(c0)) {
      excludedDelegates += 1;
      continue;
    }

    // Strictly exclude non-officer roles (staff, committee labels, liaisons, past presidents).
    if (EXCLUDED_ROLE_RE.test(c0)) {
      excludedNonOfficers += 1;
      continue;
    }

    const split = splitRoleAndName(c0, cols[1]);
    if (split === null) {
      // Skip known continuation lines from multi-line FCC Alternate entries or committee text.
      if (/^(?:Camp|Department|Rec\/Cemetery|& Utilities)$/iu.test(c0)) continue;
      if (c0.includes(' / ')) {
        continue;
      }
      excludedNonOfficers += 1;
      continue;
    }

    if (split.name === '' || VACANT_NAME_RE.test(split.name)) {
      vacantSkipped += 1;
      continue;
    }

    const holder = holderName(split.name);
    if (holder === null) {
      unread.push(`${formatAkCouncilName(currentHeading)} | ${split.role} | ${split.name}`);
      continue;
    }

    const fullCouncil = akCouncilFullName(currentHeading);
    const dedupeKey = `${fullCouncil}|${split.role}|${holder.full.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    currentOfficerCount += 1;
    rows.push(
      directoryRow({
        directory: AK_COMMUNITY_COUNCILS.key,
        unit: {
          state: 'AK',
          name: fullCouncil,
          kind: 'special_district',
          county: null,
          key: akCcUnitKey(akCouncilSlug(currentHeading)),
        },
        officeTitle: 'Community Council Officer (Advisory)',
        bodyName: `${fullCouncil} (Advisory)`,
        holder,
        role: split.role,
        selection: 'elected',
        electionMonth: currentElectionMonth,
        bodyPage: currentBodyPage,
        sourceUrl: meta.sourceUrl,
        quote: words(`${fullCouncil} | ${split.role} | ${holder.full}`),
        readOn: meta.readOn,
        asOf,
      }),
    );
  }
  flushCouncil();

  const cleaned = cleanRows(rows);
  return {
    asOf,
    councils,
    rows: cleaned.rows,
    excludedDelegates,
    excludedNonOfficers,
    vacantSkipped,
    umbrellaExcluded,
    unread,
  };
}

export type AkCcPdfLineReader = (bytes: Uint8Array) => Promise<string>;
const defaultPdfLines: AkCcPdfLineReader = async (bytes) => (await extractPdfLines(bytes)).text;

function preserveOrFail(
  fallback: DirectoryRead,
  lastGood: readonly DirectoryRow[] | null | undefined,
): DirectoryRead {
  if (lastGood !== null && lastGood !== undefined && lastGood.length > 0) {
    return {
      kind: 'ok',
      directory: AK_COMMUNITY_COUNCILS.key,
      rows: lastGood,
      counts: countsOf(lastGood, 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  return fallback;
}

async function streamAkTransientBytes(
  ctx: RunContext,
  url: string,
): Promise<{ readonly kind: 'ok'; readonly bytes: Uint8Array } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      maxBytes: PDF_MAX_BYTES,
      state: 'AK',
      transientStream: true,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return failureOf(url, result);
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  return { kind: 'ok', bytes: Buffer.concat(chunks) };
}

/**
 * Streams and parses the Anchorage Community Councils Contact List PDF strictly in memory
 * (`transientStream: true`) so private officer phones, emails, and home addresses are never
 * written to storage, enforcing the minimum council floor and preserving `deps.lastGood` on
 * fetch failure or format regression.
 */
export async function readAkCommunityCouncils(
  ctx: RunContext,
  deps: {
    readonly pdfLines?: AkCcPdfLineReader;
    readonly lastGood?: readonly DirectoryRow[] | null;
    readonly minCouncils?: number;
  } = {},
): Promise<DirectoryRead> {
  const directory = AK_COMMUNITY_COUNCILS.key;
  const readLines = deps.pdfLines ?? defaultPdfLines;
  const minCouncils = deps.minCouncils ?? AK_CC_MIN_EXPECTED_COUNCILS;

  const file = await streamAkTransientBytes(ctx, AK_COMMUNITY_COUNCILS_URL);
  if (file.kind !== 'ok') {
    return preserveOrFail(readFailure(directory, file), deps.lastGood);
  }

  let text: string;
  try {
    text = await readLines(file.bytes);
  } catch {
    return preserveOrFail(
      { kind: 'format', directory, url: AK_COMMUNITY_COUNCILS_URL },
      deps.lastGood,
    );
  }

  const parsed = parseAkCommunityCouncilsPdf(text, {
    sourceUrl: AK_COMMUNITY_COUNCILS_URL,
    readOn: ctx.today,
  });

  if (parsed.councils.length < minCouncils || parsed.rows.length === 0) {
    return preserveOrFail(
      { kind: 'format', directory, url: AK_COMMUNITY_COUNCILS_URL },
      deps.lastGood,
    );
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
