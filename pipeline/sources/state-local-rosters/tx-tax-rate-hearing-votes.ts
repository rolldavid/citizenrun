// Texas water district tax-rate public hearing notice named-vote reader
// (`tx-tax-rate-hearing-votes`, DN-177).
//
// Under Tex. Water Code § 49.236(a)(1), Texas water districts (including small water districts)
// publish a "Notice of Public Hearing on Tax Rate" listing how each board member voted on the
// *proposed* tax rate (`FOR`, `AGAINST`, `PRESENT and not voting`, `ABSENT`).
//
// Strict DN-177 invariants enforced here:
// 1. Every vote carries `voteKind: 'proposed_tax_rate'` and `isFinalAdoption: false` (never
//    final tax-rate adoption).
// 2. When a notice prints last names only, attach a vote ONLY when the last name uniquely
//    matches one director on `knownBoardDirectors`; leave ambiguous or unknown last names
//    unattached, and NEVER seat a new person from a tax-rate hearing notice.
// 3. Discovers HTML and PDF notices on both the five shared WordPress district directories
//    (`TX_DISTRICT_DIRECTORY_HOSTS`) and district own websites, streamed transiently in memory.
// 4. Strips all personal contact details immediately at parse.
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { stripRollCallTitle, surnameKey } from '../../records/roll-call-text.ts';
import { TX_DISTRICT_DIRECTORY_HOSTS } from './tx-district-directories.ts';
import { failureOf, words } from './types.ts';
import type { DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-tax-rate-hearing-votes'] as const;
export const TX_TAX_RATE_HEARING_VOTES_KEY = 'tx-tax-rate-hearing-votes';

export const TX_TAX_RATE_HEARING_VOTES_SOURCE: DirectorySource = {
  key: TX_TAX_RATE_HEARING_VOTES_KEY,
  state: 'TX',
  name: 'Texas Water District Tax-Rate Hearing Notice Record Votes',
  publisher: 'Texas water districts publishing notices under Tex. Water Code § 49.236(a)(1)',
  url: 'https://districtdirectory.org/',
  hosts: [...TX_DISTRICT_DIRECTORY_HOSTS],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://districtdirectory.org/',
    sentence:
      'Public Texas water district Notices of Public Hearing on Tax Rate published under Tex. Water Code § 49.236(a)(1) on shared district directories and district websites; streamed transiently in memory with all personal contact details stripped.',
    readOn: '2026-12-30',
  },
  fields: ['bodyName', 'asOf'],
  notes:
    'Discovers and parses HTML and PDF "Notice of Public Hearing on Tax Rate" documents across the five shared WP district directories and district own websites. Marks every record vote as proposed_tax_rate with isFinalAdoption: false, attaches last-name-only voters only on unique surname match against knownBoardDirectors, and never seats new holders.',
};

const MAX_NOTICE_BYTES = 15_000_000;
const SHARED_DIRECTORY_HOST_SET: ReadonlySet<string> = new Set(
  TX_DISTRICT_DIRECTORY_HOSTS.map((h) => h.toLowerCase()),
);

const NOTICE_LINK_TEXT_RE =
  /\b(?:notice\s+of\s+public\s+hearing\s+on\s+tax\s+rate|public\s+hearing\s+on\s+tax\s+rate|water\s+district\s+notice\s+of\s+public\s+hearing|tax[- ]rate\s+(?:hearing\s+)?notice)\b/iu;

