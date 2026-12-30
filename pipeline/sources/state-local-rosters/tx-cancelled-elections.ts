// Texas orders declaring unopposed candidates elected / cancelling local elections (Tex. Elec.
// Code § 2.053) and 2026+ full board roll blocks (`tx-cancelled-elections`).
//
// Design and safety guards:
// - Opens ONLY curated single-file PDF URLs (e.g. Travis County `votetravis.gov` and Hays County
//   `egovlink.com` single-file order papers); strictly refuses folder-listing URLs because county
//   hosts rate-limit or block directory traversal requests.
// - Skips all pre-2025 papers (`daySigned < '2025-01-01'`).
// - Distinguishes executed cancellation orders (`order_cancelling`) from bare certificates of
//   unopposed status (`certificate_only`) and election calls/notices (`notice_or_call_only`).
// - Matches each order to its governing body by normalized body name/district number parsed from
//   the document text rather than blindly trusting the hosting county's name.
// - Parses full board roll blocks (`the roll was called` / `The Board composed as follows`) ONLY
//   from papers dated `2026-01-01` or later; treats `"Vacant"` on a roll as an empty seat (never a
//   person); and NEVER infers board size from roll count (some districts print partial rolls, e.g.
//   4 of 5).
import { looksPersonal, nameKey, type Suffix } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['tx-cancelled-elections'] as const;

export const TX_CANCELLED_MIN_ORDER_DATE = '2025-01-01';
export const TX_CANCELLED_MIN_ROLL_DATE = '2026-01-01';

export type TxOrderPaperEntry = {
  readonly countyHost: string;
  readonly expectedBody: string;
  readonly daySigned: string;
  readonly url: string;
};

/**
 * Curated single-file Texas cancelled-election order PDFs (2025 and later) hosted on county and
 * district sites. Every entry is a direct single-file URL — never a folder listing.
 */
export const TX_CANCELLED_ELECTION_PAPERS: readonly TxOrderPaperEntry[] = Object.freeze([
  {
    countyHost: 'Hays',
    expectedBody: 'East Hays County MUD 1',
    daySigned: '2026-03-18',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/EHC%20MUD%201%20-%20Order%20Cancelling%20Election.pdf',
  },
  {
    countyHost: 'Hays',
    expectedBody: 'East Hays County MUD 2',
    daySigned: '2026-04-10',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/EHC%20MUD%202%20-%20Order%20Cancelling%20Election.pdf',
  },
  {
    countyHost: 'Hays',
    expectedBody: 'LaSalle MUD 5',
    daySigned: '2026-03-15',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/La%20Salle%20MUD%205%20-%20Order%20Canceling%20Election.pdf',
  },
  {
    countyHost: 'Hays',
    expectedBody: 'Springhollow MUD',
    daySigned: '2026-03-15',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/Springhollow%20MUD%20-%20Order%20of%20Cancellation.pdf',
  },
  {
    countyHost: 'Hays',
    expectedBody: 'Wild Ridge MUD',
    daySigned: '2026-03-25',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/Wild%20Ridge%20MUD%20-%20Order%20Canceling%20Director%20Election.pdf',
  },
  {
    countyHost: 'Guadalupe',
    expectedBody: 'Springs Hill Special Utility District',
    daySigned: '2026-02-24',
    url: 'https://www.guadalupetx.gov/upload/page/0349/docs/May%202%2C%202026/2026-02-24%20Order%20Declaring%20Result%20of%20Uncontested%20Directors%20Election%20May%202%20%202026.pdf',
  },
  {
    countyHost: 'Williamson',
    expectedBody: 'Fern Bluff MUD',
    daySigned: '2026-02-24',
    url: 'https://fernbluffmud.org/wp-content/uploads/2026/02/26.02.24-FBMUD-Order-Canceling-Election.pdf',
  },
]);

