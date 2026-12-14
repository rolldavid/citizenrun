// Test helpers of the state lobbying run: a streaming fake fetcher, a scripted adapter, a recording
// stage writer and fixture people. Every name is a fixture name; nothing here is real data.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { z } from 'zod';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import type { StageOutput } from '../../lib/runner.ts';
import type { StatePeople, StateOfficeTerm } from './run.ts';
import type { LobbyingReview } from './review.ts';
import { LobbyDatasetError } from './types.ts';
import type {
  LobbyCrossCheck,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
  StateLobbyingAdapterEntry,
} from './types.ts';

export type StreamAnswer =
  { readonly body: string; readonly status?: number } | Exclude<FetchResult, { kind: 'ok' }>;

export type StreamFetcher = Fetcher & { readonly requests: FetchRequest[] };

/** A fetcher whose `stream` answers from `answer`; `fetch` and `download` are never used. */
export function streamFetcher(answer: (url: string) => StreamAnswer | undefined): StreamFetcher {
  const requests: FetchRequest[] = [];
  return {
    requests,
    fetch() {
      return Promise.reject(new Error('the lobbying readers never use fetch'));
    },
    download() {
      return Promise.reject(new Error('the lobbying readers never download'));
    },
    async stream(req, consume) {
      requests.push(req);
      const found = answer(req.url);
      if (found === undefined) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      if ('kind' in found) {
        return found;
      }
      const bytes = Buffer.from(found.body, 'utf8');
      const status = found.status ?? 200;
      await consume(Readable.from([bytes]), {
        status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: false,
      };
    },
  };
}

/** A made-up Socrata metadata reply: the edition and the column list. */
export function zzMetadata(fields: readonly string[], rowsUpdatedAt: number): string {
  return JSON.stringify({
    id: 'zzzz-zzzz',
    name: 'Fixture dataset',
    rowsUpdatedAt,
    columns: [
      ...fields.map((fieldName) => ({ fieldName })),
      { fieldName: ':@computed_region_fixture' },
    ],
  });
}

export type ScriptedAdapterInput = {
  readonly state?: string;
  readonly employerYears?: readonly LobbyEmployerYear[];
  readonly officials?: readonly LobbyOfficialRecord[];
  readonly crossChecks?: readonly LobbyCrossCheck[];
  /** The part that fails its dataset, if any. */
  readonly failOn?: 'employerYears' | 'officialRecords';
  readonly changed?: boolean;
};

/** An adapter that yields the given rows and counts one request per part it is asked for. */
export function scriptedAdapter(input: ScriptedAdapterInput): {
  readonly entry: StateLobbyingAdapterEntry;
  readonly calls: string[];
} {
  const state = input.state ?? 'ZZ';
  const calls: string[] = [];
  const datasets = {
    'zz-lobby-employers': 'zz-employers-edition-1',
    'zz-lobby-officials': 'zz-officials-edition-1',
  };
  const create = (): StateLobbyingAdapter => {
    const adapter: StateLobbyingAdapter = {
      id: 'zz-lobby',
      state,
      datasets: Object.keys(datasets),
      keyDatasets: { employerYears: 'zz-lobby-employers', officialRecords: 'zz-lobby-officials' },
      async *employerYears() {
        calls.push('employerYears');
        await Promise.resolve();
        if (input.failOn === 'employerYears') {
          throw new LobbyDatasetError('zz-lobby-employers', 'failed');
        }
        yield* input.employerYears ?? [];
      },
      async *officialRecords() {
        calls.push('officialRecords');
        await Promise.resolve();
        if (input.failOn === 'officialRecords') {
          throw new LobbyDatasetError('zz-lobby-officials', 'failed');
        }
        yield* input.officials ?? [];
      },
      changed() {
        calls.push('changed');
        return Promise.resolve(input.changed ?? true);
      },
      report() {
        return {
          datasets: Object.fromEntries(
            Object.entries(datasets).map(([id, edition]) => [
              id,
              { edition, downloaded_on: '2026-12-13', source_url: `https://example.org/${id}` },
            ]),
          ),
          rowsRead: calls.length,
          requests: calls.length,
          rowsDropped: [],
        };
      },
    };
    if (input.crossChecks !== undefined) {
      const checks = input.crossChecks;
      adapter.crossCheck = async function* crossCheck() {
        calls.push('crossCheck');
        await Promise.resolve();
        yield* checks;
      };
    }
    return adapter;
  };
  return { entry: { id: 'zz-lobby', state, create }, calls };
}

export function employerYear(
  p: Partial<LobbyEmployerYear> & { employerId: string },
): LobbyEmployerYear {
  return {
    employerNameAsFiled: `Fixture Employer ${p.employerId}`,
    year: 2025,
    compensationCents: 100_000,
    expensesCents: 5_000,
    sourceUrl: `https://example.org/l3/${p.employerId}`,
    ...p,
  };
}

export function officialRecord(
  p: Partial<LobbyOfficialRecord> & { recordId: string },
): LobbyOfficialRecord {
  return {
    kind: 'official_employment',
    employerId: '11',
    employerNameAsFiled: 'Fixture Employer 11',
    officialNameAsFiled: 'Fixture Member 1',
    roleText: 'State Representative',
    year: 2025,
    amountText: '$1,000.00',
    benefitKind: 'employment',
    sourceUrl: `https://example.org/l7/${p.recordId}`,
    ...p,
  };
}

/** A reviewed fixture table of state ZZ. */
export function fixtureReview(p: Partial<LobbyingReview> = {}): LobbyingReview {
  return {
    state: 'ZZ',
    reviewed_on: '2026-12-01',
    employers: [
      {
        key: 'lobby-employer:ZZ:fixture-employer-11',
        display_name: 'Fixture Employer One',
        spellings: ['Fixture Employer 11', 'FIXTURE EMPLOYER 11 INC'],
        kind: 'organisation',
        entity: null,
      },
      {
        key: 'lobby-employer:ZZ:fixture-employer-12',
        display_name: 'Fixture Employer Two',
        spellings: ['Fixture Employer 12'],
        kind: 'organisation',
        entity: 'state:ZZ:fixture-employer-12',
      },
    ],
    officials: [
      { person_key: 'openstates:zz-member-1', filed_names: ['Fixture Member 1'], role_text: null },
      {
        person_key: 'openstates:zz-member-2',
        filed_names: ['Fixture Member 2'],
        role_text: 'Fixture board member',
      },
    ],
    not_organisation: ['Fixture Employer 19'],
    ...p,
  };
}

export function term(p: Partial<StateOfficeTerm> & { personKey: string }): StateOfficeTerm {
  return {
    name: null,
    officeKey: 'zz-state-house-1',
    officeTypeId: 'state-house',
    since: '2023-01-09',
    until: null,
    ...p,
  };
}

/** Fixture Member 1 sits in the state house; Fixture Member 2 holds no legislative office. */
export function fixturePeople(terms?: readonly StateOfficeTerm[]): StatePeople {
  return {
    terms: terms ?? [
      term({ personKey: 'openstates:zz-member-1', name: 'Fixture Member 1' }),
      term({
        personKey: 'openstates:zz-member-2',
        name: 'Fixture Member 2',
        officeKey: 'zz-fixture-board',
        officeTypeId: 'state-education-board',
      }),
    ],
    missing: [],
  };
}

export type RecordedOutput = StageOutput & {
  readonly order: string[];
  readonly rows: Map<string, Readonly<Record<string, unknown>>[]>;
  readonly json: Map<string, unknown>;
};

/** A stage writer that keeps what it is given in memory, in the order it was written. */
export function recordingOutput(): RecordedOutput {
  const order: string[] = [];
  const rows = new Map<string, Readonly<Record<string, unknown>>[]>();
  const json = new Map<string, unknown>();
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
  return {
    order,
    rows,
    json,
    async writeRows(name, source) {
      const kept: Readonly<Record<string, unknown>>[] = [];
      for await (const row of source as AsyncIterable<Readonly<Record<string, unknown>>>) {
        kept.push(row);
      }
      order.push(name);
      rows.set(name, kept);
      return { name, rows: kept.length, sha256: sha(JSON.stringify(kept)) };
    },
    writeJson<T>(name: string, value: T, schema: z.ZodType<T>) {
      schema.parse(value);
      order.push(name);
      json.set(name, value);
      return Promise.resolve({ name, rows: 1 as const, sha256: sha(JSON.stringify(value)) });
    },
  };
}