const NOTICE_URL_HINT_RE =
  /(?:notice[-_ ]?of[-_ ]?public[-_ ]?hearing[-_ ]?on[-_ ]?tax[-_ ]?rate|tax[-_ ]?rate[-_ ]?(?:hearing|notice)|public[-_ ]?hearing[-_ ]?tax[-_ ]?rate)/iu;

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;
const STREET_ADDR_RE =
  /\b\d{2,6}\s+[A-Za-z0-9.\s]{2,40}\b(?:Street|St\.?|Avenue|Ave\.?|Boulevard|Blvd\.?|Road|Rd\.?|Drive|Dr\.?|Lane|Ln\.?|Court|Ct\.?|Parkway|Pkwy\.?|Way|Trail|Trl\.?|Loop|Circle|Cir\.?)\b(?:,?\s*(?:Suite|Ste\.?|Apt\.?|#)\s*[A-Za-z0-9-]+)?/giu;

function stripContactDetails(raw: string): { readonly text: string; readonly stripped: number } {
  let stripped = 0;
  const text = raw
    .replace(EMAIL_RE, () => {
      stripped += 1;
      return ' ';
    })
    .replace(PHONE_RE, () => {
      stripped += 1;
      return ' ';
    })
    .replace(STREET_ADDR_RE, () => {
      stripped += 1;
      return ' ';
    });
  return { text, stripped };
}

export type TxTaxRateNoticeLink = {
  readonly url: string;
  readonly label: string;
  readonly format: 'pdf' | 'html';
  readonly isSharedDirectoryHost: boolean;
};

/**
 * Discovers `"Notice of Public Hearing on Tax Rate"` links (HTML or PDF) on either one of the five
 * shared WordPress district directory hosts or a district's own website.
 */
export function discoverTxTaxRateNoticeLinks(
  html: string,
  pageUrl: string,
): readonly TxTaxRateNoticeLink[] {
  const $ = load(html);
  const out: TxTaxRateNoticeLink[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (
      href === '' ||
      href.startsWith('mailto:') ||
      href.startsWith('tel:') ||
      href.startsWith('#')
    ) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;

    const rawLabel = words($(el).text() || $(el).attr('title') || $(el).attr('aria-label') || '');
    const matchesText = NOTICE_LINK_TEXT_RE.test(rawLabel);
    const matchesUrl = NOTICE_URL_HINT_RE.test(`${resolved.pathname} ${resolved.search}`);
    if (!matchesText && !matchesUrl) return;

    const cleanUrl = resolved.href;
    if (seen.has(cleanUrl)) return;
    seen.add(cleanUrl);

    const strippedLabel = stripContactDetails(rawLabel).text;
    const label = words(strippedLabel) || 'Notice of Public Hearing on Tax Rate';
    const host = resolved.hostname.toLowerCase().replace(/^www\./u, '');
    const format: 'pdf' | 'html' = /\.pdf(?:$|\?)/iu.test(resolved.pathname + resolved.search)
      ? 'pdf'
      : 'html';

    out.push({
      url: cleanUrl,
      label: looksPersonal(label) ? 'Notice of Public Hearing on Tax Rate' : label,
      format,
      isSharedDirectoryHost: SHARED_DIRECTORY_HOST_SET.has(host),
    });
  });

  return out;
}

export type TxTaxRateVoteChoice = 'for' | 'against' | 'present_not_voting' | 'absent';

export type TxTaxRateVoterMatchStatus =
  'attached' | 'ambiguous_last_name' | 'unknown_last_name' | 'not_on_board_roster';

export type TxTaxRateVoterRecord = {
  readonly rawName: string;
  readonly choice: TxTaxRateVoteChoice;
  readonly status: TxTaxRateVoterMatchStatus;
  readonly matchedDirector: string | null;
  readonly matchMethod: 'full_name' | 'unique_last_name' | null;
  /** Invariant: tax-rate hearing notices never seat a new holder. */
  readonly canSeatNewHolder: false;
};

export type TxProposedTaxRate = {
  readonly ratePer100: number;
  readonly rawText: string;
};

export type ParsedTxTaxRateHearingNotice = {
  readonly districtName: string | null;
  readonly taxYear: number | null;
  readonly noticeDate: string | null;
  readonly proposedTaxRate: TxProposedTaxRate | null;
  /** Always `'proposed_tax_rate'` per Tex. Water Code § 49.236(a)(1). */
  readonly voteKind: 'proposed_tax_rate';
  /** Always `false`: a public hearing notice votes on the proposed rate, never final adoption. */
  readonly isFinalAdoption: false;
  readonly votes: readonly TxTaxRateVoterRecord[];
  readonly attachedCount: number;
  readonly unattachedCount: number;
  readonly strippedContactCount: number;
  readonly sourceUrl: string;
};

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

function parseNoticeDate(text: string): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (named?.[1] && named[2] && named[3]) {
    const m = MONTHS[named[1].slice(0, 3).toLowerCase()];
    if (m) return `${named[3]}-${m}-${named[2].padStart(2, '0')}`;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3]) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  return null;
}

