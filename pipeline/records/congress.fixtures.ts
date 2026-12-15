// The Congress ingest's test set: a home bucket laid out from the saved public records (the
// Voteview excerpts, the BILLSTATUS files zipped by type, the legislators ids excerpt) and a fake
// fetcher that answers the Clerk, the Senate and GovInfo's BILLS texts from the saved files. Each
// test may change a file's text before it is stored, so the saved files stay unchanged.
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { billStatusZipUrl } from '../sources/govinfo.ts';
import { voteviewUrl } from '../sources/voteview.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import type {
  ClassifiedRollCall,
  RecordsMethod,
  SelectionRow,
  TextToLabel,
  VersionMapRow,
  VersionRow,
} from './types.ts';

const SOURCES = join(import.meta.dirname, '..', 'sources', '__fixtures__');

export const VOTEVIEW_EDITION = '2026-11-15';
export const BILLSTATUS_EDITION = '2026-11-30';
export const LEGISLATORS_EDITION = '2026-12-08';
const LAST_MODIFIED = 'Sun, 15 Nov 2026 08:00:00 GMT';

/** The two Congress entries of bodies.yaml as the stage tests use them. */
export function fixtureBodies(
  windowFrom: { house?: string | null; senate?: string | null } = {},
): RecordsBodyEntry[] {
  const base = {
    tier: 'congress',
    scope: 'US',
    state: null,
    jurisdiction: null,
    legistar_client: null,
    source: 'voteview',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'directed',
    minutes_url: null,
  } as const;
  return [
    {
      ...base,
      key: 'us-house',
      name: 'Fixture House',
      office_type_ids: ['us-house'],
      window_from: windowFrom.house ?? null,
      official_hosts: ['clerk.house.gov', 'www.congress.gov', 'www.govinfo.gov'],
      sort: 10,
    },
    {
      ...base,
      key: 'us-senate',
      name: 'Fixture Senate',
      office_type_ids: ['us-senate'],
      window_from: windowFrom.senate ?? null,
      official_hosts: ['www.senate.gov', 'www.congress.gov', 'www.govinfo.gov'],
      sort: 20,
    },
  ];
}

export async function savedText(...path: string[]): Promise<string> {
  return Buffer.from((await readSavedSample(join(SOURCES, ...path))).bytes).toString('utf8');
}

/** The saved Voteview excerpts by file name (`HS119_votes.csv`). */
export async function voteviewTexts(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const congress of [118, 119]) {
    for (const kind of ['rollcalls', 'votes', 'members']) {
      out[`HS${String(congress)}_${kind}.csv`] = await savedText(
        'voteview',
        `HS${String(congress)}_${kind}.excerpt.csv`,
      );
    }
  }
  return out;
}

/** The saved BILLSTATUS files by measure key. */
export async function billStatusTexts(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const name of await readdir(join(SOURCES, 'govinfo'))) {
    const match = /^BILLSTATUS-(\d+)([a-z]+)(\d+)\.xml$/.exec(name);
    if (match === null) continue;
    out.set(
      `congress:${match[1] ?? ''}:${match[2] ?? ''}:${match[3] ?? ''}`,
      await savedText('govinfo', name),
    );
  }
  return out;
}

async function putEdition(
  bucket: MemoryBucket,
  dataset: string,
  edition: string,
  file: string,
  url: string,
  bytes: Uint8Array,
): Promise<void> {
  await bucket.putBytes(bucketKeys.dataset(dataset, edition, file), bytes, 'text/plain');
  const recordKey = bucketKeys.dataset(dataset, edition, EDITION_RECORD_FILE);
  const existing = await bucket.getJson(recordKey, EditionRecordSchema);
  const files = (existing?.files ?? []).filter((entry) => entry.name !== file);
  files.push({
    name: file,
    url,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
    etag: null,
    last_modified: LAST_MODIFIED,
  });
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  await bucket.putJson(
    recordKey,
    {
      dataset,
      edition,
      downloaded_on: edition,
      source_url: url,
      seeded: false,
      files,
    },
    EditionRecordSchema,
  );
}

/**
 * A home bucket holding the stage's datasets: the Voteview files (each changed by `voteview` when
 * given), the BILLSTATUS files zipped by Congress and type, and the legislators ids excerpt.
 */
export async function congressBucket(
  opts: {
    voteview?: (name: string, text: string) => string;
    bucket?: MemoryBucket;
    withHr1?: boolean;
  } = {},
): Promise<MemoryBucket> {
  const bucket = opts.bucket ?? createMemoryBucket();
  for (const [name, text] of Object.entries(await voteviewTexts())) {
    const [, congress = '', kind = ''] = /^HS(\d+)_([a-z]+)\.csv$/.exec(name) ?? [];
    await putEdition(
      bucket,
      `voteview-${kind}`,
      VOTEVIEW_EDITION,
      name,
      voteviewUrl(kind as 'rollcalls', Number(congress)),
      Buffer.from(opts.voteview?.(name, text) ?? text),
    );
  }
  const zips = new Map<string, { name: string; data: Uint8Array }[]>();
  for (const [key, text] of await billStatusTexts()) {
    // H.R. 1's 2 MB status file is left out to keep each run quick; its roll calls then have no
    // measure row (counted `billstatus_missing`), which no case here reads.
    if (key === 'congress:119:hr:1' && opts.withHr1 !== true) continue;
    const [, congress = '', type = '', number = ''] = key.split(':');
    const id = `${congress}-${type}`;
    const list = zips.get(id) ?? [];
    list.push({ name: `BILLSTATUS-${congress}${type}${number}.xml`, data: Buffer.from(text) });
    zips.set(id, list);
  }
  for (const [id, entries] of zips) {
    const [congress = '', type = ''] = id.split('-');
    await putEdition(
      bucket,
      'govinfo-billstatus',
      BILLSTATUS_EDITION,
      `BILLSTATUS-${id}.zip`,
      billStatusZipUrl(Number(congress), type as 'hr'),
      storedZip(entries),
    );
  }
  await putEdition(
    bucket,
    'congress-legislators',
    LEGISLATORS_EDITION,
    'legislators-current.csv',
    'https://unitedstates.github.io/congress-legislators/legislators-current.csv',
    Buffer.from(await savedText('congress', 'legislators-senate-ids.csv')),
  );
  return bucket;
}

