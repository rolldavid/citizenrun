// Wisconsin 2027 local municipal filing adapter (April 6, 2027 Spring Election): reads direct
// municipal clerk candidate lists (City of Neenah, City of Eau Claire) with strict per-clerk
// isolation so one healthy clerk NEVER masks a broken/empty companion clerk and prior supported
// facts are preserved when a companion clerk fails or refuses.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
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
import {
  WI_LOCAL_2027_ELECTION_DATE,
  extractPdfTextItems,
  parseNeenahCandidateLogItems,
  parseWiLocalClerkHtml,
} from './parse.ts';
import type {
  WiLocalActionEvent,
  WiLocalDeclarationRecord,
  WiLocalNoncandidacyNoticeEvent,
} from './parse.ts';

export const WI_LOCAL_2027_SOURCE_ID = 'wi-local-2027';
export const WI_STATE = 'WI';
export const WI_LOCAL_2027_SCHEMA = 'wi-local-2027/v1';

const PDF_MAX_BYTES = 20_000_000;
const DAILY_RECHECK_MS = 24 * 60 * 60 * 1000;

export type WiLocalClerkKey = 'neenah' | 'eau_claire';

export type WiLocalClerkSourceSpec = {
  readonly key: WiLocalClerkKey;
  readonly jurisdictionName: string;
  readonly indexUrl: string;
  readonly fallbackAttachmentUrl: string;
  readonly format: 'pdf' | 'html';
  readonly allowedHosts: readonly string[];
};

/** Official Wisconsin municipal clerk sources for the April 6, 2027 Spring Election. */
export const WI_LOCAL_2027_CLERKS: readonly WiLocalClerkSourceSpec[] = Object.freeze([
  {
    key: 'neenah',
    jurisdictionName: 'City of Neenah',
    indexUrl:
      'https://www.ci.neenah.wi.us/departments/clerk/elections-voting/candidate-information/',
    fallbackAttachmentUrl:
      'https://www.ci.neenah.wi.us/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-27-2026-1.pdf',
    format: 'pdf',
    allowedHosts: ['www.ci.neenah.wi.us', 'ci.neenah.wi.us'],
  },
  {
    key: 'eau_claire',
    jurisdictionName: 'City of Eau Claire',
    indexUrl:
      'https://www.eauclairewi.gov/government/our-divisions/city-clerk/elections/candidates',
    fallbackAttachmentUrl:
      'https://www.eauclairewi.gov/government/our-divisions/city-clerk/elections/candidates',
    format: 'html',
    allowedHosts: ['www.eauclairewi.gov', 'eauclairewi.gov'],
  },
]);

export type WiLocalClerkOutcome =
  | 'ok'
  | 'listed_empty'
  | 'disallowed'
  | 'challenge'
  | 'fetch_failed'
  | 'format_error'
  | 'parse_failed';

export type WiLocalClerkLedger = {
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly indexUrl: string;
  readonly attachmentUrl: string | null;
  readonly outcome: WiLocalClerkOutcome;
  readonly fetchedAt: string;
  readonly digest: string | null;
  readonly lastSuccessfulDigest: string | null;
  readonly lastSuccessfulFetchedAt: string | null;
  readonly nextDueAt: string | null;
  readonly declarationCount: number;
  readonly nominationPapersCount: number;
  readonly noncandidacyCount: number;
  readonly error: string | null;
  /** True when this clerk failed on the latest poll and prior supported facts were retained. */
  readonly preservedPrior: boolean;
  readonly declarations: readonly WiLocalDeclarationRecord[];
  readonly noncandidacyNotices: readonly WiLocalNoncandidacyNoticeEvent[];
};

export type WiLocal2027SnapshotPayload = {
  readonly schema: typeof WI_LOCAL_2027_SCHEMA;
  readonly electionDate: string;
  readonly fetchedAt: string;
  readonly clerks: readonly WiLocalClerkLedger[];
};

