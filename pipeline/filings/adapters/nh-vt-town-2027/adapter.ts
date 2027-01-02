// New Hampshire and Vermont March 2027 Town Meeting Day candidate filing adapters
// (`nh-town-filings-2027` and `vt-town-filings-2027`). Reuses the verified town watch lists and
// parsers from `pipeline/sources/nh-vt-town-candidates.ts`, strips all contact PII transiently in
// memory during `fetch` so zero raw personal contact fields are stored in snapshots, and preserves
// distinct 1-/2-/3-year term lengths as separate contests for stage 5 / filings matching.
import { EMAIL, PHONE, STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import {
  NH_MARCH_TOWN_WATCH_PAGES,
  VT_MARCH_TOWN_WATCH_PAGES,
  parseNhVtTownCandidatesHtml,
  parseNhVtTownCandidatesText,
} from '../../../sources/nh-vt-town-candidates.ts';
import type {
  NhVtTownContest,
  NhVtTownWatchTarget,
} from '../../../sources/nh-vt-town-candidates.ts';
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

export const NH_TOWN_FILINGS_2027_SOURCE_ID = 'nh-town-filings-2027';
export const NH_TOWN_FILINGS_2027_ELECTION_DATE = '2027-03-09';

export const VT_TOWN_FILINGS_2027_SOURCE_ID = 'vt-town-filings-2027';
export const VT_TOWN_FILINGS_2027_ELECTION_DATE = '2027-03-02';

const MAX_BYTES = 5_000_000;

export type NhVtTownSnapshotEntry = {
  readonly townName: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly contests: readonly NhVtTownContest[];
};

export type NhVtTownFilingsSnapshot = {
  readonly version: 1;
  readonly state: 'NH' | 'VT';
  readonly sourceId: string;
  readonly towns: readonly NhVtTownSnapshotEntry[];
};

function hasContactPii(value: string): boolean {
  return (
    EMAIL.test(value) || PHONE.test(value) || STREET_ADDRESS.test(value) || looksPersonal(value)
  );
}

function isTownSnapshot(value: unknown): value is NhVtTownFilingsSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj['version'] === 1 &&
    (obj['state'] === 'NH' || obj['state'] === 'VT') &&
    typeof obj['sourceId'] === 'string' &&
    Array.isArray(obj['towns'])
  );
}

/** Pure synchronous parser for `nh-town-filings-2027` and `vt-town-filings-2027` snapshots. */
export function parseNhVtTownFilingsSnapshot(
  raw: Uint8Array,
  expectedState: 'NH' | 'VT',
  expectedSourceId: string,
): ParseResult {
  const text = new TextDecoder('utf-8').decode(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FilingFormatError(`invalid ${expectedSourceId} snapshot JSON`);
  }
  if (!isTownSnapshot(parsed) || parsed.state !== expectedState) {
    throw new FilingFormatError(`unexpected ${expectedSourceId} snapshot shape`);
  }

  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();

  for (const town of parsed.towns) {
    if (hasContactPii(town.townName)) continue;
    for (const contest of town.contests) {
      const officeText =
        contest.termYears !== null
          ? `${contest.officeTitle} (${String(contest.termYears)}-Year Term)`
          : contest.officeTitle;
      if (hasContactPii(officeText)) continue;
      for (const candidateName of contest.candidates) {
        if (hasContactPii(candidateName)) continue;
        const key = filingKey({
          state: expectedState,
          source: expectedSourceId,
          electionDate: town.electionDate,
          officeText: `${town.townName} — ${officeText}`,
          rawName: candidateName,
        });
        if (seen.has(key)) continue;
        seen.add(key);

        const parts = nameParts(candidateName, 'first_last');
        const row: AllowedFilingRow = {
          name: candidateName,
          first_name: parts.first_name,
          middle_name: parts.middle_name,
          last_name: parts.last_name,
          suffix: parts.suffix,
          office_text: officeText,
          district_text: null,
          jurisdiction_text: town.townName,
          party: null,
          status: 'filed',
          filed_on: null,
          election_date: town.electionDate,
          source_url: town.sourceUrl,
        };
        rows.push({
          row,
          officeHint: null,
          electionKind: 'general',
          facts: [],
        });
      }
    }
  }

  return {
    rows,
    errors: 0,
    partyLabels: [],
    statusLabels: rows.length > 0 ? ['filed'] : [],
  };
}