function parseProposedTaxRate(text: string): TxProposedTaxRate | null {
  const patterns: readonly RegExp[] = [
    /proposed\s+(?:total\s+)?tax\s+rate[^$\n]{0,40}\$\s*(\d+\.\d{2,6})\s*(?:per\s+\$100)?/iu,
    /\$\s*(\d+\.\d{2,6})\s*(?:per\s+\$100(?:\s+of\s+taxable\s+value|\s+valuation)?)/iu,
    /tax\s+rate\s+of\s+\$?\s*(\d+\.\d{2,6})\b/iu,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m?.[1]) {
      const num = Number.parseFloat(m[1]);
      if (Number.isFinite(num) && num > 0 && num < 20) {
        return {
          ratePer100: num,
          rawText: `$${m[1]} per $100`,
        };
      }
    }
  }
  return null;
}

function parseTaxYear(text: string, noticeDate: string | null): number | null {
  const explicit =
    /\b(20\d{2})\s+(?:proposed\s+)?tax\s+rate\b|\bfor\s+the\s+(20\d{2})\s+tax\s+year\b|\btax\s+year\s+(20\d{2})\b/iu.exec(
      text,
    );
  const yearStr = explicit?.[1] ?? explicit?.[2] ?? explicit?.[3] ?? null;
  if (yearStr !== null) return Number.parseInt(yearStr, 10);
  if (noticeDate !== null) return Number.parseInt(noticeDate.slice(0, 4), 10);
  return null;
}

