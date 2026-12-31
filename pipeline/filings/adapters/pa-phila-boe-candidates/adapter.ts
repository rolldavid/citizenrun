// Philadelphia Board of Ethics candidate information register adapter (`pa-phila-boe-candidates`, DN-54):
// discovers the current dated `BOE-candidate-information-<yyyy>.pdf` link from the Philadelphia
// Board of Ethics candidate information page (handling timestamped paths such as
// `/media/20261216145518/BOE-candidate-information-2027.pdf`), extracts PDF text strictly in memory
// via `extractPdfLines` / `extractPdfText`, strips all committee mailing addresses, emails, and
// phones before storing a sanitized v1 JSON snapshot, and marks every candidate strictly as
// `committee_registered` (pre-filing ethics/finance registration — NEVER `'filed'`).
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { PdfUnreadable, extractPdfLines, extractPdfText } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const PA_PHILA_BOE_SOURCE_ID = 'pa-phila-boe-candidates';
export const PA_PHILA_BOE_STATE = 'PA';
export const PA_PHILA_BOE_INDEX_URL =
  'https://www.phila.gov/documents/reported-candidate-committee-campaign-finance-information/';
export const PA_PHILA_BOE_ALLOWED_HOSTS: readonly string[] = ['www.phila.gov', 'phila.gov'];

const PDF_MAX_BYTES = 20_000_000;

export type PhilaBoeDiscoveredPdf = {
  readonly url: string;
  readonly electionYear: number;
  readonly mediaTimestamp: string | null;
  readonly editionDate: string | null;
};

