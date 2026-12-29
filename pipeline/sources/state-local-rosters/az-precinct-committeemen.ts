// Precinct committeemen of eight Arizona counties for the October 1, 2026 to October 1, 2028
// term (A.R.S. §§ 16-410, 16-821, 16-822):
//   1. Maricopa County (Board of Supervisors cancellation exhibits: DEM, REP, LBT)
//   2. Pima County (Board of Supervisors Matter 21233 cancellation exhibit)
//   3. Pinal County (Board of Supervisors Resolution No. 052726-ED)
//   4. Cochise County (Elections Department 2026-2028 Precinct Committeemen list)
//   5. Yuma County (Board of Supervisors May 4, 2026 Attachment A)
//   6. Gila County (Board of Supervisors June 2, 2026 Order, Attachment A)
//   7. La Paz County (2026-2028 Elected/Appointed Precinct Committeemen Exhibit A)
//   8. Greenlee County (Democratic and Republican Precinct Committeemen rosters)
//
// Under A.R.S. § 16-822(B) and § 16-410, unopposed filers appointed when a precinct election is
// cancelled are deemed elected precinct committeemen and serve until October 1, 2028 (§ 16-822(F)).
//
// Guards:
// - Party posts only (`unit.kind: null`, excluded from `isPublicPartyReader`).
// - Never emits 2020 VTD precinct keys (`tiger:vtd:`); preserves each county's current precinct
//   label/code so Maricopa and Pima match once the current precinct map is loaded, while the other
//   six counties stay stored until their maps arrive.
// - Cochise running header trap: every page of the Cochise PDF repeats "Democratic" in the top
//   running header even though the party switches on pages 8 (Libertarian) and 10 (Republican).
//   Party transitions are read from body headings or sequential 1..55 section resets, never blindly
//   from the running header.
// - Zero PII: every county document is streamed strictly in memory (`transientStream: true`),
//   address/city/ZIP/phone/email columns are stripped by PDF geometry before line assembly, and
//   quotes hold only document label, party, precinct, and name.
// - Opens only the direct official county document URLs (never meeting-vendor API endpoints).
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, groupPdfLines } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  FetchFailure,
  HolderName,
} from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'az-maricopa-precinct-committeemen',
  'az-pima-precinct-committeemen',
  'az-pinal-precinct-committeemen',
  'az-cochise-precinct-committeemen',
  'az-yuma-precinct-committeemen',
  'az-gila-precinct-committeemen',
  'az-la-paz-precinct-committeemen',
  'az-greenlee-precinct-committeemen',
] as const;

export type AzPrecinctCommitteemenKey = (typeof SOURCE_IDS)[number];

export type AzPartyCode = 'democratic' | 'republican' | 'libertarian' | 'green';

export const AZ_PRECINCT_TERM_START = '2026-10-01';
export const AZ_PRECINCT_TERM_END = '2028-10-01';
export const AZ_PRECINCT_PERIOD_START = '2026-05-01';
export const AZ_PRECINCT_PERIOD_END = '2028-10-01';

const SEP = ' … ';
const MAX_PDF_BYTES = 15_000_000;
const MAX_HTML_BYTES = 1_500_000;

export const MARICOPA_DEM_URL =
  'https://mccobagenda.databankcloud.com/AgendaOnline/Documents/DownloadFileBytes/2026%20DEM%20PC%20ELECTIONS%20TO%20BE%20CANCELLED.PDF.pdf?documentType=2&meetingId=4667&itemId=268214&publishId=152165&isSection=False&isAttachment=True';
export const MARICOPA_REP_URL =
  'https://mccobagenda.databankcloud.com/AgendaOnline/Documents/DownloadFileBytes/2026%20REP%20PC%20ELECTIONS%20TO%20BE%20CANCELLED.PDF.pdf?documentType=2&meetingId=4667&itemId=268214&publishId=152166&isSection=False&isAttachment=True';
export const MARICOPA_LBT_URL =
  'https://mccobagenda.databankcloud.com/AgendaOnline/Documents/DownloadFileBytes/2026%20LBT%20PC%20ELECTIONS%20TO%20BE%20CANCELLED.PDF.pdf?documentType=2&meetingId=4667&itemId=268214&publishId=152164&isSection=False&isAttachment=True';

export const PIMA_URL =
  'https://legistar.granicus.com/pima/attachments/7cf92bb3-0a3d-45b1-b8e6-838683a0426d.pdf';

export const PINAL_URL =
  'https://public.destinyhosted.com/pinaldocs/2026/BOS/20260527_195/1796_Resolution_No._052726-ED.pdf';

export const COCHISE_URL = 'https://cochise.az.gov/DocumentCenter/View/27764';

export const YUMA_URL =
  'https://public.destinyhosted.com/yumacdocs/2026/BOSREG/20260504_1722/14404_AI_%2314404_Attachment_A.pdf';

export const GILA_ITEM_URL =
  'https://public.destinyhosted.com/44522/agenda/agenda-item.cfm?seq=10110&rev=0';

export const LA_PAZ_URL =
  'https://www.lapaz.gov/DocumentCenter/View/9835/26-28-ELECT-APPOINTED-PCs';

export const GREENLEE_DEM_URL =
  'https://greenlee.az.gov/wp-content/uploads/2026/11/Precinct-Committeemen-Dems.pdf';
export const GREENLEE_REP_URL =
  'https://greenlee.az.gov/wp-content/uploads/2026/11/Precinct-Committeemen-Reps-2026.pdf';

const SHARED_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'termYears',
  'asOf',
] as const;

export const AZ_MARICOPA_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Maricopa County Precinct Committeemen (2026-2028)',
  publisher: 'Maricopa County Board of Supervisors',
  url: MARICOPA_REP_URL,
  hosts: ['mccobagenda.databankcloud.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Direct Board of Supervisors cancellation exhibits (April 22, 2026, Meeting 4667, Item 268214) for Democratic, Republican, and Libertarian precinct committeemen deemed elected under A.R.S. §§ 16-410, 16-822(B) for October 1, 2026 to October 1, 2028. Retains precinct, party, and name only.',
};

export const AZ_PIMA_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'AZ',
  name: 'Pima County Precinct Committeemen (2026-2028)',
  publisher: 'Pima County Board of Supervisors',
  url: PIMA_URL,
  hosts: ['legistar.granicus.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Direct Pima County Board of Supervisors Matter 21233 exhibit (May 12, 2026) listing uncontested precinct committeemen appointed under A.R.S. §§ 16-410, 16-822(B) through October 1, 2028. Streamed in memory; retains precinct, party, and name only.',
};

export const AZ_PINAL_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'AZ',
  name: 'Pinal County Precinct Committeemen (2026-2028)',
  publisher: 'Pinal County Board of Supervisors',
  url: PINAL_URL,
  hosts: ['public.destinyhosted.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Direct Pinal County Board of Supervisors Resolution No. 052726-ED (May 27, 2026) cancelling uncontested July 21, 2026 precinct committeeman elections and appointing filers under A.R.S. §§ 16-410, 16-822(B) through October 1, 2028. Two-column PDF parsed by geometry; retains precinct, party, and name only.',
};

export const AZ_COCHISE_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'AZ',
  name: 'Cochise County Precinct Committeemen (2026-2028)',
  publisher: 'Cochise County Elections Department',
  url: COCHISE_URL,
  hosts: ['cochise.az.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Official Cochise County 2026-2028 Precinct Committeemen list across Democratic, Libertarian, and Republican sections. Ignores the misprinted "Democratic" running header on pages 8-16 by tracking section transitions, and drops City/State/ZIP columns before assembly.',
};

export const AZ_YUMA_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'AZ',
  name: 'Yuma County Precinct Committeemen (2026-2028)',
  publisher: 'Yuma County Board of Supervisors',
  url: YUMA_URL,
  hosts: ['public.destinyhosted.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Direct Yuma County Board of Supervisors Attachment A (May 4, 2026) appointing uncontested Democratic, Libertarian, and Republican precinct committeemen through October 1, 2028. Uses PDF table cell boundaries so vertically centered merged precinct labels map cleanly.',
};

export const AZ_GILA_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'AZ',
  name: 'Gila County Precinct Committeemen (2026-2028)',
  publisher: 'Gila County Board of Supervisors',
  url: GILA_ITEM_URL,
  hosts: ['public.destinyhosted.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Gila County Board of Supervisors June 2, 2026 Order (Item 10110, Attachment A) appointing uncontested precinct committeemen under A.R.S. §§ 16-410, 16-822(B) through October 1, 2028. Retains precinct, party, and name only.',
};

export const AZ_LA_PAZ_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'AZ',
  name: 'La Paz County Precinct Committeemen (2026-2028)',
  publisher: 'La Paz County Elections Department',
  url: LA_PAZ_URL,
  hosts: ['www.lapaz.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS],
  notes:
    'Official La Paz County 2026-2028 Elected/Appointed Precinct Committeemen Exhibit A covering Democratic and Republican precincts through October 1, 2028. Retains precinct, party, and name only.',
};

