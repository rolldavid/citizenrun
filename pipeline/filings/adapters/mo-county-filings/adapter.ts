// Missouri county April 6, 2027 municipal candidate filings adapter (`mo-county-filings`).
// Reads live Missouri county clerk candidate filing pages and PDFs (including Laclede County HTML
// and Jefferson County PDF) strictly in memory, strips home addresses, phone numbers, and emails
// via `parseMoCountyFilingList` before writing a zero-PII UTF-8 JSON snapshot, and isolates each
// county so one unavailable county never blocks healthy counties or erases prior supported rows.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { extractPdfText } from '../../../crawlers/text-pdf.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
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
  MO_APRIL_2027_DATE,
  MO_COUNTY_FILINGS_SOURCE_PREFIX,
  parseMoCountyFilingList,
} from './parse.ts';

export const MO_COUNTY_FILINGS_SOURCE_ID = MO_COUNTY_FILINGS_SOURCE_PREFIX;
export const MO_COUNTY_FILINGS_STATE = 'MO';
export const MO_COUNTY_FILINGS_SCHEMA = 'mo-county-filings/v1';

const PDF_MAX_BYTES = 20_000_000;

export type MoCountyFilingSourceSpec = {
  readonly key: string;
  readonly countyName: string;
  readonly url: string;
  readonly format: 'html' | 'pdf';
  /** True when the upstream file prints personal home addresses or phone numbers. */
  readonly containsPii?: boolean;
};

/** Official Missouri county April 6, 2027 candidate filing lists (St. Louis City is read by `mo-st-louis-2027`). */
export const MO_COUNTY_FILINGS_SOURCES: readonly MoCountyFilingSourceSpec[] = Object.freeze([
  {
    key: 'laclede',
    countyName: 'Laclede County',
    url: 'https://lacledecountyclerk.org/candidate-filings/',
    format: 'html',
  },
  {
    key: 'jefferson',
    countyName: 'Jefferson County',
    url: 'https://www.jeffcomo.gov/DocumentCenter/View/23147/April-6-2027-General-Municipal-Election-Candidate-Filings-PDF',
    format: 'pdf',
    containsPii: true,
  },
  {
    key: 'boone',
    countyName: 'Boone County',
    url: 'https://www.boonemo.gov/clerk/elections/candidate-filing.asp',
    format: 'html',
  },
  {
    key: 'daviess',
    countyName: 'Daviess County',
    url: 'https://daviesscoelections.com/resources-for-candidates/offices-up-for-election/',
    format: 'html',
  },
  {
    key: 'johnson',
    countyName: 'Johnson County',
    url: 'https://www.jocomo.gov/CivicAlerts.aspx?AID=70',
    format: 'html',
  },
  {
    key: 'mcdonald',
    countyName: 'McDonald County',
    url: 'https://mcdonaldcountymo.gov/local-candidate-filing-information/',
    format: 'html',
  },
  {
    key: 'perry',
    countyName: 'Perry County',
    url: 'https://perrycountymo.us/521/Candidate-Information',
    format: 'html',
  },
  {
    key: 'pettis',
    countyName: 'Pettis County',
    url: 'https://pettisclerk.gov/',
    format: 'html',
  },
  {
    key: 'kceb',
    countyName: 'Kansas City Board of Election Commissioners',
    url: 'https://kceb.org/candidates/',
    format: 'html',
  },
]);

export type MoCountySanitizedRow = {
  readonly name: string;
  readonly office_text: string;
  readonly filed_on: string | null;
  readonly election_date: string;
  readonly source_url: string;
};