function parseDistrictName(text: string): string | null {
  const m =
    /\b([A-Z][A-Za-z0-9.&' -]{2,80}?\b(?:Municipal\s+Utility\s+District|Water\s+Control\s+and\s+Improvement\s+District|Fresh\s+Water\s+Supply\s+District|Water\s+District|Utility\s+District|Special\s+Utility\s+District|M\.?U\.?D\.?|W\.?C\.?I\.?D\.?|F\.?W\.?S\.?D\.?)(?:\s+(?:No\.?\s*)?\d+[A-Z]?)?)\b/u.exec(
      text.slice(0, 1_500),
    );
  if (!m?.[1]) return null;
  const candidate = words(m[1]);
  return candidate !== '' && !looksPersonal(candidate) ? candidate : null;
}

const STATUTORY_BUCKET_RE =
  /(?:^|[\n\r]|(?<=[.;]))\s*(?<label>(?:voting\s+)?for(?:\s+the\s+proposal)?|(?:voting\s+)?against(?:\s+the\s+proposal)?|present\s*(?:and|,)\s*not\s+voting|absent(?:\s*\/\s*not\s+voting)?)\s*[:\-–—]\s*/giu;

const NONE_VALUE_RE = /^(?:none|n\/a|nil|0|-|--|no\s+one|nobody|not\s+applicable)$/iu;
const VOTER_STOP_WORDS_RE =
  /\b(?:tax\s+rate|hearing|notice|public|district|proposed|table|dollar|valuation|per\s+\$100|increase|percent|section|water\s+code|the\s+following|visit|texas\.gov|adopted|voter|election)\b/iu;

function classifyBucket(rawLabel: string): TxTaxRateVoteChoice {
  const lower = rawLabel.toLowerCase();
  if (lower.includes('against')) return 'against';
  if (lower.includes('present')) return 'present_not_voting';
  if (lower.includes('absent')) return 'absent';
  return 'for';
}

function splitBucketVoterNames(segment: string): readonly string[] {
  // Stop at the first blank line or statutory boilerplate sentence.
  const firstBlock = segment.split(/\n\s*\n/u)[0] ?? '';
  const cleaned = firstBlock
    .replace(
      /\b(?:The\s+following\s+table|Visit\s+Texas\.gov|Notice\s+is\s+hereby|A\s+public\s+hearing)[\s\S]*$/iu,
      '',
    )
    .trim();
  if (cleaned === '') return [];

  const tokens = cleaned
    .split(/\s*(?:[,;•●\n]+|\band\b|&)\s*/iu)
    .map((part) => words(part.replace(/^[\s.:,\-–—*]+|[\s.:,\-–—*]+$/gu, '')))
    .filter((part) => part !== '');

  const out: string[] = [];
  for (const token of tokens) {
    if (NONE_VALUE_RE.test(token)) continue;
    const stripped = stripRollCallTitle(token)
      .replace(/\s*\([^)]{1,30}\)\s*$/u, '')
      .trim();
    if (stripped === '' || NONE_VALUE_RE.test(stripped)) continue;
    if (VOTER_STOP_WORDS_RE.test(stripped) || looksPersonal(stripped)) continue;
    if (
      !/^[A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:[\s-]+[A-Z][A-Za-z'’-]+){0,3}(?:\s+(?:Jr|Sr|II|III|IV)\.?)?$/u.test(
        stripped,
      )
    ) {
      continue;
    }
    out.push(stripped);
  }
  return out;
}

function normalizeName(name: string): string {
  return words(stripRollCallTitle(name))
    .toLowerCase()
    .replace(/[.,]/gu, '')
    .replace(/\b(?:jr|sr|ii|iii|iv)\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isLastNameOnly(name: string): boolean {
  const parts = words(stripRollCallTitle(name))
    .replace(/\b(?:jr|sr|ii|iii|iv)\.?\b/giu, '')
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  return parts.length === 1;
}

/**
 * Matches one voter name from a Texas tax-rate hearing notice against `knownBoardDirectors`:
 * - Exact normalized full-name match -> `attached` (`matchMethod: 'full_name'`)
 * - Last-name-only token -> `attached` (`matchMethod: 'unique_last_name'`) ONLY when exactly one
 *   director on file shares that last name; otherwise `ambiguous_last_name` or `unknown_last_name`.
 * - Full name not on the board roster -> `not_on_board_roster` (never seats a new person!).
 */
export function matchTaxRateVoterToBoard(
  rawName: string,
  choice: TxTaxRateVoteChoice,
  knownBoardDirectors: readonly string[],
): TxTaxRateVoterRecord {
  const normRaw = normalizeName(rawName);
  const cleanRoster = knownBoardDirectors.map((d) => words(d)).filter(Boolean);

  if (!isLastNameOnly(rawName)) {
    const exact = cleanRoster.find((d) => normalizeName(d) === normRaw);
    if (exact !== undefined) {
      return {
        rawName,
        choice,
        status: 'attached',
        matchedDirector: exact,
        matchMethod: 'full_name',
        canSeatNewHolder: false,
      };
    }
    // Also check first+last match when middle initial differs (e.g. "Alex M. Mercer" vs "Alex Mercer").
    const rawParts = normRaw.split(' ').filter((p) => p.length > 1);
    if (rawParts.length >= 2) {
      const firstLastMatches = cleanRoster.filter((d) => {
        const dParts = normalizeName(d)
          .split(' ')
          .filter((p) => p.length > 1);
        return (
          dParts.length >= 2 &&
          dParts[0] === rawParts[0] &&
          dParts[dParts.length - 1] === rawParts[rawParts.length - 1]
        );
      });
      if (firstLastMatches.length === 1 && firstLastMatches[0] !== undefined) {
        return {
          rawName,
          choice,
          status: 'attached',
          matchedDirector: firstLastMatches[0],
          matchMethod: 'full_name',
          canSeatNewHolder: false,
        };
      }
    }
    return {
      rawName,
      choice,
      status: 'not_on_board_roster',
      matchedDirector: null,
      matchMethod: null,
      canSeatNewHolder: false,
    };
  }

  const sur = surnameKey(rawName);
  const matches = cleanRoster.filter((d) => surnameKey(d) === sur && sur !== '');
  if (matches.length === 1 && matches[0] !== undefined) {
    return {
      rawName,
      choice,
      status: 'attached',
      matchedDirector: matches[0],
      matchMethod: 'unique_last_name',
      canSeatNewHolder: false,
    };
  }
  return {
    rawName,
    choice,
    status: matches.length > 1 ? 'ambiguous_last_name' : 'unknown_last_name',
    matchedDirector: null,
    matchMethod: null,
    canSeatNewHolder: false,
  };
}

/**
 * Parses a Texas water district `"Notice of Public Hearing on Tax Rate"` (Tex. Water Code
 * § 49.236(a)(1)) from plain text or HTML. Works identically for small and large water districts.
 */
export function parseTxTaxRateHearingNotice(
  rawInput: string,
  opts: {
    readonly sourceUrl: string;
    readonly knownBoardDirectors: readonly string[];
    readonly districtNameHint?: string | null;
  },
): ParsedTxTaxRateHearingNotice | null {
  const plain = /<(?:html|body|div|table|p)\b/iu.test(rawInput)
    ? (() => {
        const $ = load(rawInput);
        $('script, style, noscript, a[href^="mailto:"], a[href^="tel:"]').remove();
        $('br').replaceWith('\n');
        $('p, div, tr, li, h1, h2, h3, h4').each((_idx, el) => {
          $(el).append('\n');
        });
        return $('body').text();
      })()
    : rawInput;

  const { text, stripped } = stripContactDetails(plain);
  const matches = [...text.matchAll(STATUTORY_BUCKET_RE)];
  if (matches.length === 0) return null;

  const votes: TxTaxRateVoterRecord[] = [];
  const seenVoter = new Set<string>();

  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    if (m === undefined || m.groups === undefined) continue;
    const label = m.groups['label'] ?? '';
    const choice = classifyBucket(label);
    const start = m.index + m[0].length;
    const nextStart = matches[i + 1]?.index ?? Math.min(text.length, start + 600);
    const segment = text.slice(start, Math.min(nextStart, start + 600));
    const names = splitBucketVoterNames(segment);
    for (const rawName of names) {
      const dedupeKey = `${choice}|${rawName.toLowerCase()}`;
      if (seenVoter.has(dedupeKey)) continue;
      seenVoter.add(dedupeKey);
      votes.push(matchTaxRateVoterToBoard(rawName, choice, opts.knownBoardDirectors));
    }
  }

  if (votes.length === 0) return null;

  const noticeDate = parseNoticeDate(text);
  const taxYear = parseTaxYear(text, noticeDate);
  const proposedTaxRate = parseProposedTaxRate(text);
  const districtName = opts.districtNameHint ?? parseDistrictName(text);

  const attachedCount = votes.filter((v) => v.status === 'attached').length;
  const unattachedCount = votes.length - attachedCount;

  return {
    districtName,
    taxYear,
    noticeDate,
    proposedTaxRate,
    voteKind: 'proposed_tax_rate',
    isFinalAdoption: false,
    votes,
    attachedCount,
    unattachedCount,
    strippedContactCount: stripped,
    sourceUrl: opts.sourceUrl,
  };
}

// --- Runner for live caller wiring ---

export type TxTaxRateHearingTarget = {
  readonly districtName: string;
  readonly pageUrl: string;
  readonly isDirectNoticeUrl?: boolean;
  readonly knownBoardDirectors: readonly string[];
};

export type TxTaxRateHearingVotesResult = {
  readonly directory: typeof TX_TAX_RATE_HEARING_VOTES_KEY;
  readonly notices: readonly ParsedTxTaxRateHearingNotice[];
  readonly discoveredLinks: number;
  readonly refused: readonly string[];
  readonly failed: readonly string[];
};

export type ReadTxTaxRateHearingVotesOptions = {
  readonly extractPdfText?: (bytes: Uint8Array) => Promise<string>;
};

async function streamTransientUrl(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
): Promise<
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly bytes: Uint8Array;
      readonly contentType: string | null;
    }
  | { readonly kind: 'refused'; readonly url: string }
  | { readonly kind: 'failed'; readonly url: string }
> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { kind: 'failed', url };
    }
  } catch {
    return { kind: 'failed', url };
  }
  const chunks: Uint8Array[] = [];
  let contentType: string | null = null;
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_NOTICE_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      contentType = meta.contentType;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const fail = failureOf(url, res);
    return fail.kind === 'refused' ? { kind: 'refused', url: fail.url } : { kind: 'failed', url };
  }
  if (res.aborted || res.status !== 200) return { kind: 'failed', url: res.finalUrl };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks), contentType };
}

