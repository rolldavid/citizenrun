// Maine 2027 spring town candidate filing adapters (`me-penobscot-2027` and `me-limington-2027`).
// Watches the verified official town news pages for Penobscot and Limington, discovers any
// published 2027 candidate list or annual town meeting warrant posted on the same host, preserves
// distinct term lengths and combined Selectperson/Assessor/Board of Overseers roles, strips all
// personal contact PII transiently in memory, and never invents an election date before one is
// printed by the town.
import { load } from 'cheerio';
import { EMAIL, PHONE, STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { extractCandidatePdfText } from '../table/parse.ts';

export const ME_PENOBSCOT_2027_SOURCE_ID = 'me-penobscot-2027';
export const ME_PENOBSCOT_2027_URL =
  'https://penobscotmaine.org/news/town-of-penobscot-nomination-papers-available';

export const ME_LIMINGTON_2027_SOURCE_ID = 'me-limington-2027';
export const ME_LIMINGTON_2027_URL = 'https://limingtonmaine.gov/news/info-for-limington-residents';

const ME_STATE = 'ME';
const MAX_BYTES = 5_000_000;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const CANDIDATE_LIST_LINK_RE =
  /\b(?:candidate|candidates|sample\s+ballot|town\s+meeting\s+warrant|annual\s+town\s+meeting|2027\s+.*(?:election|ballot|warrant|candidate))\b/iu;

const ELECTION_DATE_CONTEXT_RE =
  /(?:annual\s+town\s+(?:meeting|election)|town\s+(?:meeting|election)\s+(?:will\s+be\s+held\s+on|is\s+scheduled\s+for|day|date)|election\s+day|polls?\s+(?:will\s+be\s+)?open)\b[^.\n]{0,80}?\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(2027)\b/iu;

const OFFICE_HEADING_RE =
  /^(?:(Select\s*person\s*\/?\s*Assessor\s*(?:\/|,?\s*and)?\s*(?:Board\s+of\s+)?Overseer(?:s)?|Select\s*board|Selectman|Selectmen|School\s+Committee(?:\s+Member)?|Finance\s+Committee|Planning\s+Board(?:\s+Member)?|(?:Davis\s+Memorial\s+)?Library\s+Trustee|Town\s+Clerk|Town\s+Treasurer|Road\s+Commissioner|Budget\s+Committee|Moderator))\b/iu;

const TERM_YEARS_RE = /\b(\d+)\s*[- ]?year\s+terms?\b/iu;

const NON_PERSON_RE =
  /^(?:nomination\s+papers|deadline|holiday\s+hours|closed|latest\s+news|view\s+all|rss\s+feed|notice|call\s+\d|dog\s+registrations?|transfer\s+station|hunting|calendar|none|vacant|no\s+candidates?|write[- ]in|positions?\b|\d+\s+(?:seat|position|year|select))/iu;

export type MeTownCandidateEntry = {
  readonly officeTitle: string;
  readonly termYears: number | null;
  readonly candidateName: string;
};

export type MeTown2027Snapshot = {
  readonly version: 1;
  readonly townName: string;
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly electionDate: string | null;
  readonly candidates: readonly MeTownCandidateEntry[];
};

function cleanWords(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function hasContactPii(value: string): boolean {
  return (
    EMAIL.test(value) || PHONE.test(value) || STREET_ADDRESS.test(value) || looksPersonal(value)
  );
}

function streamError(
  result: Exclude<StreamResult, { kind: 'streamed' | 'not_modified' }>,
): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

/** Extracts an explicit 2027 annual town meeting / election date from notice or warrant text. */
export function extractMeTownElectionDate(text: string): string | null {
  const match = ELECTION_DATE_CONTEXT_RE.exec(text);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const month = MONTHS[match[1].toLowerCase()];
  if (month === undefined) return null;
  const day = match[2].padStart(2, '0');
  return `${match[3]}-${month}-${day}`;
}

/** Discovers a same-host linked candidate list or 2027 town meeting warrant URL, if posted. */
export function discoverMeTownCandidateListUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  let baseHost: string;
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }

  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^(?:javascript|mailto|tel):/i.test(href)) {
      continue;
    }
    const text = cleanWords($(el).text());
    if (!CANDIDATE_LIST_LINK_RE.test(`${text} ${href}`)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
    const host = resolved.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== baseHost) continue;
    if (resolved.toString() === baseUrl) continue;
    return resolved.toString();
  }
  return null;
}