export type MoCountyLedgerEntry = {
  readonly key: string;
  readonly countyName: string;
  readonly sourceUrl: string;
  readonly outcome:
    | 'ok'
    | 'stale_election'
    | 'no_election_date'
    | 'disallowed'
    | 'challenge'
    | 'fetch_failed'
    | 'parse_failed';
  readonly printedElectionDate: string | null;
  readonly editionTimestamp: string | null;
  readonly strippedPiiCount: number;
  readonly preservedPrior: boolean;
  /** Sanitized, zero-PII candidate rows extracted in memory by `parseMoCountyFilingList`. */
  readonly rows: readonly MoCountySanitizedRow[];
  /** Optional raw page text (tests/replay only; live fetches NEVER store raw bodies). */
  readonly rawText?: string;
};

export type MoCountyFilingsSnapshotPayload = {
  readonly schema: typeof MO_COUNTY_FILINGS_SCHEMA;
  readonly electionDate: string;
  readonly fetchedAt: string;
  readonly counties: readonly MoCountyLedgerEntry[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && Buffer.from(bytes.subarray(0, 4)).toString('latin1') === '%PDF';
}

function isHealthyOutcome(outcome: MoCountyLedgerEntry['outcome']): boolean {
  return outcome === 'ok' || outcome === 'stale_election' || outcome === 'no_election_date';
}

function tryDecodePreviousPayload(bytes: Uint8Array | null): MoCountyFilingsSnapshotPayload | null {
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown;
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      (parsed as { schema?: unknown }).schema === MO_COUNTY_FILINGS_SCHEMA &&
      Array.isArray((parsed as { counties?: unknown }).counties)
    ) {
      return parsed as MoCountyFilingsSnapshotPayload;
    }
  } catch {
    return null;
  }
  return null;
}

/** Serializes sanitized county ledgers into a deterministic UTF-8 JSON snapshot body. */
export function encodeMoCountyFilingsSnapshot(payload: MoCountyFilingsSnapshotPayload): Uint8Array {
  const canonical: MoCountyFilingsSnapshotPayload = {
    schema: MO_COUNTY_FILINGS_SCHEMA,
    electionDate: payload.electionDate,
    fetchedAt: payload.fetchedAt,
    counties: [...payload.counties].sort((a, b) => byteOrder(a.key, b.key)),
  };
  return new Uint8Array(Buffer.from(`${JSON.stringify(canonical, null, 2)}\n`, 'utf8'));
}

function buildPreservedOrFailedEntry(
  spec: MoCountyFilingSourceSpec,
  prior: MoCountyLedgerEntry | null,
  outcome: 'disallowed' | 'challenge' | 'fetch_failed' | 'parse_failed',
): MoCountyLedgerEntry {
  const rows = prior?.rows ?? [];
  return {
    key: spec.key,
    countyName: spec.countyName,
    sourceUrl: spec.url,
    outcome,
    printedElectionDate: prior?.printedElectionDate ?? null,
    editionTimestamp: prior?.editionTimestamp ?? null,
    strippedPiiCount: 0,
    preservedPrior: prior !== null && rows.length > 0,
    rows,
  };
}