export type WiLocalClerkOutcomeSummary = {
  readonly clerk: string;
  readonly jurisdictionName: string;
  readonly outcome: WiLocalClerkOutcome;
  readonly digest: string | null;
  readonly lastSuccessfulDigest: string | null;
  readonly lastSuccessfulFetchedAt: string | null;
  readonly nextDueAt: string | null;
  readonly declarationCount: number;
  readonly nominationPapersCount: number;
  readonly noncandidacyCount: number;
  readonly preservedPrior: boolean;
  readonly error: string | null;
};

export type WiLocal2027ParseResult = ParseResult & {
  /** Per-clerk fetch/parse outcomes, digests, counts, and errors — never masked by companion clerks. */
  readonly clerkOutcomes: readonly WiLocalClerkOutcomeSummary[];
  /** Clerk keys that failed on this poll (disallowed/challenge/fetch_failed/format_error/parse_failed). */
  readonly failedClerks: readonly string[];
  /** True when at least one clerk failed while another succeeded or preserved prior facts. */
  readonly partialFailure: boolean;
  /** Typed Notification of Noncandidacy (EL-163) events, separate from candidate rows. */
  readonly noncandidacyNotices: readonly WiLocalNoncandidacyNoticeEvent[];
  /** All dated filing actions (declaration_of_candidacy, nomination_papers, campaign_registration). */
  readonly actions: readonly WiLocalActionEvent[];
  /** Full per-declaration records with separate nomination papers & declaration dates. */
  readonly declarations: readonly WiLocalDeclarationRecord[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function nextDailyDueAt(now: Date): string {
  return new Date(now.getTime() + DAILY_RECHECK_MS).toISOString();
}

function isFailedOutcome(outcome: WiLocalClerkOutcome): boolean {
  return outcome !== 'ok' && outcome !== 'listed_empty';
}

function mapFetchRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): { readonly outcome: 'disallowed' | 'challenge' | 'fetch_failed'; readonly message: string } {
  if (answer.kind === 'challenge') {
    return { outcome: 'challenge', message: 'host challenged automated request' };
  }
  if (answer.kind === 'disallowed') {
    return { outcome: 'disallowed', message: `request disallowed (${answer.reason})` };
  }
  if (answer.kind === 'error' && answer.status === 403) {
    return { outcome: 'disallowed', message: 'HTTP 403 forbidden' };
  }
  return { outcome: 'fetch_failed', message: 'fetch failed' };
}

/**
 * Discovers the newest 2027 candidate-listing PDF URL from a Neenah-style clerk index page,
 * watching the index for amended attachments even when a prior attachment URL would answer 304.
 */
export function discoverNeenahAttachmentUrl(html: string, spec: WiLocalClerkSourceSpec): string {
  const $ = load(html);
  const allowed = new Set(spec.allowedHosts.map((h) => h.toLowerCase()));
  const candidates: string[] = [];
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, spec.indexUrl);
    } catch {
      continue;
    }
    if (!allowed.has(resolved.hostname.toLowerCase())) continue;
    const text = $(el).text().replace(/\s+/gu, ' ').trim();
    const combined = `${text} ${resolved.pathname}`;
    if (
      /\.pdf$/iu.test(resolved.pathname) &&
      /2027/u.test(combined) &&
      /candidate|spring/iu.test(combined)
    ) {
      candidates.push(resolved.href);
    }
  }
  if (candidates.length === 0) return spec.fallbackAttachmentUrl;
  // Prefer the lexicographically highest amended/dated PDF URL when multiple are linked.
  return [...new Set(candidates)].sort(byteOrder).at(-1) ?? spec.fallbackAttachmentUrl;
}

/** Serializes per-clerk ledgers into a deterministic, PII-free UTF-8 JSON snapshot body. */
export function encodeWiLocal2027Snapshot(payload: WiLocal2027SnapshotPayload): Uint8Array {
  const sortedClerks = [...payload.clerks].sort((a, b) => byteOrder(a.clerk, b.clerk));
  const canonical: WiLocal2027SnapshotPayload = {
    schema: WI_LOCAL_2027_SCHEMA,
    electionDate: payload.electionDate,
    fetchedAt: payload.fetchedAt,
    clerks: sortedClerks,
  };
  return new Uint8Array(Buffer.from(`${JSON.stringify(canonical, null, 2)}\n`, 'utf8'));
}

