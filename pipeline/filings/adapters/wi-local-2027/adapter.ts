// Wisconsin 2027 local municipal filing adapter (April 6, 2027 Spring Election): reads direct
// municipal clerk candidate lists (City of Neenah, City of Eau Claire) and structured per-clerk
// collector payloads with strict per-clerk isolation so one healthy clerk NEVER masks a
// broken/empty companion clerk and prior supported facts are preserved when a companion clerk
// fails or refuses. Preserves both candidate filings and EL-163 noncandidacy receipts while
// keeping judicial ethics (SEI) strictly separate.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { parseMadisonClerkAllFilingsHtml } from '../../municipal-transitions.ts';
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
  WI_SPRING_2027_ELECTION_DATE,
  extractPdfTextItems,
  parseNeenahCandidateLogItems,
  parseWiLocalClerkHtml,
} from './parse.ts';
import type {
  WiLocalActionEvent,
  WiLocalCandidateRecord,
  WiLocalDeclarationRecord,
  WiLocalNoncandidacyNoticeEvent,
  WiNoncandidacyReceipt,
} from './parse.ts';

export const WI_LOCAL_2027_SOURCE_ID = 'wi-local-2027';
export const WI_STATE = 'WI';
export const WI_LOCAL_2027_SCHEMA = 'wi-local-2027/v1';

const PDF_MAX_BYTES = 20_000_000;
const DAILY_RECHECK_MS = 24 * 60 * 60 * 1000;

export type WiLocalClerkKey =
  | 'neenah'
  | 'eau_claire'
  | 'madison'
  | 'superior'
  | 'green_bay'
  | 'stevens_point'
  | 'manitowoc'
  | 'brown_county';

export type WiLocalClerkSourceSpec = {
  readonly key: WiLocalClerkKey;
  readonly jurisdictionName: string;
  readonly indexUrl: string;
  readonly fallbackAttachmentUrl: string | null;
  readonly format: 'pdf' | 'pdf_direct' | 'html' | 'madison_html';
  readonly allowedHosts: readonly string[];
};