async function fetchOneMoCounty(
  fetcher: Fetcher,
  spec: MoCountyFilingSourceSpec,
  prior: MoCountyLedgerEntry | null,
): Promise<MoCountyLedgerEntry> {
  const maxBytes = spec.format === 'pdf' ? PDF_MAX_BYTES : PAGE_MAX_BYTES;
  const answer = await readInMemory(
    fetcher,
    {
      url: spec.url,
      class: 'adapter',
      method: 'GET',
      state: MO_COUNTY_FILINGS_STATE,
      purpose: `snapshot:${MO_COUNTY_FILINGS_SOURCE_ID}:${spec.key}`,
    },
    maxBytes,
  );
  if (answer.kind !== 'read') {
    const outcome =
      answer.kind === 'challenge'
        ? 'challenge'
        : answer.kind === 'disallowed' || (answer.kind === 'error' && answer.status === 403)
          ? 'disallowed'
          : 'fetch_failed';
    return buildPreservedOrFailedEntry(spec, prior, outcome);
  }

  let text: string;
  if (spec.format === 'pdf' || isPdfBytes(answer.bytes)) {
    try {
      const extracted = await extractPdfText(answer.bytes);
      text = extracted.text;
    } catch {
      return buildPreservedOrFailedEntry(spec, prior, 'parse_failed');
    }
  } else {
    text = new TextDecoder('utf-8').decode(answer.bytes);
  }

  const parsed = parseMoCountyFilingList({
    text,
    sourceUrl: spec.url,
    countyName: spec.countyName,
    sourceId: MO_COUNTY_FILINGS_SOURCE_ID,
    targetElectionDate: MO_APRIL_2027_DATE,
  });

  const safeRows: MoCountySanitizedRow[] = [];
  for (const item of parsed.parseResult.rows) {
    const { row } = item;
    if (
      looksPersonal(row.name) ||
      looksPersonal(row.office_text) ||
      (row.jurisdiction_text !== null && looksPersonal(row.jurisdiction_text))
    ) {
      continue;
    }
    safeRows.push({
      name: row.name,
      office_text: row.office_text,
      filed_on: row.filed_on,
      election_date: row.election_date,
      source_url: row.source_url,
    });
  }

  return {
    key: spec.key,
    countyName: spec.countyName,
    sourceUrl: spec.url,
    outcome: parsed.status,
    printedElectionDate: parsed.printedElectionDate,
    editionTimestamp: parsed.editionTimestamp,
    strippedPiiCount: parsed.strippedPiiCount,
    preservedPrior: false,
    rows: safeRows,
  };
}

/**
 * Pure synchronous parser for `mo-county-filings` UTF-8 JSON snapshots.
 * Re-validates every emitted row against `looksPersonal` and deduplicates by `filingKey`.
 */
export function parseMoCountyFilings(raw: Uint8Array): ParseResult {
  if (isPdfBytes(raw)) {
    throw new FilingFormatError('mo-county-filings snapshot must be sanitized JSON, not raw PDF');
  }
  const text = new TextDecoder('utf-8').decode(raw).trim();
  if (text === '' || text.startsWith('<')) {
    throw new FilingFormatError('mo-county-filings snapshot must be valid JSON, not HTML/empty');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new FilingFormatError('mo-county-filings snapshot is not valid JSON');
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { schema?: unknown }).schema !== MO_COUNTY_FILINGS_SCHEMA ||
    !Array.isArray((parsed as { counties?: unknown }).counties)
  ) {
    throw new FilingFormatError('mo-county-filings snapshot schema is invalid');
  }

  const payload = parsed as MoCountyFilingsSnapshotPayload;
  const targetElectionDate = payload.electionDate || MO_APRIL_2027_DATE;
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  let errors = 0;

  for (const county of payload.counties) {
    const countyRows: readonly MoCountySanitizedRow[] =
      county.rawText !== undefined
        ? parseMoCountyFilingList({
            text: county.rawText,
            sourceUrl: county.sourceUrl,
            countyName: county.countyName,
            sourceId: MO_COUNTY_FILINGS_SOURCE_ID,
            targetElectionDate,
          }).parseResult.rows.map((r) => ({
            name: r.row.name,
            office_text: r.row.office_text,
            filed_on: r.row.filed_on,
            election_date: r.row.election_date,
            source_url: r.row.source_url,
          }))
        : county.rows;

    for (const item of countyRows) {
      const name = item.name.replace(/\s+/gu, ' ').trim();
      const officeText = item.office_text.replace(/\s+/gu, ' ').trim();
      if (name === '' || officeText === '' || looksPersonal(name) || looksPersonal(officeText)) {
        errors += 1;
        continue;
      }
      let sourceUrl: string;
      try {
        sourceUrl = new URL(item.source_url || county.sourceUrl).href;
      } catch {
        errors += 1;
        continue;
      }

      const row: AllowedFilingRow = {
        name,
        ...nameParts(name, 'first_last'),
        office_text: officeText,
        district_text: null,
        jurisdiction_text: county.countyName,
        party: null,
        filed_on: item.filed_on ?? null,
        status: 'filed',
        election_date: item.election_date || targetElectionDate,
        source_url: sourceUrl,
      };

      if (Object.values(row).some((val) => typeof val === 'string' && looksPersonal(val))) {
        errors += 1;
        continue;
      }

      const key = filingKey({
        state: MO_COUNTY_FILINGS_STATE,
        source: MO_COUNTY_FILINGS_SOURCE_ID,
        electionDate: row.election_date,
        officeText: `${county.countyName}|${row.office_text}`,
        rawName: row.name,
      });
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push({
        row,
        electionKind: 'general',
        officeHint: null,
        facts: [],
      });
    }
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: rows.length > 0 ? ['filed'] : [],
    withheld: 0,
  };
}