function tryDecodePreviousPayload(bytes: Uint8Array | null): WiLocal2027SnapshotPayload | null {
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { schema?: unknown }).schema === WI_LOCAL_2027_SCHEMA &&
      Array.isArray((parsed as { clerks?: unknown }).clerks)
    ) {
      return parsed as WiLocal2027SnapshotPayload;
    }
  } catch {
    return null;
  }
  return null;
}

function buildPreservedOrFailedLedger(
  spec: WiLocalClerkSourceSpec,
  prior: WiLocalClerkLedger | null,
  outcome: Exclude<WiLocalClerkOutcome, 'ok' | 'listed_empty'>,
  error: string,
  now: Date,
): WiLocalClerkLedger {
  // Never advance the failed clerk's proof clock (`lastSuccessfulFetchedAt`) and never erase
  // prior supported facts on a failed subset!
  const declarations = prior?.declarations ?? [];
  const noncandidacyNotices = prior?.noncandidacyNotices ?? [];
  const nominationPapersCount = declarations.filter((d) => d.nominationPapersDate !== null).length;
  return {
    clerk: spec.key,
    jurisdictionName: spec.jurisdictionName,
    indexUrl: spec.indexUrl,
    attachmentUrl: prior?.attachmentUrl ?? null,
    outcome,
    fetchedAt: now.toISOString(),
    digest: null,
    lastSuccessfulDigest: prior?.lastSuccessfulDigest ?? null,
    lastSuccessfulFetchedAt: prior?.lastSuccessfulFetchedAt ?? null,
    nextDueAt: nextDailyDueAt(now),
    declarationCount: declarations.length,
    nominationPapersCount,
    noncandidacyCount: noncandidacyNotices.length,
    error,
    preservedPrior: prior !== null && (declarations.length > 0 || noncandidacyNotices.length > 0),
    declarations,
    noncandidacyNotices,
  };
}