async function fetchTownFilingsSnapshot(
  ctx: AdapterContext,
  fetcher: Fetcher,
  opts: {
    readonly state: 'NH' | 'VT';
    readonly sourceId: string;
    readonly targets: readonly NhVtTownWatchTarget[];
  },
): Promise<RawSnapshot | null> {
  const towns: NhVtTownSnapshotEntry[] = [];
  let fetchedAny = false;

  for (const target of opts.targets) {
    const chunks: Uint8Array[] = [];
    const res = await fetcher.stream(
      {
        url: target.url,
        class: 'adapter',
        state: opts.state,
        purpose: `snapshot:${opts.sourceId}:${target.registryKey}`,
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
    if (res.kind !== 'streamed' || res.aborted || res.status !== 200) continue;
    fetchedAny = true;

    const bytes = new Uint8Array(Buffer.concat(chunks));
    const parsed =
      target.kind === 'pdf'
        ? parseNhVtTownCandidatesText(await extractCandidatePdfText(bytes))
        : parseNhVtTownCandidatesHtml(new TextDecoder('utf-8').decode(bytes));

    // Keep only PII-free contests and candidate names in the stored snapshot.
    const cleanContests: NhVtTownContest[] = [];
    for (const contest of parsed.contests) {
      if (hasContactPii(contest.officeTitle)) continue;
      const cleanCandidates = contest.candidates.filter((c) => !hasContactPii(c));
      if (cleanCandidates.length === 0) continue;
      cleanContests.push({
        contestKey: contest.contestKey,
        officeTitle: contest.officeTitle,
        termYears: contest.termYears,
        voteFor: contest.voteFor,
        candidates: cleanCandidates,
      });
    }

    towns.push({
      townName: target.townName,
      sourceUrl: res.finalUrl,
      electionDate: target.electionDate,
      contests: cleanContests,
    });
  }

  if (!fetchedAny && opts.targets.length > 0) {
    throw new FilingFetchError('fetch_failed');
  }

  const primaryUrl = towns[0]?.sourceUrl ?? opts.targets[0]?.url ?? 'https://www.sos.nh.gov/';
  const snapshot: NhVtTownFilingsSnapshot = {
    version: 1,
    state: opts.state,
    sourceId: opts.sourceId,
    towns,
  };
  return putRawSnapshot(ctx.run.bucket, {
    state: opts.state,
    source: opts.sourceId,
    now: ctx.run.now,
    ext: 'txt',
    body: new Uint8Array(Buffer.from(JSON.stringify(snapshot), 'utf8')),
    url: primaryUrl,
    status: 200,
  });
}

export function createNhTownFilings2027(deps: {
  fetcher: Fetcher | null;
  targets?: readonly NhVtTownWatchTarget[];
}): FilingAdapter {
  const targets = deps.targets ?? NH_MARCH_TOWN_WATCH_PAGES;
  return {
    id: NH_TOWN_FILINGS_2027_SOURCE_ID,
    state: 'NH',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) =>
      fetchTownFilingsSnapshot(ctx, deps.fetcher ?? ctx.run.fetcher, {
        state: 'NH',
        sourceId: NH_TOWN_FILINGS_2027_SOURCE_ID,
        targets,
      }),
    parse: (raw) => parseNhVtTownFilingsSnapshot(raw, 'NH', NH_TOWN_FILINGS_2027_SOURCE_ID),
  };
}

export function createVtTownFilings2027(deps: {
  fetcher: Fetcher | null;
  targets?: readonly NhVtTownWatchTarget[];
}): FilingAdapter {
  const targets = deps.targets ?? VT_MARCH_TOWN_WATCH_PAGES;
  return {
    id: VT_TOWN_FILINGS_2027_SOURCE_ID,
    state: 'VT',
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) =>
      fetchTownFilingsSnapshot(ctx, deps.fetcher ?? ctx.run.fetcher, {
        state: 'VT',
        sourceId: VT_TOWN_FILINGS_2027_SOURCE_ID,
        targets,
      }),
    parse: (raw) => parseNhVtTownFilingsSnapshot(raw, 'VT', VT_TOWN_FILINGS_2027_SOURCE_ID),
  };
}

/** Registered NH March 2027 Town & School filing adapter. */
export const nhTownFilings2027: FilingAdapter = createNhTownFilings2027({ fetcher: null });

/** Registered VT March 2027 Town Meeting Day filing adapter. */
export const vtTownFilings2027: FilingAdapter = createVtTownFilings2027({ fetcher: null });
