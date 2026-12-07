// The OpenFEC cross-check of the FEC registrations (PIPE-adapter-fec; OI-datagov-key). Only with
// FEC_API_KEY set: the candidates OpenFEC lists as first filed since yesterday are compared with the
// candidate master. It is read and counted, never written as a row. The key travels in the
// X-Api-Key header and never in a URL (12b 1.7 rule 7); a 429 stops OpenFEC calls for the run.
import { addDays } from '@citizenrun/rules';
import { z } from 'zod';
import type { RunContext } from '../../../lib/runner.ts';
import { OPENFEC_BASE_URL, openFecRunState } from '../../../sources/fec/openfec.ts';
import { candidateFacts, kindOf, sameFacts } from './candidate-master.ts';
import type { CandidateFacts } from './candidate-master.ts';

/** At most this many pages of 100 candidates are read. */
export const OPENFEC_MAX_PAGES = 20;

/** The check's counts for the run report; no name or id. */
export type OpenFecCheck =
  | { readonly status: 'skipped'; readonly reason: 'no_key' | 'rate_limited' | 'failed' }
  | {
      readonly status: 'checked';
      readonly since: string;
      readonly apiCandidates: number;
      readonly inApiNotInFile: number;
      readonly inFileNotInApi: number;
      readonly disagreeing: number;
    };

const text = z.string().max(200).nullable().optional();

const CandidateSchema = z.looseObject({
  candidate_id: z.string().max(20),
  office: text,
  state: text,
  district: text,
  party: text,
});

const PageSchema = z.looseObject({
  pagination: z.looseObject({ pages: z.number().int().min(0) }),
  results: z.array(CandidateSchema),
});

/** The candidates URL of one page; it never holds the key. */
export function openFecCandidatesUrl(minFirstFileDate: string, page: number): string {
  const query = new URLSearchParams();
  query.set('min_first_file_date', minFirstFileDate);
  query.append('office', 'H');
  query.append('office', 'S');
  query.set('per_page', '100');
  query.set('page', String(page));
  return `${OPENFEC_BASE_URL}candidates/?${query.toString()}`;
}

/**
 * Pure: the counts of one comparison. `api` holds OpenFEC's new candidates; `file` the candidate
 * master's candidates of the cycle; `newInFile` the ids the master holds today and did not hold in
 * its previous copy. A candidate in both whose office, state, district or party differ disagrees.
 */
export function compareWithFile(
  api: ReadonlyMap<string, CandidateFacts>,
  file: ReadonlyMap<string, CandidateFacts>,
  newInFile: ReadonlySet<string>,
): { inApiNotInFile: number; inFileNotInApi: number; disagreeing: number } {
  let inApiNotInFile = 0;
  let disagreeing = 0;
  for (const [id, facts] of api) {
    const filed = file.get(id);
    if (filed === undefined) {
      inApiNotInFile += 1;
    } else if (!sameFacts(facts, filed)) {
      disagreeing += 1;
    }
  }
  let inFileNotInApi = 0;
  for (const id of newInFile) {
    if (!api.has(id)) {
      inFileNotInApi += 1;
    }
  }
  return { inApiNotInFile, inFileNotInApi, disagreeing };
}

/**
 * Reads OpenFEC's candidates first filed since the day before the run's UTC date, page by page, and
 * compares them with the file. Without FEC_API_KEY no request is made and the check is skipped.
 */
export async function openFecCandidateCheck(
  run: RunContext,
  input: {
    readonly file: ReadonlyMap<string, CandidateFacts>;
    readonly newInFile: ReadonlySet<string>;
  },
): Promise<OpenFecCheck> {
  const apiKey = run.env.FEC_API_KEY;
  if (apiKey === null) {
    return { status: 'skipped', reason: 'no_key' };
  }
  const state = openFecRunState(run);
  const since = addDays(run.today, -1);
  const api = new Map<string, CandidateFacts>();
  for (let page = 1; page <= OPENFEC_MAX_PAGES; page += 1) {
    if (state.rateLimited) {
      return { status: 'skipped', reason: 'rate_limited' };
    }
    const result = await run.fetcher.fetch({
      url: openFecCandidatesUrl(since, page),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
        return { status: 'skipped', reason: 'rate_limited' };
      }
      run.log.warn('openfec.skipped', {
        kind: result.kind,
        reason: 'reason' in result ? result.reason : null,
        status,
      });
      return { status: 'skipped', reason: 'failed' };
    }
    const bytes = await run.bucket.getBytes(result.cacheKey);
    let parsed;
    try {
      parsed = PageSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      run.log.warn('openfec.skipped', { kind: 'invalid', reason: null, status: result.status });
      return { status: 'skipped', reason: 'failed' };
    }
    for (const row of parsed.data.results) {
      const id = row.candidate_id.trim();
      const kind = kindOf(id);
      if (kind === null || api.has(id)) {
        continue;
      }
      api.set(
        id,
        candidateFacts({
          kind,
          state: row.state ?? '',
          district: row.district ?? '',
          partyCode: row.party ?? '',
        }),
      );
    }
    if (page >= parsed.data.pagination.pages) {
      break;
    }
  }
  return {
    status: 'checked',
    since,
    apiCandidates: api.size,
    ...compareWithFile(api, input.file, input.newInFile),
  };
}