async function fetchOneWiClerk(
  ctx: AdapterContext,
  spec: WiLocalClerkSourceSpec,
  prior: WiLocalClerkLedger | null,
): Promise<WiLocalClerkLedger> {
  const now = ctx.run.now;
  let attachmentUrl = spec.fallbackAttachmentUrl;

  if (spec.format === 'pdf') {
    // Watch the clerk's index page for newly uploaded/amended PDFs even on a 304 from the old URL.
    const indexRes = await readInMemory(
      ctx.run.fetcher,
      {
        url: spec.indexUrl,
        class: 'adapter',
        method: 'GET',
        state: WI_STATE,
        purpose: `snapshot:${WI_LOCAL_2027_SOURCE_ID}:${spec.key}:index`,
      },
      PAGE_MAX_BYTES,
    );
    if (indexRes.kind === 'read') {
      attachmentUrl = discoverNeenahAttachmentUrl(
        Buffer.from(indexRes.bytes).toString('utf8'),
        spec,
      );
    }

    const pdfRes = await readInMemory(
      ctx.run.fetcher,
      {
        url: attachmentUrl,
        class: 'adapter',
        method: 'GET',
        state: WI_STATE,
        purpose: `snapshot:${WI_LOCAL_2027_SOURCE_ID}:${spec.key}`,
      },
      PDF_MAX_BYTES,
    );
    if (pdfRes.kind !== 'read') {
      const failure = mapFetchRefusal(pdfRes);
      return buildPreservedOrFailedLedger(spec, prior, failure.outcome, failure.message, now);
    }

    const digest = sha256Hex(pdfRes.bytes);
    let parsed;
    try {
      const items = await extractPdfTextItems(pdfRes.bytes);
      parsed = parseNeenahCandidateLogItems(items, {
        clerk: spec.key,
        jurisdictionName: spec.jurisdictionName,
        sourceUrl: attachmentUrl,
      });
    } catch {
      return buildPreservedOrFailedLedger(
        spec,
        prior,
        'parse_failed',
        `failed to parse PDF for ${spec.jurisdictionName}`,
        now,
      );
    }

    if (!parsed.recognizedLayout) {
      return buildPreservedOrFailedLedger(
        spec,
        prior,
        'format_error',
        `unrecognized candidate listing layout for ${spec.jurisdictionName}`,
        now,
      );
    }

    const totalObserved = parsed.declarations.length + parsed.noncandidacyNotices.length;
    const outcome: WiLocalClerkOutcome = totalObserved === 0 ? 'listed_empty' : 'ok';
    const nominationPapersCount = parsed.declarations.filter(
      (d) => d.nominationPapersDate !== null,
    ).length;

    return {
      clerk: spec.key,
      jurisdictionName: spec.jurisdictionName,
      indexUrl: spec.indexUrl,
      attachmentUrl,
      outcome,
      fetchedAt: now.toISOString(),
      digest,
      lastSuccessfulDigest: digest,
      lastSuccessfulFetchedAt: now.toISOString(),
      nextDueAt: nextDailyDueAt(now),
      declarationCount: parsed.declarations.length,
      nominationPapersCount,
      noncandidacyCount: parsed.noncandidacyNotices.length,
      error: null,
      preservedPrior: false,
      declarations: parsed.declarations,
      noncandidacyNotices: parsed.noncandidacyNotices,
    };
  }

  // HTML clerk page (e.g., City of Eau Claire)
  const htmlRes = await readInMemory(
    ctx.run.fetcher,
    {
      url: spec.indexUrl,
      class: 'adapter',
      method: 'GET',
      state: WI_STATE,
      purpose: `snapshot:${WI_LOCAL_2027_SOURCE_ID}:${spec.key}`,
    },
    PAGE_MAX_BYTES,
  );
  if (htmlRes.kind !== 'read') {
    const failure = mapFetchRefusal(htmlRes);
    return buildPreservedOrFailedLedger(spec, prior, failure.outcome, failure.message, now);
  }

  const digest = sha256Hex(htmlRes.bytes);
  const parsed = parseWiLocalClerkHtml(Buffer.from(htmlRes.bytes).toString('utf8'), {
    clerk: spec.key,
    jurisdictionName: spec.jurisdictionName,
    sourceUrl: spec.indexUrl,
  });
  if (!parsed.recognizedLayout) {
    return buildPreservedOrFailedLedger(
      spec,
      prior,
      'format_error',
      `unrecognized HTML layout for ${spec.jurisdictionName}`,
      now,
    );
  }

  const totalObserved = parsed.declarations.length + parsed.noncandidacyNotices.length;
  const outcome: WiLocalClerkOutcome = totalObserved === 0 ? 'listed_empty' : 'ok';
  const nominationPapersCount = parsed.declarations.filter(
    (d) => d.nominationPapersDate !== null,
  ).length;

  return {
    clerk: spec.key,
    jurisdictionName: spec.jurisdictionName,
    indexUrl: spec.indexUrl,
    attachmentUrl: spec.indexUrl,
    outcome,
    fetchedAt: now.toISOString(),
    digest,
    lastSuccessfulDigest: digest,
    lastSuccessfulFetchedAt: now.toISOString(),
    nextDueAt: nextDailyDueAt(now),
    declarationCount: parsed.declarations.length,
    nominationPapersCount,
    noncandidacyCount: parsed.noncandidacyNotices.length,
    error: null,
    preservedPrior: false,
    declarations: parsed.declarations,
    noncandidacyNotices: parsed.noncandidacyNotices,
  };
}

/**
 * Pure parser for the combined `wi-local-2027` snapshot envelope.
 *
 * - Emits allow-listed candidate filing rows (`status: 'filed'`, `filed_on: declarationDate`)
 *   without auto-promoting to ballot or officeholder.
 * - Preserves separate Nomination Papers dates & action events even when matching declaration date.
 * - Emits typed `noncandidacyNotices` separately and sets `withheld` for notice-only rows so a
 *   notice-only snapshot is never an opaque silent drop.
 * - Reports per-clerk outcomes, digests, counts, and failures independently so a healthy clerk
 *   never masks a broken or empty companion clerk.
 */