export const AZ_GREENLEE_PRECINCT_COMMITTEEMEN: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'AZ',
  name: 'Greenlee County Precinct Committeemen (2026-2028)',
  publisher: 'Greenlee County Elections Department',
  url: GREENLEE_DEM_URL,
  hosts: ['greenlee.az.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: [...SHARED_FIELDS, 'role'],
  notes:
    'Official Greenlee County Democratic and Republican 2026-2028 Precinct Committeemen PDFs (A.R.S. § 16-822(B)). Streamed in memory; Address column and Phone # overflow page are stripped before assembly so zero personal contact data is retained.',
};

export const AZ_PRECINCT_COMMITTEEMEN_SOURCES: readonly DirectorySource[] = [
  AZ_MARICOPA_PRECINCT_COMMITTEEMEN,
  AZ_PIMA_PRECINCT_COMMITTEEMEN,
  AZ_PINAL_PRECINCT_COMMITTEEMEN,
  AZ_COCHISE_PRECINCT_COMMITTEEMEN,
  AZ_YUMA_PRECINCT_COMMITTEEMEN,
  AZ_GILA_PRECINCT_COMMITTEEMEN,
  AZ_LA_PAZ_PRECINCT_COMMITTEEMEN,
  AZ_GREENLEE_PRECINCT_COMMITTEEMEN,
] as const;

const AZ_PRECINCT_KEY_SET: ReadonlySet<string> = new Set(SOURCE_IDS);

export function isAzPrecinctCommitteemenKey(directory: string): boolean {
  return AZ_PRECINCT_KEY_SET.has(directory);
}

// ---------------------------------------------------------------------------------------------
// Shared date, party, name, and row helpers

function validIsoDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ts = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 10) === day;
}

export function azPrecinctCommitteemenPeriod(day: string): boolean {
  return validIsoDay(day) && day >= AZ_PRECINCT_PERIOD_START && day < AZ_PRECINCT_PERIOD_END;
}

function partyLabel(party: AzPartyCode): 'Democratic' | 'Republican' | 'Libertarian' | 'Green' {
  switch (party) {
    case 'democratic':
      return 'Democratic';
    case 'republican':
      return 'Republican';
    case 'libertarian':
      return 'Libertarian';
    case 'green':
      return 'Green';
  }
}

export function parseAzPartyCode(raw: string): AzPartyCode | null {
  const cleaned = words(raw).toLowerCase();
  if (/^(?:d|dem|democrat|democratic)$/u.test(cleaned)) return 'democratic';
  if (/^(?:r|rep|republican|gop)$/u.test(cleaned)) return 'republican';
  if (/^(?:l|lib|lbt|libertarian)$/u.test(cleaned)) return 'libertarian';
  if (/^(?:g|grn|green)$/u.test(cleaned)) return 'green';
  return null;
}

function partyFromHeading(text: string): AzPartyCode | null {
  const cleaned = words(text);
  if (/\bdemocrat(?:ic)?\b/iu.test(cleaned)) return 'democratic';
  if (/\brepublican\b/iu.test(cleaned)) return 'republican';
  if (/\blibertarian\b/iu.test(cleaned)) return 'libertarian';
  if (/\bgreen\s+(?:party\s+)?precinct\b/iu.test(cleaned) || /\bgreen\b/iu.test(cleaned)) {
    return 'green';
  }
  return null;
}

function parseUsSlashDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = m[1].padStart(2, '0');
  const day = m[2].padStart(2, '0');
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const iso = `${year}-${month}-${day}`;
  return validIsoDay(iso) ? iso : null;
}

const SUFFIX_TOKEN = /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;
const NON_INCUMBENT_RE =
  /^(?:none|n\/a)$|\b(?:vacan\w*|no\s+candidates?|unfilled|pending|resigned|deceased|not\s+qualified|write[- ]?in|total)\b/iu;
const TRAILING_ROLE_RE =
  /\s+-\s+(Chairman|Chairwoman|Chair|Vice\s+Chair\w*|Secretary|Treasurer)$/iu;