/** One contact-free Philadelphia Board of Ethics candidate record stored in the sanitized snapshot. */
export type PhilaBoeCandidateRecord = {
  readonly candidateName: string;
  readonly office: string;
  readonly district: string | null;
  readonly party: string | null;
  readonly electionYear: number;
  readonly editionDate: string | null;
  readonly sourceUrl: string;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly sourceUrl: string;
  readonly editionDate: string | null;
  readonly electionYear: number;
  readonly records: readonly PhilaBoeCandidateRecord[];
};

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const STREET_TAIL_RE =
  /(?:,?\s+(?:\d{1,6}\s+[A-Za-z0-9.'# -]+?\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Boulevard|Cir(?:cle)?|Way|Pl(?:ace)?|Pkwy|Parkway|Sq(?:uare)?)\b.*|P\.?\s*O\.?\s*Box\s+\d+.*))$/iu;
const PA_CITY_ZIP_TAIL_RE = /,?\s+[A-Za-z .'-]+,\s*(?:PA|Pennsylvania)\s+\d{5}(?:-\d{4})?.*$/iu;

const PHILA_OFFICE_RE =
  /\b(?:mayor|city\s+council(?:\s+(?:at[\s-]large|district\s+\d+|\d+(?:st|nd|rd|th)\s+district))?|council(?:member)?(?:\s+(?:at[\s-]large|district\s+\d+))?|sheriff|city\s+commissioner|register\s+of\s+wills|city\s+controller|district\s+attorney|clerk\s+of\s+quarter\s+sessions|court\s+of\s+common\s+pleas|municipal\s+court)\b/iu;
const DISTRICT_RE = /\b(at[\s-]large|district\s+\d+|\d+(?:st|nd|rd|th)\s+district)\b/iu;
const PARTY_TOKEN_RE =
  /^(?:Democratic|Democrat|Republican|Independent|Green|Libertarian|Working Families|Nonpartisan|D|R|I|G|L|WF|NP)$/iu;
const HEADER_NOISE_RE =
  /^(?:board\s+of\s+ethics|city\s+of\s+philadelphia|candidate\s+information|page\s+\d+|updated|as\s+of|candidate\s+name\s+|office\s+sought|political\s+committee|committee\s+name|treasurer)/iu;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

/** Strips committee mailing addresses, PO boxes, city/state/ZIP tails, emails, and phones in memory. */
export function stripPhilaBoePersonalData(raw: string): string {
  let out = raw.replace(EMAIL_RE, '').replace(PHONE_RE, '');
  out = out.replace(STREET_TAIL_RE, '');
  out = out.replace(PA_CITY_ZIP_TAIL_RE, '');
  return clean(out)
    .replace(/[,;|]+$/u, '')
    .trim();
}

/** Extracts an ISO edition date from a `/media/YYYYMMDDHHMMSS/...` URL timestamp or PDF text. */
export function extractPhilaBoeEditionDate(text: string, url = ''): string | null {
  const named =
    /(?:as\s+of|updated|revised|edition(?:\s+of)?)\s*:?\s*(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(20\d{2})/iu.exec(
      text.slice(0, 2000),
    );
  if (named !== null) {
    const m = MONTHS[(named[1] ?? '').toLowerCase()];
    if (m !== undefined) {
      const iso = validIsoDate(Number(named[3]), m, Number(named[2]));
      if (iso !== null) return iso;
    }
  }
  const mdy = /(?:as\s+of|updated|revised)\s*:?\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})/iu.exec(
    text.slice(0, 2000),
  );
  if (mdy !== null) {
    const iso = validIsoDate(Number(mdy[3]), Number(mdy[1]), Number(mdy[2]));
    if (iso !== null) return iso;
  }
  const mediaTs = /\/media\/(20\d{2})(\d{2})(\d{2})\d{6}\//u.exec(url);
  if (mediaTs !== null) {
    return validIsoDate(Number(mediaTs[1]), Number(mediaTs[2]), Number(mediaTs[3]));
  }
  return null;
}

/**
 * Discovers dated `BOE-candidate-information-<yyyy>.pdf` links from the Philadelphia Board of
 * Ethics candidate information index page on `www.phila.gov`, choosing the newest edition for
 * `targetYear` (or newest upcoming year >= `minYear`).
 */
export function discoverPhilaBoePdfLinks(
  html: string,
  pageUrl: string = PA_PHILA_BOE_INDEX_URL,
  minYear = 2027,
): PhilaBoeDiscoveredPdf[] {
  const $ = load(html);
  const allowed = new Set(PA_PHILA_BOE_ALLOWED_HOSTS.map((h) => h.toLowerCase()));
  const byUrl = new Map<string, PhilaBoeDiscoveredPdf>();

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) continue;
    const path = decodeURIComponent(resolved.pathname);
    if (!/\.pdf$/iu.test(path)) continue;
    const linkText = clean($(el).text());
    const hay = `${path} ${linkText}`;
    if (!/boe[-_ ]?candidate[-_ ]?information|candidate[-_ ]?information/iu.test(hay)) {
      continue;
    }
    const yearMatch = /\b(20\d{2})\b/u.exec(path) ?? /\b(20\d{2})\b/u.exec(linkText);
    if (yearMatch === null) continue;
    const electionYear = Number(yearMatch[1]);
    if (electionYear < minYear) continue;

    const tsMatch = /\/media\/(\d{14})\//u.exec(path);
    const mediaTimestamp = tsMatch?.[1] ?? null;
    const editionDate = extractPhilaBoeEditionDate('', resolved.href);
    byUrl.set(resolved.href, {
      url: resolved.href,
      electionYear,
      mediaTimestamp,
      editionDate,
    });
  }

  return [...byUrl.values()].sort(
    (a, b) =>
      b.electionYear - a.electionYear ||
      byteOrder(b.mediaTimestamp ?? '', a.mediaTimestamp ?? '') ||
      byteOrder(a.url, b.url),
  );
}

/**
 * Parses lines extracted from `BOE-candidate-information-<yyyy>.pdf` into contact-free candidate
 * records, stripping committee mailing addresses, emails, and phones immediately.
 */
export function parsePhilaBoePdfText(
  text: string,
  meta: { readonly sourceUrl: string; readonly electionYear: number },
): {
  readonly editionDate: string | null;
  readonly electionYear: number;
  readonly records: readonly PhilaBoeCandidateRecord[];
} {
  const yearInText =
    /\b(20\d{2})\s+(?:Municipal|Primary|General)?\s*Candidate\s+Information\b/iu.exec(
      text.slice(0, 1500),
    );
  const electionYear = yearInText !== null ? Number(yearInText[1]) : meta.electionYear;
  const editionDate = extractPhilaBoeEditionDate(text, meta.sourceUrl);

  const records: PhilaBoeCandidateRecord[] = [];
  const seen = new Set<string>();
  let currentOffice = '';

  for (const rawLine of text.split(/\r?\n|\f/u)) {
    const trimmed = clean(rawLine);
    if (
      trimmed === '' ||
      HEADER_NOISE_RE.test(trimmed) ||
      /^\d+$/u.test(trimmed) ||
      /\bwithdrew\s+from\b/iu.test(trimmed)
    ) {
      continue;
    }

    // Wrapped district continuation line such as `(District 1)\tCommittee Name` -> attach to last record.
    const wrappedDistrict =
      /^\((at[\s-]large|district\s+\d+|\d+(?:st|nd|rd|th)\s+district)\)(?:\t|\s{2,}|$)/iu.exec(
        rawLine.trim(),
      );
    if (wrappedDistrict !== null) {
      const prev = records[records.length - 1];
      if (prev !== undefined && prev.district === null) {
        records[records.length - 1] = {
          ...prev,
          district: clean(wrappedDistrict[1]),
        };
      }
      continue;
    }

    // Tab- or multi-space-separated tabular rows:
    // Candidate Name \t Office \t Party \t Committee Name \t Committee Address / Email / Phone
    const cols = rawLine
      .split(/\t|\s{2,}/u)
      .map(clean)
      .filter(Boolean);

    if (cols.length >= 2) {
      let officeIdx = cols.findIndex((c) => PHILA_OFFICE_RE.test(c));
      if (officeIdx === -1 && currentOffice !== '') {
        officeIdx = -2;
      }
      if (officeIdx !== -1) {
        const rawOffice = officeIdx >= 0 ? (cols[officeIdx] ?? '') : currentOffice;
        const office = clean(PHILA_OFFICE_RE.exec(rawOffice)?.[0] ?? rawOffice);
        const districtMatch = DISTRICT_RE.exec(rawOffice);
        const district = districtMatch !== null ? clean(districtMatch[1]) : null;

        let candidateName = '';
        let party: string | null = null;
        for (let i = 0; i < cols.length; i += 1) {
          if (i === officeIdx) continue;
          const cell = cols[i] ?? '';
          if (PARTY_TOKEN_RE.test(cell)) {
            if (party === null) party = cell;
            continue;
          }
          if (candidateName === '') {
            const cleaned = stripPhilaBoePersonalData(cell);
            if (
              cleaned !== '' &&
              !cleaned.startsWith('(') &&
              !DISTRICT_RE.test(cleaned) &&
              !looksPersonal(cleaned) &&
              !/\b(?:committee|friends\s+of|for\s+phila|pac\b|for\s+mayor|for\s+council|n\/a)\b/iu.test(
                cleaned,
              ) &&
              cleaned.split(/\s+/u).length >= 2
            ) {
              candidateName = cleaned;
            }
          }
        }

        if (candidateName !== '' && office !== '') {
          const key = `${candidateName.toLowerCase()}|${office.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            records.push({
              candidateName,
              office,
              district,
              party,
              electionYear,
              editionDate,
              sourceUrl: meta.sourceUrl,
            });
          }
          continue;
        }
      }
    }

    // Section heading layout (Office heading followed by candidate lines).
    if (PHILA_OFFICE_RE.test(trimmed) && cols.length === 1) {
      currentOffice = trimmed;
      continue;
    }
  }

  return {
    editionDate,
    electionYear,
    records: [...records].sort(
      (a, b) => byteOrder(a.office, b.office) || byteOrder(a.candidateName, b.candidateName),
    ),
  };
}

/** Pure: parses the sanitized Philadelphia BOE v1 JSON snapshot into `committee_registered` rows. */
export function parsePhilaBoeCandidates(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw)) as unknown;
  } catch {
    throw new FilingFormatError('Philadelphia BOE snapshot is not valid JSON');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('Philadelphia BOE snapshot does not match version 1 schema');
  }

  const snapshot = parsed as SanitizedSnapshot;
  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  let errors = 0;
  let withheld = 0;

  for (const rec of snapshot.records) {
    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }
    let sourceUrl: string;
    try {
      sourceUrl = new URL(rec.sourceUrl).href;
    } catch {
      errors += 1;
      continue;
    }
    if (rec.party !== null && rec.party !== '') {
      partyLabels.add(rec.party);
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';

    // Strictly `committee_registered` (pre-filing ethics/finance registration — NEVER `filed`).
    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: rec.office,
      district_text: rec.district,
      jurisdiction_text: 'Philadelphia',
      party: rec.party === null ? null : filingParty(rec.party),
      filed_on: null,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: PA_PHILA_BOE_STATE,
      source: PA_PHILA_BOE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const plain = JSON.stringify({ row, electionKind, officeHint: null });
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) errors += 1;
      continue;
    }
    seen.set(key, plain);
    rows.push({ row, electionKind, officeHint: null, facts: [] });
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: ['committee_registered'],
    withheld,
    ...(rows.length === 0 && errors === 0 ? { listedEmpty: true } : {}),
  };
}

function mapPhilaRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') return new FilingFetchError('challenge');
  if (answer.kind === 'disallowed') return new FilingFetchError('disallowed');
  if (answer.kind === 'error' && answer.status === 403) return new FilingFetchError('disallowed');
  return new FilingFetchError('fetch_failed');
}

/**
 * Discovers the latest `BOE-candidate-information-<yyyy>.pdf` on `www.phila.gov`, extracts text
 * strictly in memory via `extractPdfLines`, strips all committee contact data, and stores a
 * deterministic v1 JSON snapshot (returning null on identical same-day re-run).
 */
export async function fetchPhilaBoeCandidates(
  ctx: AdapterContext,
  opts: {
    readonly indexUrl?: string;
    readonly minYear?: number;
    readonly extractText?: (bytes: Uint8Array, url: string) => Promise<string>;
  } = {},
): Promise<RawSnapshot | null> {
  const indexUrl = opts.indexUrl ?? PA_PHILA_BOE_INDEX_URL;
  const minYear = opts.minYear ?? Math.max(2027, ctx.run.now.getUTCFullYear());

  const indexResp = await readInMemory(
    ctx.run.fetcher,
    {
      url: indexUrl,
      class: 'adapter',
      method: 'GET',
      state: PA_PHILA_BOE_STATE,
      purpose: `snapshot:${PA_PHILA_BOE_SOURCE_ID}`,
    },
    PAGE_MAX_BYTES,
  );
  if (indexResp.kind !== 'read') {
    throw mapPhilaRefusal(indexResp);
  }

  const indexHtml = Buffer.from(indexResp.bytes).toString('utf8');
  const discovered = discoverPhilaBoePdfLinks(indexHtml, indexUrl, minYear);
  const target = discovered[0];
  if (target === undefined) {
    throw new FilingFetchError(
      'fetch_failed',
      'no Philadelphia BOE candidate information PDF link found',
    );
  }

  const pdfResp = await readInMemory(
    ctx.run.fetcher,
    {
      url: target.url,
      class: 'adapter',
      method: 'GET',
      state: PA_PHILA_BOE_STATE,
      purpose: `snapshot:${PA_PHILA_BOE_SOURCE_ID}`,
    },
    PDF_MAX_BYTES,
  );
  if (pdfResp.kind !== 'read') {
    throw mapPhilaRefusal(pdfResp);
  }

  let extractedText: string;
  if (opts.extractText !== undefined) {
    extractedText = await opts.extractText(pdfResp.bytes, target.url);
  } else {
    try {
      extractedText = (await extractPdfLines(pdfResp.bytes)).text;
    } catch (err) {
      if (err instanceof PdfUnreadable) {
        try {
          extractedText = (await extractPdfText(pdfResp.bytes, target.url)).text;
        } catch {
          throw new FilingFetchError('fetch_failed', 'Philadelphia BOE PDF could not be read');
        }
      } else {
        throw err;
      }
    }
  }

  const parsed = parsePhilaBoePdfText(extractedText, {
    sourceUrl: target.url,
    electionYear: target.electionYear,
  });

  const payload: SanitizedSnapshot = {
    version: 1,
    sourceUrl: target.url,
    editionDate: parsed.editionDate ?? target.editionDate,
    electionYear: parsed.electionYear,
    records: parsed.records,
  };
  const body = new Uint8Array(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: PA_PHILA_BOE_STATE,
    source: PA_PHILA_BOE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: target.url,
    status: 200,
    parts: [indexUrl, target.url],
  });
}

export const paPhilaBoeCandidates: FilingAdapter = {
  id: PA_PHILA_BOE_SOURCE_ID,
  state: PA_PHILA_BOE_STATE,
  class: 'single_file',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchPhilaBoeCandidates,
  parse: parsePhilaBoeCandidates,
};