/**
 * The 115th to 117th Congresses' Voteview files with the header line alone: the records window
 * starts at the 115th (D-1024), and a run that holds no older roll calls reads each as empty.
 */
export async function storeEmptyPastCongresses(bucket: MemoryBucket): Promise<void> {
  const saved = await voteviewTexts();
  for (const congress of [115, 116, 117]) {
    for (const kind of ['rollcalls', 'votes', 'members'] as const) {
      const header = `${(saved[`HS118_${kind}.csv`] ?? '').split('\n')[0] ?? ''}\n`;
      await putEdition(
        bucket,
        `voteview-${kind}`,
        VOTEVIEW_EDITION,
        `HS${String(congress)}_${kind}.csv`,
        voteviewUrl(kind, congress),
        Buffer.from(header),
      );
    }
  }
}

export type Answer =
  { readonly body: string; readonly contentType: string } | Exclude<FetchResult, { kind: 'ok' }>;

const NOT_FOUND: Exclude<FetchResult, { kind: 'ok' }> = {
  kind: 'error',
  status: 404,
  reason: 'http_status',
};

export type CongressFetcher = Fetcher & {
  readonly requests: FetchRequest[];
  readonly answers: Map<string, Answer>;
};

/**
 * Answers `fetch` from `answers` (a 404 for any other URL), storing an answered body under its
 * raw-cache key as the real fetcher does; answers a conditional `download` with 304 and any
 * other download with a 404, so the stage reads the datasets the bucket already holds.
 */
export function congressFetcher(
  bucket: MemoryBucket,
  answers: Map<string, Answer>,
  fallback: (url: string) => Answer | undefined = () => undefined,
): CongressFetcher {
  const requests: FetchRequest[] = [];
  return {
    requests,
    answers,
    async fetch(req) {
      requests.push(req);
      const answer = answers.get(req.url) ?? fallback(req.url) ?? NOT_FOUND;
      if ('kind' in answer) return answer;
      const bytes = Buffer.from(answer.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'xml');
      await bucket.putBytes(cacheKey, bytes, answer.contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download(req) {
      requests.push(req);
      return Promise.resolve(
        req.conditional === undefined ? NOT_FOUND : { kind: 'not_modified', finalUrl: req.url },
      );
    },
    stream() {
      return Promise.reject(new Error('the Congress fixture fetcher streams nothing'));
    },
  };
}

/** A logger that keeps every line it writes. */
export function capturingLog(): { log: Logger; lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    log: createLogger({ service: 'pipeline', level: 'debug', sink: (line) => lines.push(line) }),
  };
}

function sha(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * A records method with fixed answers: every roll call a contested passage; each roll call tied
 * to its measure's engrossed House text (`eh`) when it has one, else its first version; every
 * measure `selected` says (all by default); a text labelled whole, as one unit.
 */
export function stubMethod(
  selected: (measureKey: string) => boolean = () => true,
): RecordsMethod & { readonly texts: string[] } {
  const texts: string[] = [];
  return {
    texts,
    classify: ({ rollCalls }) =>
      rollCalls.map((row): ClassifiedRollCall => ({
        ...row,
        kind: 'passage',
        yes_relation: 'for_measure',
        fast_track_statute: null,
        rule_id: null,
        contest: 'contested',
      })),
    tieVersions: ({ rollCalls, versions }) =>
      rollCalls.map((row): VersionMapRow => {
        const own = versions
          .filter((version: VersionRow) => version.measure_key === row.measure_key)
          .sort((a, b) => (a.source_key < b.source_key ? -1 : 1));
        const version = own.find((v) => v.version_code === 'eh') ?? own[0] ?? null;
        return {
          roll_call_key: row.source_key,
          measure_key: row.measure_key,
          version_key: version?.source_key ?? null,
          text_basis: null,
          text_sha256: null,
          division_text_sha256: [],
          full_text_sha256: null,
          raw_sha256: null,
          reason: version === null ? 'no_version' : null,
        };
      }),
    decide: ({ rollCalls, versionMap }) => {
      const tied = new Map(versionMap.map((row) => [row.roll_call_key, row.version_key]));
      return rollCalls.map((row) => ({
        ...row,
        version_key: tied.get(row.source_key) ?? null,
        not_counted_reason: null,
      }));
    },
    select: ({ bodyKey, rollCalls }) => {
      const measures = new Set(
        rollCalls.map((row) => row.measure_key).filter((key): key is string => key !== null),
      );
      return [...measures].sort().map((measureKey): SelectionRow => ({
        body_key: bodyKey,
        measure_key: measureKey,
        selected: selected(measureKey),
        basis: selected(measureKey) ? 'non_unanimous_deciding' : null,
        lopsided_only: false,
        screen: null,
      }));
    },
    textToLabel: (input): TextToLabel => {
      const text = input.tier === 'congress' ? input.text : (input.rawText ?? input.title);
      texts.push(text);
      return {
        basis: 'whole',
        units: [{ text, sha256: sha(text), division: null }],
        codeHalf: { mixed: false, quote: null },
        unitsFromSummary: false,
      };
    },
    labelBlockChars: () => 4000,
  };
}