function normalizeMeOfficeTitle(raw: string): string {
  const cleaned = cleanWords(raw.replace(/[:–—-]+$/u, ''));
  if (/select\s*person.*assessor.*overseer/iu.test(cleaned)) {
    return 'Selectperson/Assessor/Board of Overseers';
  }
  if (/^school\s+committee/iu.test(cleaned)) return 'School Committee';
  if (/^finance\s+committee/iu.test(cleaned)) return 'Finance Committee';
  if (/^planning\s+board/iu.test(cleaned)) return 'Planning Board';
  if (/library\s+trustee/iu.test(cleaned)) return 'Davis Memorial Library Trustee';
  return cleaned;
}

function cleanCandidateName(raw: string): string | null {
  let text = cleanWords(raw);
  if (text === '' || text.length < 3 || text.length > 80) return null;
  if (NON_PERSON_RE.test(text) || hasContactPii(text)) return null;
  text = cleanWords(
    text
      .replace(/\s*\(?\b(?:incumbent|filed|certified|qualified)\b\)?/giu, '')
      .replace(/^[•\-–—*]\s*/u, '')
      .replace(/\s*\*+$/u, ''),
  );
  if (text === '' || /\d|@|https?:\/\/|www\./iu.test(text)) return null;
  if (NON_PERSON_RE.test(text) || OFFICE_HEADING_RE.test(text) || hasContactPii(text)) return null;
  const tokens = text.split(/\s+/u).filter((t) => /^[A-Za-z][A-Za-z.'-]*$/u.test(t));
  if (tokens.length < 2 || tokens.length > 5) return null;
  return text;
}

/**
 * Parses filed candidate entries from a Maine town candidate list or warrant text.
 * Does NOT treat opening notices (which list seat counts and terms without candidate names) as
 * candidates.
 */
export function parseMeTownCandidatesLines(lines: readonly string[]): {
  readonly electionDate: string | null;
  readonly candidates: readonly MeTownCandidateEntry[];
} {
  const fullText = lines.join('\n');
  const electionDate = extractMeTownElectionDate(fullText);
  const candidates: MeTownCandidateEntry[] = [];
  const seen = new Set<string>();

  let currentOffice: { title: string; termYears: number | null } | null = null;

  const pushCandidate = (
    office: { title: string; termYears: number | null },
    rawName: string,
  ): void => {
    const clean = cleanCandidateName(rawName);
    if (clean === null) return;
    const key = `${office.title.toLowerCase()}|${String(office.termYears ?? '')}|${clean.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      officeTitle: office.title,
      termYears: office.termYears,
      candidateName: clean,
    });
  };

  for (const rawLine of lines) {
    const line = cleanWords(rawLine);
    if (line === '') continue;

    // Tabular row: "Office | Term | Candidate" or "Office | Candidate"
    if (line.includes('|') || line.includes('\t')) {
      const cols = rawLine
        .split(/\t|\s*\|\s*/u)
        .map((c) => cleanWords(c))
        .filter((c) => c !== '');
      if (cols.length >= 2 && OFFICE_HEADING_RE.test(cols[0] ?? '')) {
        const title = normalizeMeOfficeTitle(cols[0] ?? '');
        const termMatch = TERM_YEARS_RE.exec(cols.join(' '));
        const termYears = termMatch?.[1] ? Number(termMatch[1]) : null;
        const nameCol = cols[cols.length - 1] ?? '';
        pushCandidate({ title, termYears }, nameCol);
        continue;
      }
    }

    // Inline "Office (3-year term): Jane Sample, John Example"
    const colon = /^([^:]{3,80}):\s*(.+)$/u.exec(line);
    if (colon?.[1] && colon[2] && OFFICE_HEADING_RE.test(colon[1])) {
      const title = normalizeMeOfficeTitle(colon[1]);
      const termMatch = TERM_YEARS_RE.exec(colon[1]);
      const termYears = termMatch?.[1] ? Number(termMatch[1]) : null;
      currentOffice = { title, termYears };
      for (const piece of colon[2].split(/;|,/u)) {
        pushCandidate(currentOffice, piece);
      }
      continue;
    }

    if (OFFICE_HEADING_RE.test(line)) {
      const title = normalizeMeOfficeTitle(line);
      const termMatch = TERM_YEARS_RE.exec(line);
      const termYears = termMatch?.[1] ? Number(termMatch[1]) : null;
      currentOffice = { title, termYears };
      continue;
    }

    if (NON_PERSON_RE.test(line)) {
      currentOffice = null;
      continue;
    }

    if (currentOffice !== null) {
      pushCandidate(currentOffice, line);
    }
  }

  return { electionDate, candidates };
}

/** Parses HTML content of a Maine town news/elections page into structured candidate lines. */
export function parseMeTownCandidatesHtml(html: string): {
  readonly electionDate: string | null;
  readonly candidates: readonly MeTownCandidateEntry[];
} {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();
  const root =
    $('main').length > 0 ? $('main') : $('article').length > 0 ? $('article') : $('body');
  const lines: string[] = [];

  root.find('table tr').each((_i, tr) => {
    const cells = $(tr)
      .children('th, td')
      .map((_j, td) => cleanWords($(td).text()))
      .get()
      .filter((c) => c !== '');
    if (cells.length >= 2) lines.push(cells.join(' | '));
  });

  root.find('h1, h2, h3, h4, p, li').each((_i, el) => {
    const text = cleanWords($(el).text());
    if (text !== '') lines.push(text);
  });

  return parseMeTownCandidatesLines(lines);
}

function isSnapshotEnvelope(value: unknown): value is MeTown2027Snapshot {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj['version'] === 1 &&
    typeof obj['townName'] === 'string' &&
    typeof obj['sourceId'] === 'string' &&
    typeof obj['sourceUrl'] === 'string' &&
    (obj['electionDate'] === null || typeof obj['electionDate'] === 'string') &&
    Array.isArray(obj['candidates'])
  );
}

/** Pure synchronous parser for `me-penobscot-2027` and `me-limington-2027` snapshots. */
export function parseMeTown2027Snapshot(
  raw: Uint8Array,
  defaults: { readonly sourceId: string; readonly townName: string; readonly sourceUrl: string },
): ParseResult {
  const text = new TextDecoder('utf-8').decode(raw);
  let snapshot: MeTown2027Snapshot;

  if (text.trimStart().startsWith('{')) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new FilingFormatError(`invalid ${defaults.sourceId} snapshot JSON`);
    }
    if (!isSnapshotEnvelope(parsedJson)) {
      throw new FilingFormatError(`unexpected ${defaults.sourceId} snapshot envelope`);
    }
    snapshot = parsedJson;
  } else {
    const parsed = parseMeTownCandidatesHtml(text);
    snapshot = {
      version: 1,
      townName: defaults.townName,
      sourceId: defaults.sourceId,
      sourceUrl: defaults.sourceUrl,
      electionDate: parsed.electionDate,
      candidates: parsed.candidates,
    };
  }

  if (snapshot.electionDate === null) {
    return {
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    };
  }

  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();

  for (const entry of snapshot.candidates) {
    if (hasContactPii(entry.candidateName) || hasContactPii(entry.officeTitle)) continue;
    const officeText =
      entry.termYears !== null
        ? `${entry.officeTitle} (${String(entry.termYears)}-Year Term)`
        : entry.officeTitle;
    const key = filingKey({
      state: ME_STATE,
      source: snapshot.sourceId,
      electionDate: snapshot.electionDate,
      officeText: `${snapshot.townName} — ${officeText}`,
      rawName: entry.candidateName,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const parts = nameParts(entry.candidateName, 'first_last');
    const row: AllowedFilingRow = {
      name: entry.candidateName,
      first_name: parts.first_name,
      middle_name: parts.middle_name,
      last_name: parts.last_name,
      suffix: parts.suffix,
      office_text: officeText,
      district_text: null,
      jurisdiction_text: snapshot.townName,
      party: null,
      status: 'filed',
      filed_on: null,
      election_date: snapshot.electionDate,
      source_url: snapshot.sourceUrl,
    };
    rows.push({
      row,
      officeHint: null,
      electionKind: 'general',
      facts: [],
    });
  }

  return {
    rows,
    errors: 0,
    partyLabels: [],
    statusLabels: rows.length > 0 ? ['filed'] : [],
  };
}

async function streamUrl(
  fetcher: Fetcher,
  url: string,
  purpose: string,
): Promise<{
  readonly bytes: Uint8Array;
  readonly finalUrl: string;
  readonly status: number;
} | null> {
  const chunks: Uint8Array[] = [];
  const res = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: ME_STATE,
      purpose,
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
  if (res.kind === 'not_modified') return null;
  if (res.kind !== 'streamed') throw streamError(res);
  if (res.aborted || res.status !== 200) throw new FilingFetchError('fetch_failed');
  return {
    bytes: new Uint8Array(Buffer.concat(chunks)),
    finalUrl: res.finalUrl,
    status: res.status,
  };
}

function createMeTown2027Adapter(
  config: { readonly sourceId: string; readonly townName: string; readonly url: string },
  deps: { fetcher: Fetcher | null },
): FilingAdapter {
  return {
    id: config.sourceId,
    state: ME_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: async (ctx: AdapterContext): Promise<RawSnapshot | null> => {
      const fetcher = deps.fetcher ?? ctx.run.fetcher;
      const page = await streamUrl(fetcher, config.url, `snapshot:${config.sourceId}`);
      if (page === null) return null;

      const html = new TextDecoder('utf-8').decode(page.bytes);
      let parsed = parseMeTownCandidatesHtml(html);
      let effectiveUrl = page.finalUrl;

      const linkedUrl = discoverMeTownCandidateListUrl(html, page.finalUrl);
      if (linkedUrl !== null) {
        try {
          const linked = await streamUrl(fetcher, linkedUrl, `snapshot:${config.sourceId}:linked`);
          if (linked !== null) {
            const linkedParsed = isPdfBytes(linked.bytes)
              ? parseMeTownCandidatesLines(
                  (await extractCandidatePdfText(linked.bytes)).split(/\r?\n/u),
                )
              : parseMeTownCandidatesHtml(new TextDecoder('utf-8').decode(linked.bytes));
            if (linkedParsed.candidates.length > 0 || linkedParsed.electionDate !== null) {
              parsed = {
                electionDate: linkedParsed.electionDate ?? parsed.electionDate,
                candidates:
                  linkedParsed.candidates.length > 0 ? linkedParsed.candidates : parsed.candidates,
              };
              effectiveUrl = linked.finalUrl;
            }
          }
        } catch {
          // Keep notice snapshot if the linked document is temporarily unavailable.
        }
      }

      const envelope: MeTown2027Snapshot = {
        version: 1,
        townName: config.townName,
        sourceId: config.sourceId,
        sourceUrl: effectiveUrl,
        electionDate: parsed.electionDate,
        candidates: parsed.candidates,
      };
      return putRawSnapshot(ctx.run.bucket, {
        state: ME_STATE,
        source: config.sourceId,
        now: ctx.run.now,
        ext: 'txt',
        body: new Uint8Array(Buffer.from(JSON.stringify(envelope), 'utf8')),
        url: effectiveUrl,
        status: page.status,
      });
    },
    parse: (raw) =>
      parseMeTown2027Snapshot(raw, {
        sourceId: config.sourceId,
        townName: config.townName,
        sourceUrl: config.url,
      }),
  };
}

export function createMePenobscot2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return createMeTown2027Adapter(
    {
      sourceId: ME_PENOBSCOT_2027_SOURCE_ID,
      townName: 'Penobscot',
      url: ME_PENOBSCOT_2027_URL,
    },
    deps,
  );
}

export function createMeLimington2027(deps: { fetcher: Fetcher | null }): FilingAdapter {
  return createMeTown2027Adapter(
    {
      sourceId: ME_LIMINGTON_2027_SOURCE_ID,
      townName: 'Limington',
      url: ME_LIMINGTON_2027_URL,
    },
    deps,
  );
}

/** Registered Town of Penobscot, Maine 2027 spring town filing adapter. */
export const mePenobscot2027: FilingAdapter = createMePenobscot2027({ fetcher: null });

/** Registered Town of Limington, Maine 2027 spring town filing adapter. */
export const meLimington2027: FilingAdapter = createMeLimington2027({ fetcher: null });