export function parseWiLocal2027(raw: Uint8Array): WiLocal2027ParseResult {
  const text = new TextDecoder('utf-8').decode(raw).trim();
  if (text === '' || text.startsWith('<')) {
    throw new FilingFormatError(
      'wi-local-2027 snapshot must be a valid JSON ledger, not HTML/empty',
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new FilingFormatError('wi-local-2027 snapshot body is not valid JSON');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { schema?: unknown }).schema !== WI_LOCAL_2027_SCHEMA ||
    !Array.isArray((parsed as { clerks?: unknown }).clerks)
  ) {
    throw new FilingFormatError(
      'wi-local-2027 snapshot header/schema does not match wi-local-2027/v1',
    );
  }

  const payload = parsed as WiLocal2027SnapshotPayload;
  const electionDate = payload.electionDate || WI_LOCAL_2027_ELECTION_DATE;

  const rows: ParsedFiling[] = [];
  const declarations: WiLocalDeclarationRecord[] = [];
  const actions: WiLocalActionEvent[] = [];
  const noncandidacyNotices: WiLocalNoncandidacyNoticeEvent[] = [];
  const clerkOutcomes: WiLocalClerkOutcomeSummary[] = [];
  const failedClerks: string[] = [];
  const seenRowKeys = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  for (const ledger of payload.clerks) {
    clerkOutcomes.push({
      clerk: ledger.clerk,
      jurisdictionName: ledger.jurisdictionName,
      outcome: ledger.outcome,
      digest: ledger.digest,
      lastSuccessfulDigest: ledger.lastSuccessfulDigest,
      lastSuccessfulFetchedAt: ledger.lastSuccessfulFetchedAt,
      nextDueAt: ledger.nextDueAt,
      declarationCount: ledger.declarationCount,
      nominationPapersCount: ledger.nominationPapersCount,
      noncandidacyCount: ledger.noncandidacyCount,
      preservedPrior: ledger.preservedPrior,
      error: ledger.error,
    });
    if (isFailedOutcome(ledger.outcome)) {
      failedClerks.push(ledger.clerk);
    }

    for (const decl of ledger.declarations) {
      if (
        decl.candidateName.trim() === '' ||
        looksPersonal(decl.candidateName) ||
        looksPersonal(decl.officeText) ||
        (decl.districtText !== null && looksPersonal(decl.districtText))
      ) {
        errors += 1;
        continue;
      }

      let sourceUrl: string;
      try {
        sourceUrl = new URL(decl.sourceUrl).href;
      } catch {
        errors += 1;
        continue;
      }

      const filedOn =
        decl.declarationDate ?? decl.nominationPapersDate ?? decl.registrationDate ?? decl.filedOn;
      const officeText =
        decl.districtText !== null ? `${decl.officeText} - ${decl.districtText}` : decl.officeText;
      const row: AllowedFilingRow = {
        name: decl.candidateName,
        ...nameParts(decl.candidateName, 'first_last'),
        office_text: decl.officeText,
        district_text: decl.districtText,
        jurisdiction_text: decl.jurisdictionName,
        party: null,
        filed_on: filedOn,
        status: 'filed',
        election_date: electionDate,
        source_url: sourceUrl,
      };

      const key = filingKey({
        state: WI_STATE,
        source: WI_LOCAL_2027_SOURCE_ID,
        electionDate,
        officeText: `${decl.jurisdictionName} | ${officeText}`,
        rawName: decl.candidateName,
      });
      if (seenRowKeys.has(key)) continue;
      seenRowKeys.add(key);

      statusLabels.add('filed');
      if (decl.nominationPapersDate !== null) {
        statusLabels.add('nomination_papers');
      }
      declarations.push(decl);
      actions.push(...decl.actions);
      rows.push({
        row,
        electionKind: 'general',
        officeHint: null,
        facts: [],
      });
    }

    for (const nc of ledger.noncandidacyNotices) {
      if (
        nc.incumbentName.trim() === '' ||
        looksPersonal(nc.incumbentName) ||
        looksPersonal(nc.officeText) ||
        (nc.districtText !== null && looksPersonal(nc.districtText))
      ) {
        errors += 1;
        continue;
      }
      statusLabels.add('notification_of_noncandidacy');
      noncandidacyNotices.push({
        ...nc,
        removesIncumbent: false,
        infersOpenSeat: false,
        infersWithdrawal: false,
      });
    }
  }

  const allListedEmpty =
    payload.clerks.length > 0 &&
    failedClerks.length === 0 &&
    rows.length === 0 &&
    noncandidacyNotices.length === 0 &&
    payload.clerks.every((c) => c.outcome === 'listed_empty');

  const partialFailure = failedClerks.length > 0 && failedClerks.length < payload.clerks.length;

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld: noncandidacyNotices.length,
    ...(allListedEmpty ? { listedEmpty: true } : {}),
    clerkOutcomes,
    failedClerks,
    partialFailure,
    noncandidacyNotices,
    actions,
    declarations,
  };
}