/** Official Wisconsin municipal and county clerk sources for the April 6, 2027 Spring Election. */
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
  {
    key: 'madison',
    jurisdictionName: 'City of Madison',
    indexUrl:
      'https://www.cityofmadison.com/clerk/elections-voting/candidates-campaigns/candidate-filings',
    fallbackAttachmentUrl:
      'https://www.cityofmadison.com/clerk/elections-voting/candidates-campaigns/candidate-filings',
    format: 'madison_html',
    allowedHosts: ['www.cityofmadison.com', 'cityofmadison.com'],
  },
  {
    key: 'superior',
    jurisdictionName: 'City of Superior',
    indexUrl: 'https://www.superiorwi.gov/1215/Candidate-Committee-Information',
    fallbackAttachmentUrl: 'https://www.superiorwi.gov/1215/Candidate-Committee-Information',
    format: 'html',
    allowedHosts: ['www.superiorwi.gov', 'superiorwi.gov'],
  },
  {
    key: 'green_bay',
    jurisdictionName: 'City of Green Bay',
    indexUrl: 'https://www.greenbaywi.gov/1248/City-Candidates',
    fallbackAttachmentUrl: 'https://www.greenbaywi.gov/1248/City-Candidates',
    format: 'html',
    allowedHosts: ['www.greenbaywi.gov', 'greenbaywi.gov'],
  },
  {
    key: 'stevens_point',
    jurisdictionName: 'City of Stevens Point',
    indexUrl: 'https://www.stevenspoint.com/DocumentCenter/View/12136',
    fallbackAttachmentUrl: 'https://www.stevenspoint.com/DocumentCenter/View/12136',
    format: 'pdf_direct',
    allowedHosts: ['www.stevenspoint.com', 'stevenspoint.com'],
  },
  {
    key: 'manitowoc',
    jurisdictionName: 'City of Manitowoc',
    indexUrl: 'https://www.manitowoc.org/DocumentCenter/View/37857',
    fallbackAttachmentUrl: 'https://www.manitowoc.org/DocumentCenter/View/37857',
    format: 'pdf_direct',
    allowedHosts: ['www.manitowoc.org', 'manitowoc.org'],
  },
  {
    key: 'brown_county',
    jurisdictionName: 'Brown County',
    indexUrl:
      'https://www.browncountywi.gov/departments/county-clerk/elections/spring-2027-brown-county-candidate-tracking/',
    fallbackAttachmentUrl: null,
    format: 'pdf',
    allowedHosts: ['www.browncountywi.gov', 'browncountywi.gov'],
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

export type WiLocal2027LedgerSnapshotPayload = {
  readonly schema: typeof WI_LOCAL_2027_SCHEMA;
  readonly electionDate: string;
  readonly fetchedAt: string;
  readonly clerks: readonly WiLocalClerkLedger[];
};

export type WiLocal2027CollectorSnapshotPayload = {
  readonly version: 1;
  readonly candidates: readonly WiLocalCandidateRecord[];
  readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  readonly clerkFailures: readonly { readonly clerkKey: string; readonly reason: string }[];
};

export type WiLocal2027SnapshotPayload =
  WiLocal2027LedgerSnapshotPayload | WiLocal2027CollectorSnapshotPayload;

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
  /** Preserved Form EL-163 noncandidacy receipts (never dropped on structured path). */
  readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  /** Candidate declarations held because the source omitted the specific office (e.g., Cleveland). */
  readonly heldOfficeUnresolved: readonly WiLocalCandidateRecord[];
  /** Incumbent-only marks that must NEVER be promoted into candidacies. */
  readonly incumbentOnlyMarks: readonly WiLocalCandidateRecord[];
  /** Rows with malformed clerk dates (e.g., `1216/2026` in Eau Claire) flagged for review. */
  readonly malformedDateRecords: readonly WiLocalCandidateRecord[];
  readonly clerkFailures: readonly { readonly clerkKey: string; readonly reason: string }[];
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

function statusFromStage(stage: WiLocalCandidateRecord['stage']): CandidacyStatusFromFiling | null {
  switch (stage) {
    case 'ballot_access_approved':
    case 'met_requirements':
      return 'qualified';
    case 'declared':
    case 'declared_with_papers':
    case 'pending':
      return 'filed';
    case 'incumbent_only':
    case 'office_unresolved_hold':
      return null;
  }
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
 * Discovers the newest 2027 candidate-listing PDF URL from a clerk index page (Neenah, Brown
 * County), watching the index for amended attachments even when a prior URL would answer 304.
 */
export function discoverNeenahAttachmentUrl(
  html: string,
  spec: WiLocalClerkSourceSpec,
): string | null {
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
    const looksPdfLink =
      /\.pdf$/iu.test(resolved.pathname) || /\/documentcenter\/view\/\d+/iu.test(resolved.pathname);
    if (
      looksPdfLink &&
      (/2027/u.test(combined) || /candidate|tracking/iu.test(combined)) &&
      /candidate|spring|tracking|filing/iu.test(combined)
    ) {
      candidates.push(resolved.href);
    }
  }
  if (candidates.length === 0) return spec.fallbackAttachmentUrl;
  // Prefer the lexicographically highest amended/dated PDF URL when multiple are linked.
  return [...new Set(candidates)].sort(byteOrder).at(-1) ?? spec.fallbackAttachmentUrl;
}

/** Serializes per-clerk ledgers into a deterministic, PII-free UTF-8 JSON snapshot body. */
export function encodeWiLocal2027Snapshot(payload: WiLocal2027LedgerSnapshotPayload): Uint8Array {
  const sortedClerks = [...payload.clerks].sort((a, b) => byteOrder(a.clerk, b.clerk));
  const canonical: WiLocal2027LedgerSnapshotPayload = {
    schema: WI_LOCAL_2027_SCHEMA,
    electionDate: payload.electionDate,
    fetchedAt: payload.fetchedAt,
    clerks: sortedClerks,
  };
  return new Uint8Array(Buffer.from(`${JSON.stringify(canonical, null, 2)}\n`, 'utf8'));
}

function tryDecodePreviousPayload(
  bytes: Uint8Array | null,
): WiLocal2027LedgerSnapshotPayload | null {
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { schema?: unknown }).schema === WI_LOCAL_2027_SCHEMA &&
      Array.isArray((parsed as { clerks?: unknown }).clerks)
    ) {
      return parsed as WiLocal2027LedgerSnapshotPayload;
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

  if (spec.format === 'pdf' || spec.format === 'pdf_direct') {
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
      } else if (attachmentUrl === null) {
        const failure = mapFetchRefusal(indexRes);
        return buildPreservedOrFailedLedger(spec, prior, failure.outcome, failure.message, now);
      }
    } else {
      attachmentUrl = spec.indexUrl;
    }

    if (attachmentUrl === null) {
      return buildPreservedOrFailedLedger(
        spec,
        prior,
        'format_error',
        `no candidate listing PDF link found for ${spec.jurisdictionName}`,
        now,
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

  // HTML clerk page (Madison, Eau Claire, Superior, Green Bay)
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
  const htmlText = Buffer.from(htmlRes.bytes).toString('utf8');

  if (spec.format === 'madison_html') {
    const madisonEntries = parseMadisonClerkAllFilingsHtml(htmlText);
    const recognizedLayout =
      madisonEntries.length > 0 ||
      /\b(?:common\s+council|mayor|candidate\s+filings?)\b/iu.test(htmlText);
    if (!recognizedLayout) {
      return buildPreservedOrFailedLedger(
        spec,
        prior,
        'format_error',
        `unrecognized HTML layout for ${spec.jurisdictionName}`,
        now,
      );
    }

    const declarations: WiLocalDeclarationRecord[] = [];
    const noncandidacyNotices: WiLocalNoncandidacyNoticeEvent[] = [];
    let nominationPapersCount = 0;

    for (const entry of madisonEntries) {
      const officeText = entry.office === 'Mayor' ? 'Mayor' : 'Alderperson';
      const districtText = entry.district !== null ? `District ${String(entry.district)}` : null;
      const hasCandidateMilestone =
        entry.financeRegistration === 'filed' ||
        entry.declarationOfCandidacy === 'filed' ||
        entry.economicInterest === 'filed' ||
        entry.nominationPapersAudited === 'filed';

      if (entry.noncandidacy === 'filed') {
        noncandidacyNotices.push({
          kind: 'notification_of_noncandidacy',
          clerk: spec.key,
          jurisdictionName: spec.jurisdictionName,
          officeText,
          districtText,
          incumbentName: entry.candidateName,
          filedOn: entry.filedOn,
          electionDate: WI_LOCAL_2027_ELECTION_DATE,
          amendmentUrl: spec.indexUrl,
          removesIncumbent: false,
          infersOpenSeat: false,
          infersWithdrawal: false,
        });
      }

      if (hasCandidateMilestone || entry.noncandidacy !== 'filed') {
        if (entry.nominationPapersAudited === 'filed') {
          nominationPapersCount += 1;
        }
        const actions: WiLocalActionEvent[] = [];
        if (entry.financeRegistration === 'filed' && entry.filedOn !== null) {
          actions.push({
            clerk: spec.key,
            jurisdictionName: spec.jurisdictionName,
            officeText,
            districtText,
            candidateName: entry.candidateName,
            actionKind: 'campaign_registration',
            actionDate: entry.filedOn,
            sourceUrl: spec.indexUrl,
          });
        }
        if (entry.nominationPapersAudited === 'filed' && entry.filedOn !== null) {
          actions.push({
            clerk: spec.key,
            jurisdictionName: spec.jurisdictionName,
            officeText,
            districtText,
            candidateName: entry.candidateName,
            actionKind: 'nomination_papers',
            actionDate: entry.filedOn,
            sourceUrl: spec.indexUrl,
          });
        }
        if (entry.declarationOfCandidacy === 'filed' && entry.filedOn !== null) {
          actions.push({
            clerk: spec.key,
            jurisdictionName: spec.jurisdictionName,
            officeText,
            districtText,
            candidateName: entry.candidateName,
            actionKind: 'declaration_of_candidacy',
            actionDate: entry.filedOn,
            sourceUrl: spec.indexUrl,
          });
        }
        declarations.push({
          clerk: spec.key,
          jurisdictionName: spec.jurisdictionName,
          officeText,
          districtText,
          candidateName: entry.candidateName,
          registrationDate: entry.financeRegistration === 'filed' ? entry.filedOn : null,
          nominationPapersDate: entry.nominationPapersAudited === 'filed' ? entry.filedOn : null,
          declarationDate: entry.declarationOfCandidacy === 'filed' ? entry.filedOn : null,
          filedOn: entry.filedOn,
          actions,
          sourceUrl: spec.indexUrl,
        });
      }
    }

    const totalObserved = declarations.length + noncandidacyNotices.length;
    const outcome: WiLocalClerkOutcome = totalObserved === 0 ? 'listed_empty' : 'ok';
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
      declarationCount: declarations.length,
      nominationPapersCount,
      noncandidacyCount: noncandidacyNotices.length,
      error: null,
      preservedPrior: false,
      declarations,
      noncandidacyNotices,
    };
  }

  const parsed = parseWiLocalClerkHtml(htmlText, {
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

function parseLedgerPayload(payload: WiLocal2027LedgerSnapshotPayload): WiLocal2027ParseResult {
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
    noncandidacies: [],
    heldOfficeUnresolved: [],
    incumbentOnlyMarks: [],
    malformedDateRecords: [],
    clerkFailures: [],
  };
}

function parseCollectorPayload(snap: WiLocal2027CollectorSnapshotPayload): WiLocal2027ParseResult {
  const rows: ParsedFiling[] = [];
  const heldOfficeUnresolved: WiLocalCandidateRecord[] = [];
  const incumbentOnlyMarks: WiLocalCandidateRecord[] = [];
  const malformedDateRecords: WiLocalCandidateRecord[] = [];
  const seen = new Set<string>();
  const statusLabels = new Set<string>();
  let errors = 0;

  for (const cand of snap.candidates) {
    if (looksPersonal(cand.candidateName)) {
      errors += 1;
      continue;
    }
    if (cand.malformedDates.length > 0) {
      malformedDateRecords.push(cand);
    }
    if (cand.stage === 'incumbent_only') {
      // An incumbent flag is NEVER a candidacy.
      incumbentOnlyMarks.push(cand);
      continue;
    }
    if (cand.stage === 'office_unresolved_hold' || cand.officeTitle === null) {
      // Never allocate office-unresolved declarations from incumbency or order.
      heldOfficeUnresolved.push(cand);
      continue;
    }
    const status = statusFromStage(cand.stage);
    if (status === null) continue;

    const officeText =
      cand.position !== null ? `${cand.officeTitle} (${cand.position})` : cand.officeTitle;
    const filedOn = cand.nominationDate ?? cand.declarationDate ?? cand.registrationDate ?? null;
    const row: AllowedFilingRow = {
      name: cand.candidateName,
      ...nameParts(cand.candidateName, 'first_last'),
      office_text: officeText,
      district_text: cand.position,
      jurisdiction_text: cand.clerkKey,
      party: null,
      filed_on: filedOn,
      status,
      election_date: cand.electionDate || WI_SPRING_2027_ELECTION_DATE,
      source_url: cand.sourceUrl,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: WI_STATE,
      source: WI_LOCAL_2027_SOURCE_ID,
      electionDate: row.election_date,
      officeText: `${cand.clerkKey}|${row.office_text}`,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    statusLabels.add(status);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: cand.officeSlug,
      facts: [],
    });
  }

  // Dedupe noncandidacies by authority, office, election, position, and person.
  const ncMap = new Map<string, WiNoncandidacyReceipt>();
  for (const nc of snap.noncandidacies) {
    if (looksPersonal(nc.incumbentName)) continue;
    const key = [
      nc.authorityKey,
      nc.officeSlug,
      nc.electionDate,
      nc.position ?? '',
      nc.incumbentName.toLowerCase(),
    ].join('|');
    if (!ncMap.has(key)) {
      ncMap.set(key, nc);
    }
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(),
    clerkOutcomes: [],
    failedClerks: snap.clerkFailures.map((f) => f.clerkKey),
    partialFailure: snap.clerkFailures.length > 0 && rows.length > 0,
    noncandidacyNotices: [],
    actions: [],
    declarations: [],
    noncandidacies: [...ncMap.values()],
    heldOfficeUnresolved,
    incumbentOnlyMarks,
    malformedDateRecords,
    clerkFailures: snap.clerkFailures,
  };
}

/**
 * Pure parser for the combined `wi-local-2027` snapshot envelope (supports both per-clerk
 * ledger snapshots `wi-local-2027/v1` and structured collector `version: 1` snapshots).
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
  if (parsed === null || typeof parsed !== 'object') {
    throw new FilingFormatError('wi-local-2027 snapshot body must be a JSON object');
  }
  if (
    (parsed as { schema?: unknown }).schema === WI_LOCAL_2027_SCHEMA &&
    Array.isArray((parsed as { clerks?: unknown }).clerks)
  ) {
    return parseLedgerPayload(parsed as WiLocal2027LedgerSnapshotPayload);
  }
  if (
    (parsed as { version?: unknown }).version === 1 &&
    Array.isArray((parsed as { candidates?: unknown }).candidates) &&
    Array.isArray((parsed as { noncandidacies?: unknown }).noncandidacies)
  ) {
    return parseCollectorPayload(parsed as WiLocal2027CollectorSnapshotPayload);
  }
  throw new FilingFormatError(
    'wi-local-2027 snapshot header/schema does not match wi-local-2027/v1 or version 1 schema',
  );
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

export type WiClerkCollector = {
  readonly clerkKey: string;
  readonly sourceUrl: string;
  readonly collect: (ctx: AdapterContext) => Promise<{
    readonly candidates: readonly WiLocalCandidateRecord[];
    readonly noncandidacies: readonly WiNoncandidacyReceipt[];
  }>;
};

/**
 * Runs per-clerk collectors with full error isolation so a failure on one clerk NEVER erases
 * other clerks' candidate or noncandidacy records, and stores a contact-free v1 JSON snapshot.
 */
export function createWiLocal2027(collectors: readonly WiClerkCollector[] = []): FilingAdapter {
  return {
    id: WI_LOCAL_2027_SOURCE_ID,
    state: WI_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: true,
    async fetch(ctx: AdapterContext): Promise<RawSnapshot | null> {
      if (collectors.length === 0) {
        throw new FilingFetchError(
          'fetch_failed',
          'wi-local-2027 requires configured clerk collectors',
        );
      }

      const candidates: WiLocalCandidateRecord[] = [];
      const noncandidacies: WiNoncandidacyReceipt[] = [];
      const clerkFailures: { readonly clerkKey: string; readonly reason: string }[] = [];
      const parts: string[] = [];
      let succeeded = 0;

      for (const collector of collectors) {
        try {
          const out = await collector.collect(ctx);
          succeeded += 1;
          candidates.push(...out.candidates);
          noncandidacies.push(...out.noncandidacies);
          parts.push(collector.sourceUrl);
        } catch (err) {
          clerkFailures.push({
            clerkKey: collector.clerkKey,
            reason: err instanceof Error ? err.message : 'fetch_failed',
          });
        }
      }

      if (succeeded === 0) {
        throw new FilingFetchError('fetch_failed', 'all Wisconsin local clerk collectors failed');
      }

      const payload: WiLocal2027CollectorSnapshotPayload = {
        version: 1,
        candidates,
        noncandidacies,
        clerkFailures,
      };
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      const sha256 = createHash('sha256').update(body).digest('hex');
      if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
        return null;
      }

      return putRawSnapshot(ctx.run.bucket, {
        state: WI_STATE,
        source: WI_LOCAL_2027_SOURCE_ID,
        now: ctx.run.now,
        ext: 'txt',
        body,
        url: collectors[0]?.sourceUrl ?? 'https://elections.wi.gov/',
        status: 200,
        parts,
      });
    },
    parse: parseWiLocal2027,
  };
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

export {
  WI_JOINT_COURT_CONSTITUENTS,
  WI_SPRING_2027_CLOCKS,
  WI_SPRING_2027_ELECTION_DATE,
  classifyWiNoncandidacyReceipt,
  evaluateWiConditionalExtension,
  evaluateWiJudicialEthicsRows,
  matchWiExactPosition,
  parseWiClerkDateStrict,
  parseWiCoordinateCandidateTable,
  type WiClockId,
  type WiConditionalExtensionDecision,
  type WiEthicsSeiEvaluation,
  type WiEthicsSeiRowInput,
  type WiJointCourtConstituent,
  type WiLocalCandidateRecord,
  type WiLocalCandidateStage,
  type WiNeenahRowToken,
  type WiNoncandidacyDateType,
  type WiNoncandidacyReceipt,
  type WiNoncandidacyTiming,
  type WiSpringClockEntry,
} from './parse.ts';