function titleCaseToken(part: string): string {
  if (/^(?:II|III|IV|V|VI)$/u.test(part)) return part;
  if (/^(?:JR|SR)\.?$/iu.test(part)) {
    const base = part.replace(/\.$/u, '');
    return `${base.charAt(0).toUpperCase()}${base.slice(1).toLowerCase()}${part.endsWith('.') ? '.' : ''}`;
  }
  if (/^[A-Z]\.?$/u.test(part)) return part;
  if (/^["(].*[")]$/u.test(part) && part.length >= 3) {
    const inner = part.slice(1, -1);
    return `${part.charAt(0)}${titleCaseWords(inner)}${part.charAt(part.length - 1)}`;
  }
  return part
    .split('-')
    .map((seg) => {
      if (seg === '') return '';
      if (/^[A-Z]'[A-Z]+$/u.test(seg)) {
        const [a = '', b = ''] = seg.split("'");
        return `${a.toUpperCase()}'${b.charAt(0).toUpperCase()}${b.slice(1).toLowerCase()}`;
      }
      const lower = seg.toLowerCase();
      if (/^(?:de|del|della|der|di|du|da|das|dos|el|la|las|le|los|van|von|y)$/u.test(lower)) {
        return lower;
      }
      if (/^mc[a-z]{2,}$/u.test(lower)) {
        return `Mc${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
      }
      return `${seg.charAt(0).toUpperCase()}${seg.slice(1).toLowerCase()}`;
    })
    .join('-');
}

function titleCaseWords(text: string): string {
  return text
    .split(' ')
    .map((word, idx) => {
      const converted = titleCaseToken(word);
      if (idx === 0 && /^[a-z]/u.test(converted)) {
        return `${converted.charAt(0).toUpperCase()}${converted.slice(1)}`;
      }
      return converted;
    })
    .join(' ');
}

function normalizeAzName(
  raw: string,
  opts: { readonly lastFirst: boolean },
): { readonly holder: HolderName; readonly role: string | null } | null {
  let text = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[\u200B-\u200D\uFEFF]/gu, '')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"'),
  );
  if (text === '' || NON_INCUMBENT_RE.test(text) || looksPersonal(text)) return null;

  let role: string | null = null;
  const roleMatch = TRAILING_ROLE_RE.exec(text);
  if (roleMatch?.[1] !== undefined) {
    role = words(roleMatch[1]);
    text = words(text.slice(0, roleMatch.index));
  }

  // Repair mismatched quote pairs around nicknames (e.g. `"JEREMY'` -> `"JEREMY"`).
  text = text.replace(/"\s*([A-Za-z][A-Za-z.'-]*)\s*'/gu, '"$1"');
  text = text.replace(/"\s+([^"]+?)\s*"/gu, '"$1"');
  // Strip stray periods directly after parenthetical nicknames (`(CHRIS).` -> `(CHRIS)`).
  text = text.replace(/\)\./gu, ')');

  if (opts.lastFirst) {
    // Handle single-period typo separating surname and given name (e.g., `Dean. Richard`).
    if (!text.includes(',') && /^[A-Z][a-z]+\.\s+[A-Z][a-z]+$/u.test(text)) {
      text = text.replace('.', ',');
    }
    const commaIdx = text.indexOf(',');
    if (commaIdx !== -1) {
      let last = words(text.slice(0, commaIdx));
      const restRaw = text.slice(commaIdx + 1);
      // Split any remaining comma-separated parts to extract a generational suffix if present.
      const restParts = restRaw
        .split(',')
        .map((p) => words(p))
        .filter((p) => p !== '');
      let suffix: string | null = null;

      const lastTokens = last.split(' ');
      if (lastTokens.length >= 2 && SUFFIX_TOKEN.test(lastTokens.at(-1) ?? '')) {
        suffix = lastTokens.pop() ?? null;
        last = lastTokens.join(' ');
      }

      const firstSegments: string[] = [];
      for (const seg of restParts) {
        if (suffix === null && SUFFIX_TOKEN.test(seg)) {
          suffix = seg;
        } else {
          firstSegments.push(seg);
        }
      }
      let first = words(firstSegments.join(' '));
      const firstTokens = first.split(' ');
      if (
        suffix === null &&
        firstTokens.length >= 2 &&
        SUFFIX_TOKEN.test(firstTokens.at(-1) ?? '')
      ) {
        suffix = firstTokens.pop() ?? null;
        first = firstTokens.join(' ');
      }
      if (first !== '' && last !== '') {
        text = suffix !== null ? `${first} ${last}, ${suffix}` : `${first} ${last}`;
      }
    }
  }

  // Strip multi-word quoted nicknames (e.g. `"La Consejera"`) so `holderName` keeps first/last.
  const withoutMultiNick = words(text.replace(/"[^"]+\s+[^"]+"/gu, ' '));
  if (withoutMultiNick !== text && withoutMultiNick.split(' ').length >= 2) {
    text = withoutMultiNick;
  }

  // Strip standalone ALL-CAPS "NONE" middle-name placeholders (e.g. `FURNISS, NALAN NONE D.`).
  text = words(text.replace(/(?<=\s)NONE(?=\s|$)/gu, ''));

  // Normalize ALL-CAPS roster names to clean title case.
  if (/^[A-Z0-9\s.,'"()-]+$/u.test(text) && /[A-Z]{2}/u.test(text)) {
    text = titleCaseWords(text);
  }

  // Strip trailing periods on multi-letter first/middle words (`Christopher.` -> `Christopher`).
  text = words(
    text
      .split(' ')
      .map((tok) =>
        /^[A-Za-z]{2,}\.$/u.test(tok) && !SUFFIX_TOKEN.test(tok) ? tok.slice(0, -1) : tok,
      )
      .join(' '),
  );

  const holder = holderName(text);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(text, holder) ||
    looksPersonal(holder.full)
  ) {
    return null;
  }
  return { holder, role };
}

function personDedupeKey(holder: HolderName): string {
  const base =
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '');
  const mid = (holder.middle ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');
  const suf = (holder.suffix ?? '').toLowerCase();
  return `${base}|${mid}|${suf}`;
}

function buildPrecinctRow(params: {
  readonly directory: AzPrecinctCommitteemenKey;
  readonly county: string;
  readonly party: AzPartyCode;
  readonly seat: string;
  readonly holder: HolderName;
  readonly role?: string | null | undefined;
  readonly sourceUrl: string;
  readonly docLabel: string;
  readonly asOf: string | null;
  readonly readOn: string;
}): DirectoryRow | null {
  const pLabel = partyLabel(params.party);
  const cleanSeat = words(params.seat);
  if (cleanSeat === '' || looksPersonal(cleanSeat)) return null;
  // Never emit a 2020 VTD district key or personal contact info.
  const row = directoryRow({
    directory: params.directory,
    unit: {
      state: 'AZ',
      kind: null,
      name: `${params.county} County ${pLabel} Party`,
      county: `${params.county} County`,
    },
    officeTitle: 'Precinct Committeeman',
    bodyName: `${params.county} County ${pLabel} Committee`,
    seat: cleanSeat,
    holder: params.holder,
    role: params.role ?? null,
    party: params.party,
    selection: 'elected',
    termStart: AZ_PRECINCT_TERM_START,
    termEnd: AZ_PRECINCT_TERM_END,
    termYears: 2,
    asOf: params.asOf,
    sourceUrl: params.sourceUrl,
    quote: [params.docLabel, pLabel, `Precinct ${cleanSeat}`, params.holder.full].join(SEP),
    readOn: params.readOn,
  });
  return rowCarriesContact(row) ? null : row;
}

function finalizeRead(params: {
  readonly directory: AzPrecinctCommitteemenKey;
  readonly url: string;
  readonly rows: readonly DirectoryRow[];
  readonly documents: number;
  readonly unread: readonly string[];
  readonly minRows?: number | undefined;
}): DirectoryRead {
  const deduped: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const row of params.rows) {
    if (row.holder === null) continue;
    const key = `${row.party ?? ''}|${(row.seat ?? '').toLowerCase()}|${personDedupeKey(row.holder)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  deduped.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const { rows, droppedContact } = cleanRows(deduped);
  const safeUnread = withoutContact(params.unread);
  if (rows.length < (params.minRows ?? 1)) {
    return { kind: 'format', directory: params.directory, url: params.url };
  }
  return {
    kind: 'ok',
    directory: params.directory,
    rows,
    counts: countsOf(rows, params.documents, droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

// ---------------------------------------------------------------------------------------------
// In-memory transient streaming helpers (strict %PDF- verification, zero disk/cache writes)

function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

async function streamBytes(
  ctx: RunContext,
  opts: {
    readonly url: string;
    readonly maxBytes: number;
    readonly allowedHost: string;
  },
): Promise<
  | { readonly kind: 'ok'; readonly finalUrl: string; readonly bytes: Buffer }
  | { readonly kind: 'error'; readonly failure: FetchFailure }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const streamed = await ctx.fetcher.stream(
    {
      url: opts.url,
      class: 'adapter',
      state: 'AZ',
      maxBytes: opts.maxBytes,
      transientStream: true,
      followRedirect: (to) => {
        const parsed = URL.parse(to);
        return parsed?.protocol === 'https:' && parsed.hostname === opts.allowedHost;
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > opts.maxBytes) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return { kind: 'error', failure: failureOf(opts.url, streamed) };
  }
  if (streamed.aborted || streamed.status !== 200) {
    if (streamed.status === 403) {
      return { kind: 'error', failure: { kind: 'refused', url: streamed.finalUrl, status: 403 } };
    }
    return { kind: 'error', failure: { kind: 'fetch_error', url: streamed.finalUrl } };
  }
  return { kind: 'ok', finalUrl: streamed.finalUrl, bytes: Buffer.concat(chunks) };
}

async function streamAzPdf(
  ctx: RunContext,
  url: string,
  allowedHost: string,
): Promise<
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly bytes: Buffer;
      readonly pages: readonly (readonly PdfItem[])[];
    }
  | { readonly kind: 'error'; readonly failure: FetchFailure }
> {
  const raw = await streamBytes(ctx, { url, maxBytes: MAX_PDF_BYTES, allowedHost });
  if (raw.kind !== 'ok') return raw;
  if (!hasPdfSignature(raw.bytes)) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: raw.finalUrl } };
  }
  try {
    const pages = await pdfItems(raw.bytes);
    return { kind: 'ok', finalUrl: raw.finalUrl, bytes: raw.bytes, pages };
  } catch {
    return { kind: 'error', failure: { kind: 'fetch_error', url: raw.finalUrl } };
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Maricopa County (DEM, REP, LBT cancellation exhibits)

export type MaricopaPartyExhibit = {
  readonly party: AzPartyCode;
  readonly sourceUrl: string;
  readonly pages: readonly (readonly PdfItem[])[];
};

const MARICOPA_DOC_LABEL = 'Maricopa County Elections Department 2026 PC Cancellations';

export function parseMaricopaPrecinctCommitteemen(
  exhibits: readonly MaricopaPartyExhibit[],
  day: string,
): DirectoryRead {
  const dir = SOURCE_IDS[0];
  if (!azPrecinctCommitteemenPeriod(day) || exhibits.length === 0) {
    return { kind: 'format', directory: dir, url: MARICOPA_REP_URL };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const exhibit of exhibits) {
    let sawHeader = false;
    const asOf = '2026-04-22';

    for (const page of exhibit.pages) {
      for (const line of groupPdfLines(page, 2)) {
        const joined = words(line.map((i) => i.str).join(' '));
        if (/Maricopa County Elections Department/iu.test(joined)) {
          sawHeader = true;
          continue;
        }
        if (/^\d+\s+of\s+\d+\b/iu.test(joined)) continue;
        if (
          /^(?:Party\s+LD|Primary Election|Pursuant to|candidates listed|\w+\s+Precinct Committeemen Candidates)/iu.test(
            joined,
          )
        ) {
          continue;
        }

        const partyCell = words(
          line
            .filter((i) => i.x < 70)
            .map((i) => i.str)
            .join(' '),
        );
        const parsedParty = parseAzPartyCode(partyCell);
        if (parsedParty === null) continue;

        const precNum = words(
          line
            .filter((i) => i.x >= 120 && i.x < 170)
            .map((i) => i.str)
            .join(' '),
        );
        const precName = words(
          line
            .filter((i) => i.x >= 170 && i.x < 340)
            .map((i) => i.str)
            .join(' '),
        );
        const candName = words(
          line
            .filter((i) => i.x >= 340)
            .map((i) => i.str)
            .join(' '),
        );

        if (!/^\d{1,5}$/u.test(precNum) || precName === '' || candName === '') {
          unread.push(`Maricopa ${partyCell} ${precNum}`);
          continue;
        }
        const normalized = normalizeAzName(candName, { lastFirst: true });
        if (normalized === null) {
          unread.push(`Maricopa ${partyCell} ${precNum} ${precName}`);
          continue;
        }
        const seat = `${precNum.padStart(4, '0')}: ${precName}`;
        const row = buildPrecinctRow({
          directory: dir,
          county: 'Maricopa',
          party: parsedParty,
          seat,
          holder: normalized.holder,
          role: normalized.role,
          sourceUrl: exhibit.sourceUrl,
          docLabel: MARICOPA_DOC_LABEL,
          asOf,
          readOn: day,
        });
        if (row !== null) rows.push(row);
      }
    }

    if (!sawHeader) {
      return { kind: 'format', directory: dir, url: exhibit.sourceUrl };
    }
  }

  return finalizeRead({
    directory: dir,
    url: MARICOPA_REP_URL,
    rows,
    documents: exhibits.length,
    unread,
  });
}

export async function readAzMaricopaPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[0];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: MARICOPA_REP_URL };
  }
  const targets: readonly { readonly party: AzPartyCode; readonly url: string }[] = [
    { party: 'democratic', url: MARICOPA_DEM_URL },
    { party: 'republican', url: MARICOPA_REP_URL },
    { party: 'libertarian', url: MARICOPA_LBT_URL },
  ];
  const exhibits: MaricopaPartyExhibit[] = [];
  for (const target of targets) {
    const fetched = await streamAzPdf(ctx, target.url, 'mccobagenda.databankcloud.com');
    if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
    exhibits.push({
      party: target.party,
      sourceUrl: fetched.finalUrl,
      pages: fetched.pages,
    });
  }
  return parseMaricopaPrecinctCommitteemen(exhibits, ctx.today);
}

// ---------------------------------------------------------------------------------------------
// 2. Pima County (Board of Supervisors Matter 21233 cancellation exhibit)

const PIMA_DOC_LABEL = 'Pima County Board of Supervisors Matter 21233 Exhibit';
const PIMA_FORBIDDEN_HEADER_RE =
  /^(?:(?:residential|mailing|street|home|physical)\s+)?address$|^city$|^state$|^zip(?:\s*code)?$|^phone|^tel|^e-?mail|^voter\s*(?:id|#)/iu;

type PimaColumnLayout = {
  readonly precMinX: number;
  readonly precMaxX: number;
  readonly partyMinX: number | null;
  readonly partyMaxX: number | null;
  readonly lastMinX: number | null;
  readonly lastMaxX: number | null;
  readonly firstMinX: number | null;
  readonly firstMaxX: number | null;
  readonly middleMinX: number | null;
  readonly middleMaxX: number | null;
  readonly nameMinX: number | null;
  readonly nameMaxX: number | null;
  readonly forbiddenX: number;
};

function detectPimaColumns(line: readonly PdfItem[]): PimaColumnLayout | null {
  const cols: { readonly x: number; readonly text: string }[] = [];
  for (const item of line) {
    const text = words(item.str);
    if (text === '') continue;
    cols.push({ x: item.x, text });
  }
  const precIdx = cols.findIndex((c) =>
    /^(?:precinct|prec\.?|pct\.?)(?:\s*(?:#|no\.?|num(?:ber)?|name))?$/iu.test(c.text),
  );
  if (precIdx === -1) return null;

  const partyIdx = cols.findIndex((c) => /^(?:political\s+)?party$/iu.test(c.text));
  const lastIdx = cols.findIndex((c) => /^last(?:\s+name)?$/iu.test(c.text));
  const firstIdx = cols.findIndex((c) => /^first(?:\s+name)?$/iu.test(c.text));
  const middleIdx = cols.findIndex((c) =>
    /^(?:mid(?:dle)?(?:\s+(?:name|initial))?|m\.?i\.?)$/iu.test(c.text),
  );
  const nameIdx = cols.findIndex((c) =>
    /^(?:candidate(?:\s+name)?|committeeman|name|filer)$/iu.test(c.text),
  );
  if (nameIdx === -1 && (lastIdx === -1 || firstIdx === -1)) return null;

  const sorted = [...cols].sort((a, b) => a.x - b.x);
  const forbiddenCol = sorted.find((c) => PIMA_FORBIDDEN_HEADER_RE.test(c.text));
  const forbiddenX = forbiddenCol !== undefined ? forbiddenCol.x - 4 : Number.POSITIVE_INFINITY;

  const boundsOf = (col: { readonly x: number }): readonly [number, number] => {
    const pos = sorted.findIndex((c) => c.x === col.x);
    const prev = pos > 0 ? sorted[pos - 1] : undefined;
    const next = pos >= 0 && pos + 1 < sorted.length ? sorted[pos + 1] : undefined;
    const minX = prev !== undefined ? Math.min(col.x - 6, (prev.x + col.x) / 2) : 0;
    const maxX = next !== undefined ? next.x - 4 : forbiddenX;
    return [minX, Math.min(maxX, forbiddenX)];
  };

  const precCol = cols[precIdx];
  if (precCol === undefined) return null;
  const [precMinX, precMaxX] = boundsOf(precCol);

  const partyBounds =
    partyIdx !== -1 && cols[partyIdx] !== undefined ? boundsOf(cols[partyIdx]) : null;
  const lastBounds = lastIdx !== -1 && cols[lastIdx] !== undefined ? boundsOf(cols[lastIdx]) : null;
  const firstBounds =
    firstIdx !== -1 && cols[firstIdx] !== undefined ? boundsOf(cols[firstIdx]) : null;
  const middleBounds =
    middleIdx !== -1 && cols[middleIdx] !== undefined ? boundsOf(cols[middleIdx]) : null;
  const nameBounds = nameIdx !== -1 && cols[nameIdx] !== undefined ? boundsOf(cols[nameIdx]) : null;

  return {
    precMinX,
    precMaxX,
    partyMinX: partyBounds?.[0] ?? null,
    partyMaxX: partyBounds?.[1] ?? null,
    lastMinX: lastBounds?.[0] ?? null,
    lastMaxX: lastBounds?.[1] ?? null,
    firstMinX: firstBounds?.[0] ?? null,
    firstMaxX: firstBounds?.[1] ?? null,
    middleMinX: middleBounds?.[0] ?? null,
    middleMaxX: middleBounds?.[1] ?? null,
    nameMinX: nameBounds?.[0] ?? null,
    nameMaxX: nameBounds?.[1] ?? null,
    forbiddenX,
  };
}

export function parsePimaPrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  sourceUrl: string = PIMA_URL,
): DirectoryRead {
  const dir = SOURCE_IDS[1];
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let layout: PimaColumnLayout | null = null;
  let sectionParty: AzPartyCode | null = null;
  let activePrecinct: string | null = null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const detected = detectPimaColumns(line);
      if (detected !== null) {
        layout = detected;
        continue;
      }
      const joined = words(line.map((i) => i.str).join(' '));
      if (joined === '' || /^page\s+\d+/iu.test(joined)) continue;

      if (
        /\b(?:democratic|republican|libertarian|green)\b/iu.test(joined) &&
        /\bprecinct\s+committeem[ae]n\b/iu.test(joined)
      ) {
        const headingParty = partyFromHeading(joined);
        if (headingParty !== null) {
          sectionParty = headingParty;
          continue;
        }
      }

      if (layout === null) continue;
      const activeLayout = layout;
      // Strip forbidden contact columns BEFORE reading any cell.
      const safeLine = line.filter((i) => i.x < activeLayout.forbiddenX);
      if (safeLine.length === 0) continue;

      const slice = (minX: number, maxX: number): string =>
        words(
          safeLine
            .filter((i) => i.x >= minX && i.x < maxX)
            .map((i) => i.str)
            .join(' '),
        );

      const rawPrec = slice(activeLayout.precMinX, activeLayout.precMaxX).replace(
        /^precinct\s*#?\s*/iu,
        '',
      );
      if (rawPrec !== '' && /^[A-Z0-9][A-Z0-9 -]{0,40}$/iu.test(rawPrec)) {
        activePrecinct = /^\d{1,3}$/u.test(rawPrec) ? rawPrec.padStart(3, '0') : rawPrec;
      }

      const rowPartyRaw =
        layout.partyMinX !== null && layout.partyMaxX !== null
          ? slice(layout.partyMinX, layout.partyMaxX)
          : '';
      const rowParty = parseAzPartyCode(rowPartyRaw) ?? sectionParty;

      let rawName = '';
      let isLastFirst = false;
      if (
        layout.lastMinX !== null &&
        layout.lastMaxX !== null &&
        layout.firstMinX !== null &&
        layout.firstMaxX !== null
      ) {
        const last = slice(layout.lastMinX, layout.lastMaxX);
        const first = slice(layout.firstMinX, layout.firstMaxX);
        const middle =
          layout.middleMinX !== null && layout.middleMaxX !== null
            ? slice(layout.middleMinX, layout.middleMaxX)
            : '';
        if (last !== '' && first !== '') {
          rawName = middle !== '' ? `${last}, ${first} ${middle}` : `${last}, ${first}`;
          isLastFirst = true;
        }
      } else if (layout.nameMinX !== null && layout.nameMaxX !== null) {
        rawName = slice(layout.nameMinX, layout.nameMaxX);
        isLastFirst = rawName.includes(',');
      }

      if (rawName === '' || NON_INCUMBENT_RE.test(rawName)) continue;
      if (activePrecinct === null || rowParty === null) {
        unread.push(`Pima ${activePrecinct ?? 'unknown'}`);
        continue;
      }

      const normalized = normalizeAzName(rawName, { lastFirst: isLastFirst });
      if (normalized === null) {
        unread.push(`Pima ${activePrecinct} ${rowParty}`);
        continue;
      }
      const row = buildPrecinctRow({
        directory: dir,
        county: 'Pima',
        party: rowParty,
        seat: activePrecinct,
        holder: normalized.holder,
        role: normalized.role,
        sourceUrl,
        docLabel: PIMA_DOC_LABEL,
        asOf: '2026-05-12',
        readOn: day,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzPimaPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[1];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: PIMA_URL };
  }
  const fetched = await streamAzPdf(ctx, PIMA_URL, 'legistar.granicus.com');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  return parsePimaPrecinctCommitteemen(fetched.pages, ctx.today, fetched.finalUrl);
}

// ---------------------------------------------------------------------------------------------
// 3. Pinal County (Resolution No. 052726-ED, two-column PDF)

const PINAL_DOC_LABEL = 'Pinal County Resolution No. 052726-ED';
const PINAL_PRECINCT_RE = /^Precinct\s*#?\s*(\d{1,4})\s*:?$/iu;
const PINAL_CANDIDATE_RE = /^(.+?)\s*\((DEM|REP|LBT|LIB|GRN)\)$/iu;
const PINAL_CLOSING_RE = /^(?:NOW\s+THEREFORE|And\s+are\s+the\s+only\s+persons|Approved\s+by)/iu;

export function parsePinalPrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  sourceUrl: string = PINAL_URL,
): DirectoryRead {
  const dir = SOURCE_IDS[2];
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let sawResolution = false;
  let activePrecinct: string | null = null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    const fullText = words(page.map((i) => i.str).join(' '));
    if (/RESOLUTION\s+NO\.\s*052726-ED/iu.test(fullText) || /PINAL\s+COUNTY/iu.test(fullText)) {
      sawResolution = true;
    }
    const columns = [page.filter((i) => i.x < 300), page.filter((i) => i.x >= 300)] as const;

    for (const col of columns) {
      for (const line of groupPdfLines(col, 2)) {
        const text = words(line.map((i) => i.str).join(' '));
        if (text === '' || /^RESOLUTION\s+NO\./iu.test(text)) continue;
        if (PINAL_CLOSING_RE.test(text)) {
          activePrecinct = null;
          break;
        }
        const precMatch = PINAL_PRECINCT_RE.exec(text);
        if (precMatch?.[1] !== undefined) {
          activePrecinct = String(Number(precMatch[1]));
          continue;
        }
        if (/^No\s+Candidates$/iu.test(text)) continue;

        const candMatch = PINAL_CANDIDATE_RE.exec(text);
        if (candMatch?.[1] !== undefined && candMatch[2] !== undefined) {
          const party = parseAzPartyCode(candMatch[2]);
          if (activePrecinct === null || party === null) {
            unread.push(`Pinal ${activePrecinct ?? 'unknown'}`);
            continue;
          }
          const normalized = normalizeAzName(candMatch[1], { lastFirst: false });
          if (normalized === null) {
            unread.push(`Pinal ${activePrecinct} ${party}`);
            continue;
          }
          const row = buildPrecinctRow({
            directory: dir,
            county: 'Pinal',
            party,
            seat: activePrecinct,
            holder: normalized.holder,
            role: normalized.role,
            sourceUrl,
            docLabel: PINAL_DOC_LABEL,
            asOf: '2026-05-27',
            readOn: day,
          });
          if (row !== null) rows.push(row);
        }
      }
    }
  }

  if (!sawResolution) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzPinalPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[2];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: PINAL_URL };
  }
  const fetched = await streamAzPdf(ctx, PINAL_URL, 'public.destinyhosted.com');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  return parsePinalPrecinctCommitteemen(fetched.pages, ctx.today, fetched.finalUrl);
}

// ---------------------------------------------------------------------------------------------
// 4. Cochise County (16-page list — running header trap guard!)

const COCHISE_DOC_LABEL = 'Cochise County 2026-2028 Precinct Committeemen';
const COCHISE_SECTION_ORDER: readonly AzPartyCode[] = ['democratic', 'libertarian', 'republican'];

type CochiseColBounds = {
  readonly precNameMinX: number;
  readonly precNameMaxX: number;
  readonly lastMinX: number;
  readonly lastMaxX: number;
  readonly firstMinX: number;
  readonly firstMaxX: number;
  readonly middleMinX: number;
  readonly middleMaxX: number;
};

function defaultCochiseBounds(sectionIndex: number): CochiseColBounds {
  if (sectionIndex === 0) {
    return {
      precNameMinX: 30,
      precNameMaxX: 130,
      lastMinX: 152,
      lastMaxX: 245,
      firstMinX: 245,
      firstMaxX: 312,
      middleMinX: 312,
      middleMaxX: 336,
    };
  }
  if (sectionIndex === 1) {
    return {
      precNameMinX: 30,
      precNameMaxX: 155,
      lastMinX: 173,
      lastMaxX: 256,
      firstMinX: 256,
      firstMaxX: 325,
      middleMinX: 325,
      middleMaxX: 355,
    };
  }
  return {
    precNameMinX: 44,
    precNameMaxX: 162,
    lastMinX: 192,
    lastMaxX: 300,
    firstMinX: 300,
    firstMaxX: 368,
    middleMinX: 368,
    middleMaxX: 386,
  };
}

function detectCochiseHeaderBounds(
  lines: readonly (readonly PdfItem[])[],
): CochiseColBounds | null {
  let precNameX: number | null = null;
  let nteX: number | null = null;
  let lastX: number | null = null;
  let firstX: number | null = null;
  let middleX: number | null = null;
  let cityX: number | null = null;

  for (const line of lines.slice(0, 6)) {
    for (const item of line) {
      const t = words(item.str);
      if (/^Prec\.?\s*Name$/iu.test(t) || /^Precinct\s+Name$/iu.test(t)) precNameX = item.x;
      else if (/^NTE$/iu.test(t)) nteX = item.x;
      else if (/^Last\s+Name$/iu.test(t)) lastX = item.x;
      else if (/^First\s+Name$/iu.test(t)) firstX = item.x;
      else if (/^(?:Middle|Mid|M)$/iu.test(t) && item.x > 300 && item.x < 400) middleX = item.x;
      else if (/^City$/iu.test(t)) cityX = item.x;
    }
  }
  if (precNameX === null || nteX === null || lastX === null || firstX === null) return null;

  // Data cells sit slightly left of centered column headers (e.g., Last Name header at x=222, data at x=198).
  const precNameMinX = Math.max(20, precNameX - 4);
  const precNameMaxX = nteX - 4;
  // NTE numbers sit up to ~10pt right of the NTE header; Last Name data starts strictly after NTE.
  const lastMinX = nteX + 12;
  const lastMaxX = firstX - 8;
  const firstMinX = firstX - 8;
  const safeCityCutoff =
    cityX !== null
      ? Math.min(cityX - 28, middleX !== null ? middleX + 14 : cityX - 28)
      : (middleX ?? firstX + 65) + 14;
  const firstMaxX = middleX !== null ? middleX - 4 : safeCityCutoff;
  const middleMinX = firstMaxX;
  const middleMaxX = safeCityCutoff;

  if (!(lastMinX < lastMaxX && firstMinX < firstMaxX)) return null;
  return {
    precNameMinX,
    precNameMaxX,
    lastMinX,
    lastMaxX,
    firstMinX,
    firstMaxX,
    middleMinX,
    middleMaxX,
  };
}

/**
 * Parses Cochise County's multi-party precinct committeemen PDF.
 *
 * CRITICAL GUARD: The county's exported PDF repeats `"2026-2028 Democratic Precinct Committeemen"`
 * in the running top header on ALL 16 pages, even though pages 8-9 are Libertarian and pages 10-16
 * are Republican. This parser NEVER trusts the repeated top running header for party switching:
 * - Explicit body section headings (below the running header) switch party immediately if present.
 * - Otherwise, sequential precinct-number resets (`>= 40` back down to `<= 5`) advance through the
 *   three statutory party tables in document order (`democratic` -> `libertarian` -> `republican`).
 * - City, State, ZIP, and Appointment Date columns are cut off strictly before `City` so zero
 *   geographic/contact metadata leaks into rows or quotes.
 */
export function parseCochisePrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  sourceUrl: string = COCHISE_URL,
): DirectoryRead {
  const dir = SOURCE_IDS[3];
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let sawCochise = false;
  let asOf: string | null = null;
  let sectionIdx = 0;
  let explicitSectionParty: AzPartyCode | null = null;
  let sectionHeaderBounds: CochiseColBounds | null = null;
  let lastPrecNum = 0;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    if (lines.length === 0) continue;

    // Identify the running header y-coordinate (highest line on page) so we NEVER treat it as a body party heading.
    const topY = lines[0]?.[0]?.y ?? 0;
    const topText = words((lines[0] ?? []).map((i) => i.str).join(' '));
    if (/Cochise\s+County/iu.test(topText)) sawCochise = true;
    if (asOf === null && /Current\s+as\s+of/iu.test(topText)) {
      asOf = parseUsSlashDate(topText);
    }

    const pageHeaderBounds = detectCochiseHeaderBounds(lines);
    if (pageHeaderBounds !== null) {
      sectionHeaderBounds = pageHeaderBounds;
    }

    for (const line of lines) {
      const lineY = line[0]?.y ?? 0;
      const fullText = words(line.map((i) => i.str).join(' '));
      if (fullText === '') continue;

      // Skip running top header and page footer.
      if (Math.abs(lineY - topY) <= 2 || /^Page\s+\d+$/iu.test(fullText)) continue;

      // Honor explicit body party headings ONLY when below the running header.
      if (
        lineY < topY - 8 &&
        /^(?:20\d{2}-20\d{2}\s+)?(?:Democratic|Republican|Libertarian|Green)\s+Precinct\s+Committeem[ae]n$/iu.test(
          fullText,
        )
      ) {
        const bodyParty = partyFromHeading(fullText);
        if (bodyParty !== null) {
          explicitSectionParty = bodyParty;
          const idx = COCHISE_SECTION_ORDER.indexOf(bodyParty);
          if (idx !== -1) sectionIdx = idx;
          sectionHeaderBounds = pageHeaderBounds;
          lastPrecNum = 0;
          continue;
        }
      }

      const precNumStr = words(
        line
          .filter((i) => i.x < 30)
          .map((i) => i.str)
          .join(''),
      );
      if (!/^\d{1,2}$/u.test(precNumStr)) continue;
      const precNum = Number(precNumStr);
      if (precNum < 1 || precNum > 99) continue;

      // Detect party section reset (e.g., Precinct 55 -> Precinct 01 on page 8, and 55 -> 1 on page 10).
      if (lastPrecNum >= 40 && precNum <= 5) {
        sectionIdx += 1;
        explicitSectionParty = null;
        sectionHeaderBounds = pageHeaderBounds;
      }
      lastPrecNum = precNum;

      const currentParty = explicitSectionParty ?? COCHISE_SECTION_ORDER[sectionIdx];
      if (currentParty === undefined) {
        return { kind: 'format', directory: dir, url: sourceUrl };
      }

      const bounds = pageHeaderBounds ?? sectionHeaderBounds ?? defaultCochiseBounds(sectionIdx);
      const precName = words(
        line
          .filter((i) => i.x >= bounds.precNameMinX && i.x < bounds.precNameMaxX)
          .map((i) => i.str)
          .join(' '),
      );
      if (
        precName === '' ||
        /^Prec\.?\s*Name$/iu.test(precName) ||
        /^Precinct\s+Name$/iu.test(precName)
      ) {
        continue;
      }

      const lastName = words(
        line
          .filter((i) => i.x >= bounds.lastMinX && i.x < bounds.lastMaxX)
          .map((i) => i.str)
          .join(' '),
      );
      const firstName = words(
        line
          .filter((i) => i.x >= bounds.firstMinX && i.x < bounds.firstMaxX)
          .map((i) => i.str)
          .join(' '),
      );
      const middle = words(
        line
          .filter((i) => i.x >= bounds.middleMinX && i.x < bounds.middleMaxX)
          .map((i) => i.str)
          .join(' '),
      );

      // Vacant slot row (only precinct number and name, no person listed).
      if (lastName === '' && firstName === '') continue;
      if (lastName === '' || firstName === '') {
        unread.push(`Cochise ${currentParty} ${String(precNum)}`);
        continue;
      }

      const combined =
        middle !== '' ? `${lastName}, ${firstName} ${middle}` : `${lastName}, ${firstName}`;
      const normalized = normalizeAzName(combined, { lastFirst: true });
      if (normalized === null) {
        unread.push(`Cochise ${currentParty} ${String(precNum)} ${precName}`);
        continue;
      }

      const seat = `${String(precNum).padStart(2, '0')}: ${precName}`;
      const row = buildPrecinctRow({
        directory: dir,
        county: 'Cochise',
        party: currentParty,
        seat,
        holder: normalized.holder,
        role: normalized.role,
        sourceUrl,
        docLabel: COCHISE_DOC_LABEL,
        asOf,
        readOn: day,
      });
      if (row !== null) rows.push(row);
    }
  }

  if (!sawCochise) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzCochisePrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[3];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: COCHISE_URL };
  }
  const fetched = await streamAzPdf(ctx, COCHISE_URL, 'cochise.az.gov');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  return parseCochisePrecinctCommitteemen(fetched.pages, ctx.today, fetched.finalUrl);
}

// ---------------------------------------------------------------------------------------------
// 5. Yuma County (Attachment A — two-column merged-cell table with exact PDF cell borders)

const YUMA_DOC_LABEL = 'Yuma County Board of Supervisors Attachment A';
const YUMA_PRECINCT_RE = /^Precinct\s+(\d{1,3})$/iu;
const YUMA_NON_NAME_RE =
  /^(?:NAME|PRECINCT|ATTACHMENT\s+A|2026\s+Primary|Term\s+expires|DEMOCRATIC|REPUBLICAN|LIBERTARIAN|GREEN|\d+\s+Seats?)$/iu;

export type YumaPageBorders = {
  readonly leftYs: readonly number[];
  readonly rightYs: readonly number[];
};

function dedupeBorderYs(ys: readonly number[]): number[] {
  const sorted = [...ys].sort((a, b) => b - a);
  const out: number[] = [];
  for (const y of sorted) {
    const prev = out.at(-1);
    if (prev === undefined || prev - y > 2) {
      out.push(y);
    }
  }
  return out;
}

export async function extractYumaBorders(bytes: Uint8Array): Promise<readonly YumaPageBorders[]> {
  const pdfjs = await getResolvedPDFJS();
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const out: YumaPageBorders[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const ops = await page.getOperatorList();
    const leftYs: number[] = [];
    const rightYs: number[] = [];
    for (let i = 0; i < ops.fnArray.length; i += 1) {
      if (ops.fnArray[i] !== pdfjs.OPS.constructPath) continue;
      const args = ops.argsArray[i] as readonly unknown[] | undefined;
      const minMax = args?.[2] as ArrayLike<number> | undefined;
      if (minMax === undefined || minMax.length < 4) continue;
      const x1 = minMax[0] ?? 0;
      const y1 = minMax[1] ?? 0;
      const x2 = minMax[2] ?? 0;
      const y2 = minMax[3] ?? 0;
      if (x2 - x1 >= 45 && y2 - y1 <= 3) {
        const midY = (y1 + y2) / 2;
        if (x1 < 100 && x2 > 100) leftYs.push(midY);
        else if (x1 > 300 && x1 < 360 && x2 > 390) rightYs.push(midY);
      }
    }
    out.push({ leftYs: dedupeBorderYs(leftYs), rightYs: dedupeBorderYs(rightYs) });
  }
  return out;
}

function assignYumaColumnNames(params: {
  readonly colItems: readonly PdfItem[];
  readonly precMaxX: number;
  readonly borderYs: readonly number[] | undefined;
}): readonly { readonly precinct: string; readonly rawName: string }[] {
  const precs: { readonly precinct: string; readonly y: number }[] = [];
  const names: { readonly rawName: string; readonly y: number }[] = [];

  for (const item of params.colItems) {
    const text = words(item.str);
    if (text === '') continue;
    if (item.x < params.precMaxX) {
      const m = YUMA_PRECINCT_RE.exec(text);
      if (m?.[1] !== undefined) {
        precs.push({ precinct: String(Number(m[1])), y: item.y });
      }
    } else if (!YUMA_NON_NAME_RE.test(text)) {
      names.push({ rawName: text, y: item.y });
    }
  }

  if (precs.length === 0 || names.length === 0) return [];
  precs.sort((a, b) => b.y - a.y);
  names.sort((a, b) => b.y - a.y);

  // Primary: exact horizontal cell bands from PDF borders (handles merged cells with centered labels).
  const ys = params.borderYs;
  if (ys !== undefined && ys.length >= 2) {
    const bands: { readonly precinct: string; readonly top: number; readonly bot: number }[] = [];
    for (let k = 0; k < ys.length - 1; k += 1) {
      const top = ys[k];
      const bot = ys[k + 1];
      if (top === undefined || bot === undefined) continue;
      const matchedPrec = precs.find((p) => p.y <= top + 1 && p.y >= bot - 1);
      if (matchedPrec !== undefined) {
        bands.push({ precinct: matchedPrec.precinct, top, bot });
      }
    }
    if (bands.length === precs.length) {
      const assigned: { readonly precinct: string; readonly rawName: string }[] = [];
      for (const n of names) {
        const band = bands.find((b) => n.y <= b.top + 1 && n.y >= b.bot - 1);
        if (band !== undefined) {
          assigned.push({ precinct: band.precinct, rawName: n.rawName });
        }
      }
      return assigned;
    }
  }

  // Fallback when border geometry is unavailable (e.g. PdfItem-only fixtures): nearest precinct center.
  return names.map((n) => {
    let best = precs[0];
    let bestDist = best !== undefined ? Math.abs(n.y - best.y) : Number.POSITIVE_INFINITY;
    for (const p of precs) {
      const dist = Math.abs(n.y - p.y);
      if (dist < bestDist) {
        best = p;
        bestDist = dist;
      }
    }
    return { precinct: best?.precinct ?? '', rawName: n.rawName };
  });
}

export function parseYumaPrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  opts: {
    readonly sourceUrl?: string | undefined;
    readonly borders?: readonly YumaPageBorders[] | undefined;
  } = {},
): DirectoryRead {
  const dir = SOURCE_IDS[4];
  const sourceUrl = opts.sourceUrl ?? YUMA_URL;
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let currentParty: AzPartyCode | null = null;
  let sawAttachment = false;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (let pi = 0; pi < pages.length; pi += 1) {
    const page = pages[pi] ?? [];
    const joined = words(page.map((i) => i.str).join(' '));
    if (/ATTACHMENT\s+A/iu.test(joined)) sawAttachment = true;
    if (/DEMOCRATIC\s+PRECINCT\s+COMMITTEEMEN/iu.test(joined)) currentParty = 'democratic';
    else if (/LIBERTARIAN\s+PRECINCT\s+COMMITTEEMEN/iu.test(joined)) currentParty = 'libertarian';
    else if (/REPUBLICAN\s+PRECINCT\s+COMMITTEEMEN/iu.test(joined)) currentParty = 'republican';
    else if (/GREEN\s+PRECINCT\s+COMMITTEEMEN/iu.test(joined)) currentParty = 'green';

    if (currentParty === null) continue;
    const pageBorders = opts.borders?.[pi];
    const columns = [
      {
        colItems: page.filter((i) => i.x < 310),
        precMaxX: 110,
        borderYs: pageBorders?.leftYs,
      },
      {
        colItems: page.filter((i) => i.x >= 310),
        precMaxX: 395,
        borderYs: pageBorders?.rightYs,
      },
    ] as const;

    for (const col of columns) {
      const pairs = assignYumaColumnNames(col);
      for (const pair of pairs) {
        if (pair.precinct === '') continue;
        const normalized = normalizeAzName(pair.rawName, { lastFirst: false });
        if (normalized === null) {
          unread.push(`Yuma ${currentParty} ${pair.precinct}`);
          continue;
        }
        const row = buildPrecinctRow({
          directory: dir,
          county: 'Yuma',
          party: currentParty,
          seat: pair.precinct,
          holder: normalized.holder,
          role: normalized.role,
          sourceUrl,
          docLabel: YUMA_DOC_LABEL,
          asOf: '2026-05-04',
          readOn: day,
        });
        if (row !== null) rows.push(row);
      }
    }
  }

  if (!sawAttachment) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzYumaPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[4];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: YUMA_URL };
  }
  const fetched = await streamAzPdf(ctx, YUMA_URL, 'public.destinyhosted.com');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  const borders = await extractYumaBorders(fetched.bytes);
  return parseYumaPrecinctCommitteemen(fetched.pages, ctx.today, {
    sourceUrl: fetched.finalUrl,
    borders,
  });
}

// ---------------------------------------------------------------------------------------------
// 6. Gila County (Agenda Item 10110 -> direct Order PDF attachment, Attachment A)

const GILA_DOC_LABEL = 'Gila County Board of Supervisors Order Attachment A';

export function extractGilaOrderPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf$/iu.test(href)) continue;
    if (!/Order.*Precinct.*Committeem/iu.test(href) && !/Order/iu.test(words($(el).text()))) {
      continue;
    }
    const resolved = URL.parse(href, GILA_ITEM_URL);
    if (
      resolved !== null &&
      resolved.protocol === 'https:' &&
      resolved.hostname === 'public.destinyhosted.com'
    ) {
      return resolved.href;
    }
  }
  return null;
}

export function parseGilaPrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  sourceUrl: string = GILA_ITEM_URL,
): DirectoryRead {
  const dir = SOURCE_IDS[5];
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let sawGila = false;
  let currentParty: AzPartyCode | null = null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const fullText = words(line.map((i) => i.str).join(' '));
      if (fullText === '') continue;
      if (/Gila\s+County/iu.test(fullText)) sawGila = true;

      if (/Gila\s+County\s+Democratic\s+Precinct\s+Committeem/iu.test(fullText)) {
        currentParty = 'democratic';
        continue;
      }
      if (/Gila\s+County\s+Republican\s+Precinct\s+Committeem/iu.test(fullText)) {
        currentParty = 'republican';
        continue;
      }
      if (/Gila\s+County\s+Libertarian\s+Precinct\s+Committeem/iu.test(fullText)) {
        currentParty = 'libertarian';
        continue;
      }
      if (/Gila\s+County\s+Green\s+Precinct\s+Committeem/iu.test(fullText)) {
        currentParty = 'green';
        continue;
      }
      if (
        currentParty === null ||
        /^(?:TOTAL\s+\d+|Order-Cancel|ORDER\s*-\s*ATTACHMENT|2026\s+PRECINCT|Precinct\s+Name|Elected\/Appointed|Page\s+\d+)/iu.test(
          fullText,
        ) ||
        /Chairperson/iu.test(fullText)
      ) {
        continue;
      }

      const rawPrec = words(
        line
          .filter((i) => i.x < 240)
          .map((i) => i.str)
          .join(' '),
      );
      const rawName = words(
        line
          .filter((i) => i.x >= 240 && i.x < 440)
          .map((i) => i.str)
          .join(' '),
      );
      if (rawPrec === '' || rawName === '') continue;

      const seat = words(rawPrec.replace(/#\s*(\d+)/gu, '$1'));
      const normalized = normalizeAzName(rawName, { lastFirst: true });
      if (normalized === null) {
        unread.push(`Gila ${currentParty} ${seat}`);
        continue;
      }
      const row = buildPrecinctRow({
        directory: dir,
        county: 'Gila',
        party: currentParty,
        seat,
        holder: normalized.holder,
        role: normalized.role,
        sourceUrl,
        docLabel: GILA_DOC_LABEL,
        asOf: '2026-06-02',
        readOn: day,
      });
      if (row !== null) rows.push(row);
    }
  }

  if (!sawGila) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzGilaPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[5];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: GILA_ITEM_URL };
  }
  const itemPage = await streamBytes(ctx, {
    url: GILA_ITEM_URL,
    maxBytes: MAX_HTML_BYTES,
    allowedHost: 'public.destinyhosted.com',
  });
  if (itemPage.kind !== 'ok') return readFailure(dir, itemPage.failure);
  const html = new TextDecoder('utf-8').decode(itemPage.bytes);
  const pdfUrl = extractGilaOrderPdfUrl(html);
  if (pdfUrl === null) return { kind: 'not_found', directory: dir, url: GILA_ITEM_URL };

  const fetched = await streamAzPdf(ctx, pdfUrl, 'public.destinyhosted.com');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  return parseGilaPrecinctCommitteemen(fetched.pages, ctx.today, fetched.finalUrl);
}

// ---------------------------------------------------------------------------------------------
// 7. La Paz County (Exhibit A, comma-separated names with line wrapping)

const LA_PAZ_DOC_LABEL = 'La Paz County 2026-2028 Precinct Committeeman Exhibit A';
const LA_PAZ_PRECINCT_RE = /^#(\d{1,3})\s+(.+)$/u;

export function parseLaPazPrecinctCommitteemen(
  pages: readonly (readonly PdfItem[])[],
  day: string,
  sourceUrl: string = LA_PAZ_URL,
): DirectoryRead {
  const dir = SOURCE_IDS[6];
  if (!azPrecinctCommitteemenPeriod(day) || pages.length === 0) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  let sawLaPaz = false;
  let asOf: string | null = null;
  let currentParty: AzPartyCode | null = null;
  const entries: { readonly party: AzPartyCode; readonly seat: string; namesText: string }[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page, 2)) {
      const fullText = words(line.map((i) => i.str).join(' '));
      if (fullText === '') continue;
      if (/LA\s+PAZ\s+COUNTY/iu.test(fullText)) sawLaPaz = true;

      if (/\b\d{1,2}\/\d{1,2}\/\d{4}\b/u.test(fullText) && /26-28|PRECINCT/iu.test(fullText)) {
        asOf = parseUsSlashDate(fullText);
        continue;
      }
      if (/LA\s+PAZ\s+COUNTY\s+DEMOCRAT(?:IC)?\s+PRECINCT\s+COMMITTEEMAN/iu.test(fullText)) {
        currentParty = 'democratic';
        continue;
      }
      if (/LA\s+PAZ\s+COUNTY\s+REPUBLICAN\s+PRECINCT\s+COMMITTEEMAN/iu.test(fullText)) {
        currentParty = 'republican';
        continue;
      }
      if (/LA\s+PAZ\s+COUNTY\s+LIBERTARIAN\s+PRECINCT\s+COMMITTEEMAN/iu.test(fullText)) {
        currentParty = 'libertarian';
        continue;
      }
      if (
        currentParty === null ||
        /^(?:PRECINCT|No\.|TO\s+BE\s+ELECTED|Total\b|EXHIBIT|LA\s+PAZ\s+COUNTY)/iu.test(fullText)
      ) {
        continue;
      }

      const leftCell = words(
        line
          .filter((i) => i.x < 115)
          .map((i) => i.str)
          .join(' '),
      );
      const namesCell = words(
        line
          .filter((i) => i.x >= 250)
          .map((i) => i.str)
          .join(' '),
      );

      const precMatch = LA_PAZ_PRECINCT_RE.exec(leftCell);
      if (precMatch?.[1] !== undefined && precMatch[2] !== undefined) {
        const seat = `${precMatch[1]}: ${words(precMatch[2])}`;
        if (namesCell !== '') {
          entries.push({ party: currentParty, seat, namesText: namesCell });
        }
      } else if (leftCell === '' && namesCell !== '') {
        // Wrapped continuation line of comma-separated names for the preceding precinct row.
        const prev = entries.at(-1);
        if (prev !== undefined && prev.party === currentParty) {
          prev.namesText = `${prev.namesText} ${namesCell}`;
        }
      }
    }
  }

  if (!sawLaPaz) {
    return { kind: 'format', directory: dir, url: sourceUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const entry of entries) {
    const names = entry.namesText
      .split(',')
      .map((part) => words(part))
      .filter((part) => part !== '');
    for (const rawName of names) {
      const normalized = normalizeAzName(rawName, { lastFirst: false });
      if (normalized === null) {
        unread.push(`La Paz ${entry.party} ${entry.seat}`);
        continue;
      }
      const row = buildPrecinctRow({
        directory: dir,
        county: 'La Paz',
        party: entry.party,
        seat: entry.seat,
        holder: normalized.holder,
        role: normalized.role,
        sourceUrl,
        docLabel: LA_PAZ_DOC_LABEL,
        asOf,
        readOn: day,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeRead({
    directory: dir,
    url: sourceUrl,
    rows,
    documents: 1,
    unread,
  });
}

export async function readAzLaPazPrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[6];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: LA_PAZ_URL };
  }
  const fetched = await streamAzPdf(ctx, LA_PAZ_URL, 'www.lapaz.gov');
  if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
  return parseLaPazPrecinctCommitteemen(fetched.pages, ctx.today, fetched.finalUrl);
}

// ---------------------------------------------------------------------------------------------
// 8. Greenlee County (Democratic + Republican PDFs — STRICT ZERO-PII address/phone firewall!)

export type GreenleePartyRoster = {
  readonly party: AzPartyCode;
  readonly sourceUrl: string;
  readonly pages: readonly (readonly PdfItem[])[];
};

const GREENLEE_DOC_LABEL = 'Greenlee County 2026-2028 Precinct Committeemen';
const GREENLEE_PRECINCT_RE =
  /^Precinct\s+(\d{1,2})\s*[-–]\s*([^(]+?)(?:\s*\(\s*\d+\s+seats?\s*\))?$/iu;

export function parseGreenleePrecinctCommitteemen(
  rosters: readonly GreenleePartyRoster[],
  day: string,
): DirectoryRead {
  const dir = SOURCE_IDS[7];
  if (!azPrecinctCommitteemenPeriod(day) || rosters.length === 0) {
    return { kind: 'format', directory: dir, url: GREENLEE_DEM_URL };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const roster of rosters) {
    let sawGreenlee = false;
    let activeSeat: string | null = null;
    let nameCutoffX = 165;
    let asOf: string | null = '2026-04-21';

    type PendingName = { readonly seat: string; rawName: string };
    const pending: PendingName[] = [];

    for (const page of roster.pages) {
      const lines = groupPdfLines(page, 2);
      const pageText = words(page.map((i) => i.str).join(' '));
      // Skip overflow pages carrying only phone numbers (e.g. page 2 of Greenlee Republican PDF).
      if (/^Phone\s*#/iu.test(pageText) && !/Precinct\s+\d+/iu.test(pageText)) {
        continue;
      }

      for (const line of lines) {
        const fullText = words(line.map((i) => i.str).join(' '));
        if (fullText === '') continue;
        if (/Greenlee\s+County/iu.test(fullText)) {
          sawGreenlee = true;
          continue;
        }
        if (/Appoint\s+Date/iu.test(fullText)) {
          const appointItem = line.find((i) => /Appoint\s+Date/iu.test(i.str));
          if (appointItem !== undefined) {
            nameCutoffX = appointItem.x - 5;
          }
          continue;
        }
        if (
          /^(?:Democrat(?:ic)?|REPUBLICAN|Libertarian|Green)\s+Precinct\s+Committe/iu.test(
            fullText,
          ) ||
          /^(?:Precinct\s+Committe\w*|Name|Phone\s*#)$/iu.test(fullText)
        ) {
          continue;
        }

        const precMatch = GREENLEE_PRECINCT_RE.exec(fullText);
        if (precMatch?.[1] !== undefined && precMatch[2] !== undefined) {
          activeSeat = `${precMatch[1]}: ${words(precMatch[2])}`;
          continue;
        }

        if (activeSeat === null) continue;

        // Read ONLY the Name column (strictly left of Appoint Date / Term / Address columns).
        const nameCell = words(
          line
            .filter((i) => i.x < nameCutoffX)
            .map((i) => i.str)
            .join(' '),
        );
        // Check Appoint Date column (between nameCutoffX and 245) only for ISO asOf metadata.
        const dateCell = words(
          line
            .filter((i) => i.x >= nameCutoffX && i.x < 245)
            .map((i) => i.str)
            .join(' '),
        );
        const parsedDate = parseUsSlashDate(dateCell);
        if (parsedDate !== null) asOf = parsedDate;

        if (nameCell === '' || /^Vacant$/iu.test(nameCell) || looksPersonal(nameCell)) continue;

        if (nameCell.includes(',')) {
          pending.push({ seat: activeSeat, rawName: nameCell });
        } else {
          // Wrapped continuation word (e.g. `Alyce` below `Martinez-McCormick, Mary`).
          const prev = pending.at(-1);
          if (
            prev !== undefined &&
            prev.seat === activeSeat &&
            /^[A-Z][A-Za-z.'-]+$/u.test(nameCell)
          ) {
            prev.rawName = `${prev.rawName} ${nameCell}`;
          }
        }
      }
    }

    if (!sawGreenlee) {
      return { kind: 'format', directory: dir, url: roster.sourceUrl };
    }

    for (const item of pending) {
      const normalized = normalizeAzName(item.rawName, { lastFirst: true });
      if (normalized === null) {
        unread.push(`Greenlee ${roster.party} ${item.seat}`);
        continue;
      }
      const row = buildPrecinctRow({
        directory: dir,
        county: 'Greenlee',
        party: roster.party,
        seat: item.seat,
        holder: normalized.holder,
        role: normalized.role,
        sourceUrl: roster.sourceUrl,
        docLabel: GREENLEE_DOC_LABEL,
        asOf,
        readOn: day,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeRead({
    directory: dir,
    url: GREENLEE_DEM_URL,
    rows,
    documents: rosters.length,
    unread,
  });
}

export async function readAzGreenleePrecinctCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  const dir = SOURCE_IDS[7];
  if (!azPrecinctCommitteemenPeriod(ctx.today)) {
    return { kind: 'not_found', directory: dir, url: GREENLEE_DEM_URL };
  }
  const targets: readonly { readonly party: AzPartyCode; readonly url: string }[] = [
    { party: 'democratic', url: GREENLEE_DEM_URL },
    { party: 'republican', url: GREENLEE_REP_URL },
  ];
  const rosters: GreenleePartyRoster[] = [];
  for (const target of targets) {
    const fetched = await streamAzPdf(ctx, target.url, 'greenlee.az.gov');
    if (fetched.kind !== 'ok') return readFailure(dir, fetched.failure);
    rosters.push({
      party: target.party,
      sourceUrl: fetched.finalUrl,
      pages: fetched.pages,
    });
  }
  return parseGreenleePrecinctCommitteemen(rosters, ctx.today);
}