/**
 * Streams every configured Missouri county filing list in memory, drops personal contact fields
 * before serialization, preserves prior rows for any temporarily unreachable county, and stores
 * one sanitized UTF-8 JSON snapshot under `raw/filings/MO/`.
 */
export async function fetchMoCountyFilings(
  ctx: AdapterContext,
  fetcher: Fetcher,
  sources: readonly MoCountyFilingSourceSpec[] = MO_COUNTY_FILINGS_SOURCES,
): Promise<RawSnapshot> {
  const prevBytes =
    ctx.previous !== null ? await ctx.run.bucket.getBytes(ctx.previous.rawKey) : null;
  const priorPayload = tryDecodePreviousPayload(prevBytes);
  const priorByKey = new Map<string, MoCountyLedgerEntry>(
    (priorPayload?.counties ?? []).map((entry) => [entry.key, entry]),
  );

  const counties: MoCountyLedgerEntry[] = [];
  const healthyUrls: string[] = [];

  for (const spec of sources) {
    const ledger = await fetchOneMoCounty(fetcher, spec, priorByKey.get(spec.key) ?? null);
    counties.push(ledger);
    if (isHealthyOutcome(ledger.outcome)) {
      healthyUrls.push(spec.url);
    }
  }

  const healthyCount = counties.filter((c) => isHealthyOutcome(c.outcome)).length;
  const preservedCount = counties.filter((c) => c.preservedPrior).length;
  if (healthyCount === 0 && preservedCount === 0) {
    const first = counties[0]?.outcome;
    const reason =
      first === 'challenge' ? 'challenge' : first === 'disallowed' ? 'disallowed' : 'fetch_failed';
    throw new FilingFetchError(
      reason,
      counties.map((c) => `${c.key}:${c.outcome}`).join(', ') || 'no Missouri county readable',
    );
  }

  const body = encodeMoCountyFilingsSnapshot({
    schema: MO_COUNTY_FILINGS_SCHEMA,
    electionDate: MO_APRIL_2027_DATE,
    fetchedAt: ctx.run.now.toISOString(),
    counties,
  });

  return putRawSnapshot(ctx.run.bucket, {
    state: MO_COUNTY_FILINGS_STATE,
    source: MO_COUNTY_FILINGS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: healthyUrls[0] ?? sources[0]?.url ?? 'https://lacledecountyclerk.org/candidate-filings/',
    status: 200,
    ...(healthyUrls.length > 1 ? { parts: healthyUrls } : {}),
  });
}

export function createMoCountyFilings(deps: {
  readonly fetcher: Fetcher | null;
  readonly sources?: readonly MoCountyFilingSourceSpec[];
}): FilingAdapter {
  return {
    id: MO_COUNTY_FILINGS_SOURCE_ID,
    state: MO_COUNTY_FILINGS_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchMoCountyFilings(ctx, deps.fetcher ?? ctx.run.fetcher, deps.sources),
    parse: (raw) => parseMoCountyFilings(raw),
  };
}

/** Registered Missouri county April 2027 municipal candidate filings adapter. */
export const moCountyFilings: FilingAdapter = createMoCountyFilings({ fetcher: null });