export const TX_CANCELLED_ELECTIONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: 'Texas Local Orders Declaring Unopposed Candidates Elected & Cancelling Elections',
  publisher: 'Texas County Election Administrators and Special Districts',
  url: 'https://votetravis.gov/resources/required-notices/',
  hosts: ['votetravis.gov', 'www.egovlink.com', 'www.guadalupetx.gov', 'fernbluffmud.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://votetravis.gov/resources/required-notices/',
    sentence:
      'Public Texas Election Code § 2.053 orders cancelling unopposed local elections posted as individual PDF notices by Texas counties and political subdivisions.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'seat', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads single-file Texas cancelled-election order PDFs from 2025 onward (never requesting directory listings), rejects certificates-only and plain election notices, matches bodies by name rather than county host, and parses full board rolls only from 2026+ orders without inferring board size.',
};

/**
 * Strictly validates that a URL targets a single document file (e.g. `.pdf`) rather than a county
 * folder listing or directory index. Throws when a folder-listing URL is supplied.
 */
export function assertSingleTxOrderPaperUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`invalid Texas order paper URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Texas order paper URL must use https: ${url}`);
  }
  const path = decodeURIComponent(parsed.pathname);
  if (path === '' || path.endsWith('/')) {
    throw new Error(`folder-listing URLs are strictly forbidden for Texas order papers: ${url}`);
  }
  if (/(?:^|\/)(?:index|list|directory|dir|browse|notices)\/?$/iu.test(path)) {
    throw new Error(`directory index URL is forbidden for Texas order papers: ${url}`);
  }
  if (!/\.pdf$/iu.test(path)) {
    throw new Error(`Texas order paper URL must point directly to a single PDF file: ${url}`);
  }
  return parsed;
}

export type TxPaperDocumentKind =
  'order_cancelling' | 'certificate_only' | 'notice_or_call_only' | 'unknown';

const ORDER_CANCELLING_RE =
  /\b(?:order\s+(?:of\s+cancellation|cancelling|canceling|declaring\s+(?:unopposed|result\s+of\s+uncontested))|orden\s+(?:de\s+cancelaci[oó]n|cancelando)|hereby\s+ordered\s+that\s+the\s+.*election.*(?:cancel|declared\s+elected)|declare[sd]?\s+(?:the\s+following\s+)?(?:unopposed\s+)?candidates?\s+elected)\b/iu;

const CERTIFICATE_ONLY_RE =
  /\b(?:certific(?:ate|ation)\s+of\s+unopposed\s+(?:status|candidates?)|certificaci[oó]n\s+de\s+candidatos\s+sin\s+oposici[oó]n)\b/iu;

const NOTICE_OR_CALL_ONLY_RE =
  /\b(?:order\s+calling\s+(?:confirmation\s+|an?\s+(?:annexation|bond|director|founding|general|special)\s+)?election|notice\s+of\s+(?:general\s+|special\s+)?election|aviso\s+de\s+elecci[oó]n)\b/iu;

/**
 * Classifies a Texas election document into an executed cancellation order, a certificate-only
 * filing (must NOT seat candidates alone), or a plain notice/call of election.
 */
export function classifyTxElectionPaper(text: string): TxPaperDocumentKind {
  const sample = text.slice(0, 6000);
  const hasOrder = ORDER_CANCELLING_RE.test(sample);
  const hasCert = CERTIFICATE_ONLY_RE.test(sample);
  const hasCall = NOTICE_OR_CALL_ONLY_RE.test(sample);
  if (hasOrder) return 'order_cancelling';
  if (hasCert) return 'certificate_only';
  if (hasCall) return 'notice_or_call_only';
  return 'unknown';
}

const MONTH_NUM: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