/**
 * Fetches every configured Wisconsin 2027 municipal clerk independently with per-clerk isolation.
 * Preserves prior supported facts for any clerk that fails/refuses without advancing its proof
 * clock, and throws `FilingFetchError` only when EVERY clerk failed with no prior facts to keep.
 */
export async function fetchWiLocal2027(
  ctx: AdapterContext,
  clerks: readonly WiLocalClerkSourceSpec[] = WI_LOCAL_2027_CLERKS,
): Promise<RawSnapshot> {
  const prevBytes =
    ctx.previous !== null ? await ctx.run.bucket.getBytes(ctx.previous.rawKey) : null;
  const previousPayload = tryDecodePreviousPayload(prevBytes);
  const priorByClerk = new Map<string, WiLocalClerkLedger>(
    (previousPayload?.clerks ?? []).map((c) => [c.clerk, c]),
  );

  const ledgers: WiLocalClerkLedger[] = [];
  const fetchedUrls: string[] = [];

  for (const spec of clerks) {
    const ledger = await fetchOneWiClerk(ctx, spec, priorByClerk.get(spec.key) ?? null);
    ledgers.push(ledger);
    if (!isFailedOutcome(ledger.outcome) && ledger.attachmentUrl !== null) {
      fetchedUrls.push(ledger.attachmentUrl);
    }
  }

  const healthyCount = ledgers.filter((l) => !isFailedOutcome(l.outcome)).length;
  const preservedCount = ledgers.filter((l) => l.preservedPrior).length;

  if (healthyCount === 0 && preservedCount === 0) {
    const firstFailure = ledgers[0]?.outcome;
    const reason =
      firstFailure === 'challenge'
        ? 'challenge'
        : firstFailure === 'disallowed'
          ? 'disallowed'
          : 'fetch_failed';
    throw new FilingFetchError(
      reason,
      ledgers.map((l) => `${l.clerk}:${l.outcome}`).join(', ') || 'no Wisconsin clerk readable',
    );
  }

  const body = encodeWiLocal2027Snapshot({
    schema: WI_LOCAL_2027_SCHEMA,
    electionDate: WI_LOCAL_2027_ELECTION_DATE,
    fetchedAt: ctx.run.now.toISOString(),
    clerks: ledgers,
  });

  const uniqueParts = [...new Set(fetchedUrls)].sort(byteOrder);
  return putRawSnapshot(ctx.run.bucket, {
    state: WI_STATE,
    source: WI_LOCAL_2027_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url:
      clerks[0]?.indexUrl ??
      WI_LOCAL_2027_CLERKS[0]?.indexUrl ??
      'https://www.ci.neenah.wi.us/departments/clerk/elections-voting/candidate-information/',
    status: 200,
    ...(uniqueParts.length > 0 ? { parts: uniqueParts } : {}),
  });
}

/** Wisconsin 2027 local municipal candidate filings adapter (Neenah, Eau Claire, companion clerks). */
export const wiLocal2027: FilingAdapter = {
  id: WI_LOCAL_2027_SOURCE_ID,
  state: WI_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: true,
  fetch: (ctx) => fetchWiLocal2027(ctx),
  parse: (raw) => parseWiLocal2027(raw),
};