async function decodeNoticeBytes(
  bytes: Uint8Array,
  contentType: string | null,
  url: string,
  extractPdf?: (bytes: Uint8Array) => Promise<string>,
): Promise<string> {
  const isPdf =
    /\.pdf(?:$|\?)/iu.test(url) ||
    (contentType !== null && contentType.toLowerCase().includes('pdf')) ||
    (bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46);
  if (isPdf) {
    if (extractPdf !== undefined) return extractPdf(bytes);
    try {
      const extracted = await extractPdfLines(bytes);
      return extracted.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) return '';
      return '';
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Discovers and reads Texas water district `"Notice of Public Hearing on Tax Rate"` notices
 * (HTML and PDF, streamed transiently in memory) on the five shared WordPress directories and
 * district own websites.
 */
export async function readTxTaxRateHearingVotes(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  targets: readonly TxTaxRateHearingTarget[],
  opts: ReadTxTaxRateHearingVotesOptions = {},
): Promise<TxTaxRateHearingVotesResult> {
  const notices: ParsedTxTaxRateHearingNotice[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let discoveredLinks = 0;

  for (const target of targets) {
    const pageRes = await streamTransientUrl(ctx, target.pageUrl);
    if (pageRes.kind === 'refused') {
      refused.push(pageRes.url);
      continue;
    }
    if (pageRes.kind === 'failed') {
      failed.push(pageRes.url);
      continue;
    }

    if (target.isDirectNoticeUrl === true) {
      const content = await decodeNoticeBytes(
        pageRes.bytes,
        pageRes.contentType,
        pageRes.url,
        opts.extractPdfText,
      );
      const parsed = parseTxTaxRateHearingNotice(content, {
        sourceUrl: pageRes.url,
        knownBoardDirectors: target.knownBoardDirectors,
        districtNameHint: target.districtName,
      });
      if (parsed !== null) notices.push(parsed);
      continue;
    }

    const html = Buffer.from(pageRes.bytes).toString('utf8');
    const links = discoverTxTaxRateNoticeLinks(html, pageRes.url);
    discoveredLinks += links.length;

    if (links.length === 0) {
      // Check if the page itself contains the statutory vote block inline.
      const inlineParsed = parseTxTaxRateHearingNotice(html, {
        sourceUrl: pageRes.url,
        knownBoardDirectors: target.knownBoardDirectors,
        districtNameHint: target.districtName,
      });
      if (inlineParsed !== null) notices.push(inlineParsed);
      continue;
    }

    for (const link of links) {
      const docRes = await streamTransientUrl(ctx, link.url);
      if (docRes.kind === 'refused') {
        refused.push(docRes.url);
        continue;
      }
      if (docRes.kind === 'failed') {
        failed.push(docRes.url);
        continue;
      }
      const content = await decodeNoticeBytes(
        docRes.bytes,
        docRes.contentType,
        docRes.url,
        opts.extractPdfText,
      );
      const parsed = parseTxTaxRateHearingNotice(content, {
        sourceUrl: docRes.url,
        knownBoardDirectors: target.knownBoardDirectors,
        districtNameHint: target.districtName,
      });
      if (parsed !== null) notices.push(parsed);
    }
  }

  return {
    directory: TX_TAX_RATE_HEARING_VOTES_KEY,
    notices,
    discoveredLinks,
    refused,
    failed,
  };
}