/** Extracts the execution/signing date (`YYYY-MM-DD`) from a Texas order paper. */
export function extractTxOrderSignedDate(text: string): string | null {
  const patterns: readonly RegExp[] = [
    /(?:passed,?\s+approved,?\s+and\s+adopted|signed|executed|adopted|dated|ordered)\s+(?:this\s+)?(?:the\s+)?(?:\d{1,2}(?:st|nd|rd|th)\s+day\s+of\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})/iu,
    /(?:passed,?\s+approved,?\s+and\s+adopted|signed|executed|adopted|dated|ordered)\s+(?:on\s+)?(?:this\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(20\d{2})/iu,
    /(?:dated|signed|executed)\s*[:–—-]?\s*(20\d{2}-\d{2}-\d{2})/iu,
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(20\d{2})\b/iu,
  ];
  for (let i = 0; i < patterns.length; i += 1) {
    const m = patterns[i]?.exec(text);
    if (!m) continue;
    if (i === 0 || i === 3) {
      const mm = MONTH_NUM[(m[1] ?? '').toLowerCase()];
      if (mm !== undefined && m[2] !== undefined && m[3] !== undefined) {
        const iso = `${m[3]}-${mm}-${m[2].padStart(2, '0')}`;
        if (z.iso.date().safeParse(iso).success) return iso;
      }
    } else if (i === 1) {
      const mm = MONTH_NUM[(m[2] ?? '').toLowerCase()];
      if (mm !== undefined && m[1] !== undefined && m[3] !== undefined) {
        const iso = `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
        if (z.iso.date().safeParse(iso).success) return iso;
      }
    } else if (i === 2 && m[1] !== undefined) {
      if (z.iso.date().safeParse(m[1]).success) return m[1];
    }
  }
  return null;
}

const TX_BODY_NAME_RE =
  /\b([A-Z][A-Za-z0-9 .&'’/-]{2,110}?(?:Municipal\s+Utility\s+District|MUD|Special\s+Utility\s+District|SUD|Water\s+Control\s+and\s+Improvement\s+District|WCID|Emergency\s+Services\s+District|ESD|Fresh\s+Water\s+Supply\s+District|FWSD|Municipal\s+Management\s+District|Hospital\s+District|Independent\s+School\s+District|ISD|Utility\s+District|Drainage\s+District|Navigation\s+District|City\s+of\s+[A-Z][A-Za-z .'-]+|Town\s+of\s+[A-Z][A-Za-z .'-]+)(?:\s+(?:No\.?\s*|Number\s*|#\s*)?\d+[A-Za-z]?)?)\b/u;

/** Normalizes a Texas political subdivision name for body matching (independent of county host). */
export function normalizeTxBodyName(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\bmunicipal\s+utility\s+district\b/gu, 'mud')
    .replace(/\bspecial\s+utility\s+district\b/gu, 'sud')
    .replace(/\bwater\s+control\s+(?:and|&)\s+improvement\s+district\b/gu, 'wcid')
    .replace(/\bemergency\s+services\s+district\b/gu, 'esd')
    .replace(/\bfresh\s+water\s+supply\s+district\b/gu, 'fwsd')
    .replace(/\bindependent\s+school\s+district\b/gu, 'isd')
    .replace(/\b(?:no\.?|number|#)\s*(?=\d)/gu, '')
    .replace(/\bcounty\b/gu, 'county')
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Extracts the governing body name directly from the order text (not from the county host). */
export function extractTxOrderBodyName(text: string): string | null {
  for (const rawLine of text.split(/\r?\n/u).slice(0, 30)) {
    const line = words(rawLine);
    if (line === '' || looksPersonal(line)) continue;
    const m = TX_BODY_NAME_RE.exec(line);
    if (m?.[1] !== undefined) {
      const candidate = words(m[1])
        .replace(/^(?:the\s+|of\s+|for\s+)/iu, '')
        .replace(
          /^(?:the\s+)?board\s+of\s+(?:directors|trustees|commissioners)\s+of\s+(?:the\s+)?/iu,
          '',
        );
      if (candidate.length >= 4 && !looksPersonal(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Matches a parsed Texas order body name against candidate units strictly by normalized body name
 * and district number, never assuming the county website hosting the file is the district's county.
 */
export function matchTxOrderBodyToUnit<T extends { readonly name: string; readonly key: string }>(
  bodyName: string,
  units: readonly T[],
): T | null {
  const target = normalizeTxBodyName(bodyName);
  if (target === '') return null;
  const exact = units.filter((u) => normalizeTxBodyName(u.name) === target);
  return exact.length === 1 ? (exact[0] ?? null) : null;
}

const TX_VACANT_RE =
  /^(?:vacant(?:\s+(?:seat|position|office|director))?|vacancy|open(?:\s+(?:seat|position))?|unfilled|vacante)$/iu;

const TX_NON_PERSON_RE =
  /\b(?:attorney|counsel|general\s+manager|secretary\s+of\s+state|county\s+clerk|elections?\s+administrator|presiding\s+officer|quorum|absent|present|director|board|district|municipality|city|county|texas|order|resolution|hereby|whereas|election|candidate|unopposed|cancel|section|article|code|witness|attest|notary|public|state\s+of|roll\s+call)\b/iu;

const TX_ROLE_RE =
  /(?:Vice[- ]?President|President|Assistant\s+Secretary(?:\/Treasurer)?|Secretary\s*(?:\/|&|and)\s*Treasurer|Secretary|Treasurer|Assistant\s+Vice[- ]?President|Director|Trustee|Commissioner|Mayor|Council\s*member|Alderman)/iu;

type TxParsedName = {
  readonly full: string;
  readonly first: string;
  readonly last: string;
  readonly middle: string | null;
  readonly suffix: Suffix | null;
};

function parseTxPersonName(raw: string): TxParsedName | null {
  const cleaned = words(raw)
    .replace(/^(?:director|trustee|commissioner|councilmember|alderman|mayor)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .replace(/[,;:\s]+$/u, '')
    .trim();
  if (cleaned === '' || looksPersonal(cleaned) || TX_NON_PERSON_RE.test(cleaned)) {
    return null;
  }
  const p = holderName(cleaned);
  if (p === null || p.first === null || p.last === null) return null;
  return {
    full: p.full,
    first: p.first,
    last: p.last,
    middle: p.middle,
    suffix: p.suffix,
  };
}

export type TxOrderMember = {
  readonly name: string;
  readonly first: string;
  readonly last: string;
  readonly middle: string | null;
  readonly suffix: Suffix | null;
  readonly role: string | null;
  readonly seatLabel: string | null;
  readonly termEnd: string | null;
  readonly origin: 'declared_elected' | 'board_roll';
};

export type TxOrderParseResult =
  | {
      readonly ok: true;
      readonly bodyName: string;
      readonly normalizedBodyName: string;
      readonly daySigned: string;
      readonly documentKind: 'order_cancelling';
      readonly declaredElected: readonly TxOrderMember[];
      readonly rollMembers: readonly TxOrderMember[];
      readonly members: readonly TxOrderMember[];
      readonly rollVacancies: number;
      /** Always null — roll count never proves board size (e.g. partial 4-of-5 rolls). */
      readonly inferredBoardSize: null;
      readonly rollUsed: boolean;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'pre_2025_paper'
        | 'missing_signed_date'
        | 'not_cancellation_order'
        | 'missing_body_name'
        | 'no_members_found';
      readonly documentKind?: TxPaperDocumentKind;
      readonly detail: string;
    };

const ROLL_START_RE =
  /(?:the\s+roll\s+(?:was|of\s+the\s+members\s+of\s+the\s+board\s+was)\s+called|the\s+board(?:\s+of\s+directors)?\s+(?:is\s+)?composed\s+as\s+follows|se\s+pas[oó]\s+lista|la\s+junta\s+compuesta\s+(?:como\s+sigue|por))/iu;

const ROLL_END_RE =
  /^(?:whereupon|and\s+all\s+of\s+said|thus\s+constituting\s+a\s+quorum|whereas\b|now,?\s+therefore|be\s+it\s+ordered|it\s+is\s+ordered|there\s+were\s+also\s+present|also\s+present|consultants?|attorneys?|guests?)/iu;

const DECLARED_START_RE =
  /(?:the\s+following\s+(?:unopposed\s+)?candidates?\s+(?:are|is)\s+hereby\s+declared\s+elected|hereby\s+declares?(?:\s+that)?\b|declared\s+elected\s+(?:to\s+(?:the\s+)?office|as\s+(?:directors?|trustees?|members?))|siguientes\s+candidatos\s+sin\s+oposici[oó]n\s+se\s+declaran\s+electos)/iu;

const DECLARED_END_RE =
  /^(?:section\s+\d|be\s+it\s+further|it\s+is\s+further\s+ordered|passed,?\s+approved|signed\b|executed\b|attest\b|notice\s+is\s+hereby|a\s+copy\s+of\s+this\s+order|are\s+(?:hereby\s+)?(?:declared\s+)?elected\b)/iu;

function parseRollLine(
  line: string,
):
  { readonly kind: 'vacant' } | { readonly kind: 'member'; readonly member: TxOrderMember } | null {
  const cleaned = words(line)
    .replace(/^[-*•\d.)]+\s*/u, '')
    .trim();
  if (cleaned === '') return null;
  if (TX_VACANT_RE.test(cleaned)) return { kind: 'vacant' };

  // Pattern: "Jane Doe - President" or "Jane Doe, President" or "President: Jane Doe" or "Vacant - Secretary"
  const dashSplit = cleaned
    .split(/\s*(?:[-–—]|\t|:)\s*/u)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (dashSplit.length >= 2) {
    const left = dashSplit[0] ?? '';
    const right = dashSplit[1] ?? '';
    if (TX_VACANT_RE.test(left) || TX_VACANT_RE.test(right)) {
      return { kind: 'vacant' };
    }
    if (TX_ROLE_RE.test(right)) {
      const p = parseTxPersonName(left);
      if (p !== null) {
        return {
          kind: 'member',
          member: {
            name: p.full,
            first: p.first,
            last: p.last,
            middle: p.middle,
            suffix: p.suffix,
            role: right,
            seatLabel: null,
            termEnd: null,
            origin: 'board_roll',
          },
        };
      }
    }
    if (TX_ROLE_RE.test(left)) {
      const p = parseTxPersonName(right);
      if (p !== null) {
        return {
          kind: 'member',
          member: {
            name: p.full,
            first: p.first,
            last: p.last,
            middle: p.middle,
            suffix: p.suffix,
            role: left,
            seatLabel: null,
            termEnd: null,
            origin: 'board_roll',
          },
        };
      }
    }
  }

  const commaRole = new RegExp(
    String.raw`^(?<left>.+?),\s*(?<role>${TX_ROLE_RE.source})(?:\s*(?:[-–—]\s*(?:present|absent))?)?$`,
    'iu',
  ).exec(cleaned);
  if (commaRole?.groups?.['left'] !== undefined && commaRole.groups['role'] !== undefined) {
    if (TX_VACANT_RE.test(commaRole.groups['left'].trim())) {
      return { kind: 'vacant' };
    }
    const p = parseTxPersonName(commaRole.groups['left']);
    if (p !== null) {
      return {
        kind: 'member',
        member: {
          name: p.full,
          first: p.first,
          last: p.last,
          middle: p.middle,
          suffix: p.suffix,
          role: words(commaRole.groups['role']),
          seatLabel: null,
          termEnd: null,
          origin: 'board_roll',
        },
      };
    }
  }

  return null;
}

function parseDeclaredElectedLine(line: string): TxOrderMember | null {
  const cleaned = words(line)
    .replace(/^[-*•\d.)]+\s*/u, '')
    .trim();
  if (cleaned === '' || TX_VACANT_RE.test(cleaned)) return null;

  // Match optional Place/District/Position/Seat label and optional term year.
  let seatLabel: string | null = null;
  let termEnd: string | null = null;
  let rest = cleaned;

  const termMatch =
    /\b(?:term\s+(?:ending|expires?)\s*:?\s*)?(?:may\s+)?(202[6-9]|203[0-5])\b/iu.exec(rest);
  if (termMatch?.[1] !== undefined) {
    termEnd = `${termMatch[1]}-05-01`;
    rest = rest.replace(termMatch[0], '').trim();
  }

  const seatMatch = /\b((?:Place|Position|Seat|District|Ward)\s+(?:No\.?\s*)?[A-Z0-9-]+)\b/iu.exec(
    rest,
  );
  if (seatMatch?.[1] !== undefined) {
    seatLabel = words(seatMatch[1]);
    rest = rest.replace(seatMatch[0], '').trim();
  }

  // Strip office phrase separators like "- Director" or ", Director" or "Office: Director".
  const parts = rest
    .split(/\s*(?:[-–—:]|\t|,)\s*/u)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  for (const part of parts) {
    const p = parseTxPersonName(part);
    if (p !== null) {
      return {
        name: p.full,
        first: p.first,
        last: p.last,
        middle: p.middle,
        suffix: p.suffix,
        role: null,
        seatLabel,
        termEnd,
        origin: 'declared_elected',
      };
    }
  }
  return null;
}

/**
 * Parses a Texas cancelled-election order PDF text stream.
 * - Rejects certificates-only and plain notices/calls of election.
 * - Skips papers dated before 2025-01-01.
 * - Extracts unopposed candidates declared elected.
 * - Extracts full board roll blocks (`the roll was called` / `The Board composed as follows`) ONLY
 *   when `daySigned >= 2026-01-01`, treating `Vacant` as an empty chair and never inferring board
 *   size from roll count.
 */
export function parseTxCancelledOrderText(
  text: string,
  options?: {
    readonly fallbackSignedDate?: string | undefined;
    readonly fallbackBodyName?: string | undefined;
  },
): TxOrderParseResult {
  const documentKind = classifyTxElectionPaper(text);
  if (documentKind !== 'order_cancelling') {
    return {
      ok: false,
      reason: 'not_cancellation_order',
      documentKind,
      detail: `document classified as ${documentKind}, not an executed cancellation order`,
    };
  }

  const daySigned = extractTxOrderSignedDate(text) ?? options?.fallbackSignedDate ?? null;
  if (daySigned === null) {
    return {
      ok: false,
      reason: 'missing_signed_date',
      detail: 'order prints no parseable signing date',
    };
  }
  if (daySigned < TX_CANCELLED_MIN_ORDER_DATE) {
    return {
      ok: false,
      reason: 'pre_2025_paper',
      detail: `skipping pre-2025 order dated ${daySigned}`,
    };
  }

  const bodyName = extractTxOrderBodyName(text) ?? options?.fallbackBodyName ?? null;
  if (bodyName === null) {
    return {
      ok: false,
      reason: 'missing_body_name',
      detail: 'order text does not identify a governing body name',
    };
  }

  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  // 1. Parse declared-elected unopposed candidates.
  const declaredElected: TxOrderMember[] = [];
  const seenDeclared = new Set<string>();
  const recordDeclared = (parsed: TxOrderMember | null) => {
    if (parsed === null) return;
    const key = nameKey(parsed.first, parsed.last);
    if (key !== null && !seenDeclared.has(key)) {
      seenDeclared.add(key);
      declaredElected.push(parsed);
    }
  };
  let inDeclared = false;
  for (const line of lines) {
    const inlineDecl =
      /hereby\s+declares?\s+(?:that\s+)?(.+?)\s+(?:are|is)\s+(?:hereby\s+)?(?:declared\s+)?elected\b/iu.exec(
        line,
      );
    if (inlineDecl?.[1]) {
      for (const piece of inlineDecl[1].split(/\s*,\s*|\s+and\s+/iu)) {
        recordDeclared(parseDeclaredElectedLine(piece));
      }
      continue;
    }
    if (DECLARED_START_RE.test(line)) {
      inDeclared = true;
      continue;
    }
    if (inDeclared) {
      if (/\b(?:are|is)\s+(?:hereby\s+)?(?:declared\s+)?elected\b/iu.test(line)) {
        const before = line.split(/\b(?:are|is)\s+(?:hereby\s+)?(?:declared\s+)?elected\b/iu)[0];
        if (before) {
          for (const piece of before.split(/\s*,\s*|\s+and\s+/iu)) {
            recordDeclared(parseDeclaredElectedLine(piece));
          }
        }
        inDeclared = false;
        continue;
      }
      if (DECLARED_END_RE.test(line) || ROLL_START_RE.test(line)) {
        inDeclared = false;
        continue;
      }
      recordDeclared(parseDeclaredElectedLine(line));
    }
  }

  // 2. Parse full board roll blocks ONLY from papers dated 2026-01-01 or later!
  const rollUsed = daySigned >= TX_CANCELLED_MIN_ROLL_DATE;
  const rollMembers: TxOrderMember[] = [];
  let rollVacancies = 0;
  if (rollUsed) {
    const seenRoll = new Set<string>();
    let inRoll = false;
    for (const line of lines) {
      if (ROLL_START_RE.test(line)) {
        inRoll = true;
        continue;
      }
      if (inRoll) {
        if (ROLL_END_RE.test(line) || DECLARED_START_RE.test(line)) {
          inRoll = false;
          continue;
        }
        const entry = parseRollLine(line);
        if (entry === null) continue;
        if (entry.kind === 'vacant') {
          rollVacancies += 1;
          continue;
        }
        const key = nameKey(entry.member.first, entry.member.last);
        if (key !== null && !seenRoll.has(key)) {
          seenRoll.add(key);
          rollMembers.push(entry.member);
        }
      }
    }
  }

  // Merge declared elected + 2026+ roll members without duplicate people (declared elected wins metadata).
  const merged: TxOrderMember[] = [...declaredElected];
  const mergedKeys = new Set(
    declaredElected.map((m) => nameKey(m.first, m.last)).filter((k): k is string => k !== null),
  );
  for (const rm of rollMembers) {
    const key = nameKey(rm.first, rm.last);
    if (key !== null && !mergedKeys.has(key)) {
      mergedKeys.add(key);
      merged.push(rm);
    }
  }

  if (merged.length === 0) {
    return {
      ok: false,
      reason: 'no_members_found',
      detail: 'order contained no extractable elected candidates or 2026+ board roll members',
    };
  }

  return {
    ok: true,
    bodyName,
    normalizedBodyName: normalizeTxBodyName(bodyName),
    daySigned,
    documentKind: 'order_cancelling',
    declaredElected,
    rollMembers,
    members: merged,
    rollVacancies,
    inferredBoardSize: null,
    rollUsed,
  };
}

/** Converts a parsed Texas cancelled-election order into zero-PII `DirectoryRow` records. */
export function txCancelledOrderToRows(
  parsed: Extract<TxOrderParseResult, { ok: true }>,
  meta: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow[] {
  const isCity = /^(?:city|town|village)\s+of\b/iu.test(parsed.bodyName);
  const isSchool = /\b(?:independent\s+school\s+district|isd|school\s+district)\b/iu.test(
    parsed.bodyName,
  );
  const kind = isCity ? 'city' : isSchool ? 'school_district' : 'special_district';
  const officeTitle = isSchool
    ? 'Board of Trustees'
    : isCity
      ? 'City Council'
      : 'Board of Directors';

  const out: DirectoryRow[] = [];
  for (const member of parsed.members) {
    const quote = [
      parsed.bodyName,
      `Order Cancelling Election (${parsed.daySigned})`,
      member.origin === 'declared_elected' ? 'Declared Elected' : 'Board Roll',
      member.name,
      ...(member.role !== null ? [member.role] : []),
      ...(member.seatLabel !== null ? [member.seatLabel] : []),
    ].join(' … ');
    if (looksPersonal(quote) || looksPersonal(meta.sourceUrl)) continue;
    out.push(
      directoryRow({
        directory: TX_CANCELLED_ELECTIONS.key,
        unit: {
          state: 'TX',
          kind,
          name: parsed.bodyName,
          county: null,
        },
        officeTitle,
        bodyName: `${parsed.bodyName} ${officeTitle}`,
        // Never infer board size from a roll count!
        bodySize: null,
        holder: {
          full: member.name,
          first: member.first,
          last: member.last,
          middle: member.middle,
          suffix: member.suffix,
          nickname: null,
        },
        role: member.role,
        seat: member.seatLabel,
        termEnd: member.termEnd,
        asOf: parsed.daySigned,
        selection: 'elected',
        sourceUrl: meta.sourceUrl,
        quote,
        readOn: meta.readOn,
      }),
    );
  }
  return cleanRows(out).rows;
}

/** Extracts text lines from a single Texas cancelled-election PDF buffer. */
export async function extractTxOrderPdfText(raw: Uint8Array): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = words(item.str);
      if (str === '') continue;
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row === undefined) rows.push({ y, items: [{ x, str }] });
      else row.items.push({ x, str });
    }
    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const line = row.items
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (line !== '') lines.push(line);
    }
  }
  return lines.join('\n');
}

/**
 * Live reader for curated single-file Texas cancelled-election order PDFs (never requests folder
 * listings; streams PDFs in memory with `transientStream: true`).
 */
export async function readTxCancelledElections(
  ctx: RunContext,
  papers: readonly TxOrderPaperEntry[] = TX_CANCELLED_ELECTION_PAPERS,
): Promise<DirectoryRead> {
  const rows: DirectoryRow[] = [];
  const failedUrls: string[] = [];
  let fetched = 0;

  for (const paper of papers) {
    if (paper.daySigned < TX_CANCELLED_MIN_ORDER_DATE) {
      continue;
    }
    try {
      assertSingleTxOrderPaperUrl(paper.url);
    } catch {
      continue;
    }
    const chunks: Uint8Array[] = [];
    const res = await ctx.fetcher.stream(
      {
        url: paper.url,
        state: 'TX',
        class: 'crawl',
        transientStream: true,
        maxBytes: 6_000_000,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (res.kind !== 'streamed' || res.status !== 200 || res.aborted) {
      failedUrls.push(paper.url);
      continue;
    }
    fetched += 1;
    try {
      const text = await extractTxOrderPdfText(new Uint8Array(Buffer.concat(chunks)));
      const parsed = parseTxCancelledOrderText(text, {
        fallbackSignedDate: paper.daySigned,
        fallbackBodyName: paper.expectedBody,
      });
      if (!parsed.ok) {
        continue;
      }
      rows.push(...txCancelledOrderToRows(parsed, { sourceUrl: paper.url, readOn: ctx.today }));
    } catch {
      failedUrls.push(paper.url);
    }
  }

  if (fetched === 0 && papers.length > 0) {
    return readFailure(TX_CANCELLED_ELECTIONS.key, {
      kind: 'fetch_error',
      url: failedUrls[0] ?? TX_CANCELLED_ELECTIONS.url,
    });
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: TX_CANCELLED_ELECTIONS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, fetched, cleaned.droppedContact, 0),
    refused: [],
    failed: failedUrls,
    unreadLines: [],
  };
}
