import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import { bucketKeys, selectionKey, versionMapKey } from '../lib/bucket.ts';
import type * as DataFiles from '../lib/data-files.ts';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { CONGRESS_TERMS_DATASET, LEGISLATORS_HISTORICAL_FILE } from '../sources/congress-terms.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { billTextUrl } from '../sources/govinfo-text.ts';
import { clerkUrl } from '../sources/house-clerk.ts';
import { senateXmlUrl } from '../sources/senate-lis.ts';
import { voteviewUrl } from '../sources/voteview.ts';
import type { VoteviewKind } from '../sources/voteview.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  CONGRESS_NEW_CHECKS_PER_RUN,
  SENATE_NEW_CHECKS_PER_RUN,
  SENATE_RECHECK_DAYS,
  createRecordsCongressStage,
  planCrossChecks,
  readPassed,
  STAGE_ID,
} from './congress.ts';
import type { CheckCandidate } from './congress.ts';
import type { RecordsMethod } from './types.ts';
import type { Answer, CongressFetcher } from './congress.fixtures.ts';
import {
  BILLSTATUS_EDITION,
  billStatusTexts,
  VOTEVIEW_EDITION,
  capturingLog,
  congressBucket,
  congressFetcher,
  fixtureBodies,
  savedText,
  stubMethod,
  voteviewTexts,
} from './congress.fixtures.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { publishFixtureFullBundle } from './own-words.fixtures.ts';
import { cleanText, congressGovUrl, ordinal, shrinkFailures } from './congress-rows.ts';
import { INGEST_REPORT_FILE } from './io.ts';
import {
  ClerkCheckRowSchema,
  DIVISION_TEXTS_MAX,
  RecordsIngestReportSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';
import type { RecordsIngestReport, RecordsRollCallRow } from './rows.ts';

// bodies.yaml is written beside this package; the stage reads these two entries instead.
let FIXTURE_BODIES: RecordsBodyEntry[] = fixtureBodies();
vi.mock('../lib/data-files.ts', async (importOriginal) => {
  const real = await importOriginal<typeof DataFiles>();
  const emptyDir = mkdtempSync(join(tmpdir(), 'records-bodies-'));
  return {
    ...real,
    loadRecordsFiles: () => ({ ...real.loadRecordsFiles(emptyDir), bodies: FIXTURE_BODIES }),
  };
});

const SOURCES = join(import.meta.dirname, '..', 'sources', '__fixtures__');
const SELECT_FIXTURES = join(import.meta.dirname, '__fixtures__', 'select-sponsored');
const NOW = new Date('2026-12-08T12:00:00.000Z');
/** A case runs the whole stage over the saved files up to three times. */
const STAGE_CASE_MS = 60_000;

beforeEach(() => {
  FIXTURE_BODIES = fixtureBodies();
});

/** Every saved Clerk file by its URL, and the saved BILLS texts by theirs. */
async function savedAnswers(): Promise<Map<string, Answer>> {
  const answers = new Map<string, Answer>();
  for (const name of readdirSync(join(SOURCES, 'congress', 'clerk'))) {
    const match = /^house_(\d+)_(\d)_(\d+)\.xml$/.exec(name);
    if (match === null) continue;
    answers.set(clerkUrl(Number(match[1]), Number(match[2]) as 1 | 2, Number(match[3])), {
      body: await savedText('congress', 'clerk', name),
      contentType: 'application/xml',
    });
  }
  for (const [congress, session, type, number, code, dir] of [
    [119, 2, 'hr', 1834, 'eh', 'govinfo'],
    [119, 2, 'hr', 6500, 'eh', 'govinfo'],
    [118, 1, 'hr', 6126, 'eh', join('congress', 'bills')],
  ] as const) {
    answers.set(billTextUrl(congress, session, type, number, code), {
      body: await savedText(dir, `BILLS-${String(congress)}${type}${String(number)}${code}.xml`),
      contentType: 'text/xml',
    });
  }
  return answers;
}

/** The 115th Congress's saved files, the senate file and the past member, from D-1024's history. */
const HISTORY = join(import.meta.dirname, '__fixtures__', 'history');

async function historyText(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(HISTORY, name))).bytes).toString('utf8');
}

/** Stores one file of a dataset edition and lists it in the edition's record. */
async function storeEdition(
  bucket: MemoryBucket,
  file: { dataset: string; edition: string; name: string; url: string; text: string },
): Promise<void> {
  const bytes = Buffer.from(file.text);
  await bucket.putBytes(
    bucketKeys.dataset(file.dataset, file.edition, file.name),
    bytes,
    'text/plain',
  );
  const recordKey = bucketKeys.dataset(file.dataset, file.edition, EDITION_RECORD_FILE);
  const existing = await bucket.getJson(recordKey, EditionRecordSchema);
  const files = (existing?.files ?? []).filter((entry) => entry.name !== file.name);
  files.push({
    name: file.name,
    url: file.url,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
    etag: null,
    last_modified: 'Sun, 15 Nov 2026 08:00:00 GMT',
  });
  files.sort((a, b) => (a.name < b.name ? -1 : 1));
  await bucket.putJson(
    recordKey,
    {
      dataset: file.dataset,
      edition: file.edition,
      downloaded_on: file.edition,
      source_url: file.url,
      seeded: false,
      files,
    },
    EditionRecordSchema,
  );
}

/**
 * The 115th to 117th Congresses' Voteview files: the 115th's saved excerpts (changed by `history`)
 * when `history` is given, else, like the 116th's and 117th's, the header line alone.
 */
async function storeHistoryCongresses(
  bucket: MemoryBucket,
  history: ((name: string, text: string) => string) | undefined,
): Promise<void> {
  const saved = await voteviewTexts();
  for (const congress of [115, 116, 117]) {
    for (const kind of ['rollcalls', 'votes', 'members'] as const satisfies VoteviewKind[]) {
      const name = `HS${String(congress)}_${kind}.csv`;
      const header = `${(saved[`HS118_${kind}.csv`] ?? '').split('\n')[0] ?? ''}\n`;
      const text =
        congress === 115 && history !== undefined
          ? history(name, await historyText(`HS115_${kind}.excerpt.csv`))
          : header;
      await storeEdition(bucket, {
        dataset: `voteview-${kind}`,
        edition: VOTEVIEW_EDITION,
        name,
        url: voteviewUrl(kind, congress),
        text,
      });
    }
  }
}

/** The saved excerpt of `legislators-historical.yaml`, as the people stage stores the file. */
async function storePastLegislators(bucket: MemoryBucket): Promise<void> {
  await storeEdition(bucket, {
    dataset: CONGRESS_TERMS_DATASET,
    edition: '2026-12-08',
    name: LEGISLATORS_HISTORICAL_FILE,
    url: 'https://unitedstates.github.io/congress-legislators/legislators-historical.yaml',
    text: await historyText('legislators-historical.excerpt.yaml'),
  });
}

type Run = {
  exitCode: 0 | 1;
  bucket: MemoryBucket;
  fetcher: CongressFetcher;
  lines: string[];
};

async function runCongress(
  opts: {
    bucket?: MemoryBucket;
    now?: Date;
    answers?: (answers: Map<string, Answer>) => void;
    fallback?: (url: string) => Answer | undefined;
    voteview?: (name: string, text: string) => string;
    /** Stores the 115th Congress's saved excerpts, changed by this function. */
    history?: (name: string, text: string) => string;
    pastLegislators?: boolean;
    checksPerRun?: number;
    selected?: (measureKey: string) => boolean;
    /** The units a version's voted text splits into, by version key; one when absent. */
    textUnits?: (versionKey: string) => number;
    runId?: string;
  } = {},
): Promise<Run> {
  const bucket =
    opts.bucket ??
    (await congressBucket(opts.voteview === undefined ? {} : { voteview: opts.voteview }));
  if (opts.bucket !== undefined && opts.voteview !== undefined) {
    await congressBucket({ bucket, voteview: opts.voteview });
  }
  if (opts.bucket === undefined || opts.history !== undefined) {
    await storeHistoryCongresses(bucket, opts.history);
  }
  if (opts.pastLegislators === true) await storePastLegislators(bucket);
  const answers = await savedAnswers();
  opts.answers?.(answers);
  const fetcher = congressFetcher(bucket, answers, opts.fallback);
  const { log, lines } = capturingLog();
  const ctx = fixtureContext({
    bucket,
    fetcher,
    now: opts.now ?? NOW,
    log,
    runId: opts.runId ?? 'congress-run-1',
  });
  const base = stubMethod(opts.selected);
  const textUnits = opts.textUnits;
  const method: RecordsMethod =
    textUnits === undefined
      ? base
      : {
          ...base,
          textToLabel: (input) => {
            const n = input.tier === 'congress' ? textUnits(input.versionKey) : 1;
            if (n === 1 || input.tier !== 'congress') return base.textToLabel(input);
            // Made-up division texts, one per division of the version.
            return {
              basis: 'capped',
              units: Array.from({ length: n }, (_, i) => {
                const text = `DIVISION ${String(i + 1)}—FIXTURE ${input.versionKey}`;
                const sha256 = createHash('sha256').update(text).digest('hex');
                return { text, sha256, division: null };
              }),
              codeHalf: { mixed: true, quote: null },
              unitsFromSummary: false,
            };
          },
        };
  const stage = createRecordsCongressStage(
    method,
    opts.checksPerRun === undefined ? {} : { newChecksPerRun: opts.checksPerRun },
  );
  const { exitCode } = await runStage(stage, ctx, ['US'], { dryRun: false });
  return { exitCode, bucket, fetcher, lines };
}

async function rows<T>(bucket: MemoryBucket, file: string, schema: ZodType<T>) {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, STAGE_ID, 'US', file, schema)) out.push(row);
  return out;
}

async function report(bucket: MemoryBucket): Promise<RecordsIngestReport> {
  const bytes = await bucket.getBytes(bucketKeys.stageOut(STAGE_ID, 'US', INGEST_REPORT_FILE));
  return RecordsIngestReportSchema.parse(JSON.parse(Buffer.from(bytes ?? []).toString('utf8')));
}

async function rollCall(bucket: MemoryBucket, key: string): Promise<RecordsRollCallRow> {
  const found = (await rows(bucket, 'roll_calls', RecordsRollCallRowSchema)).find(
    (row) => row.source_key === key,
  );
  if (found === undefined) throw new Error(`no roll call ${key}`);
  return found;
}

/** Replaces the cast code of one member-vote row of a Voteview votes file. */
function setCastCode(text: string, rollnumber: number, icpsr: string, code: string): string {
  const pattern = new RegExp(`^(119,House,${String(rollnumber)},${icpsr},)\\d+,`, 'm');
  if (!pattern.test(text)) throw new Error('no such vote row');
  return text.replace(pattern, `$1${code},`);
}

const NO_CLERK = (url: string): Answer | undefined =>
  url.startsWith('https://clerk.house.gov/')
    ? { kind: 'error', status: 503, reason: 'http_status' }
    : undefined;

describe('the Congress ingest', { timeout: STAGE_CASE_MS }, () => {
  it('writes every file, the report and, after the meta, the state', async () => {
    const run = await runCongress();
    expect(run.exitCode).toBe(0);
    const meta = await readStageMeta(run.bucket, STAGE_ID, 'US');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      [
        'clerk_checks',
        'congress_counts',
        'measure_sponsors',
        'measure_versions',
        'measures',
        'member_votes',
        'members',
        'recorded_votes',
        'report.json',
        'roll_calls',
        'selection',
      ].sort(),
    );
    for (const body of ['us-house', 'us-senate']) {
      expect(await run.bucket.head(versionMapKey(body))).not.toBeNull();
      expect(await run.bucket.head(selectionKey(body))).not.toBeNull();
    }
    const out = await report(run.bucket);
    expect(out.counts['roll_calls_us_house']).toBe(11);
    expect(out.counts['window_from_unknown_us_house']).toBe(1);
    expect(out.source_hosts).toEqual(
      expect.arrayContaining(['clerk.house.gov', 'www.senate.gov', 'www.congress.gov']),
    );
    expect(Object.keys(meta?.datasets ?? {})).toEqual(
      expect.arrayContaining(['voteview-rollcalls:118', 'govinfo-billstatus:119-hr']),
    );
  });

  it('House party tallies equal the XML totals', async () => {
    const run = await runCongress();
    const roll = await rollCall(run.bucket, 'house:119:2:323');
    expect(roll.cross_check).toBe('clerk');
    expect(roll.party_tallies).toEqual([
      { party: 'democratic', yes: 210, no: 0, other: 4 },
      { party: 'independent', yes: 1, no: 0, other: 0 },
      { party: 'republican', yes: 181, no: 18, other: 19 },
    ]);
    expect([roll.yes_count, roll.no_count, roll.present_count, roll.not_voting_count]).toEqual([
      392, 18, 0, 23,
    ]);
    expect(roll.source_url).toBe('https://clerk.house.gov/evs/2026/roll323.xml');
    expect(roll.question).toBe('On Passage');
    expect(roll.motion_text).toBe('On Passage: Major Richard Star Act');
    expect(roll.passed).toBe(true);
    expect(roll.tally_only).toBe(false);
  });

  it('Clerk wins a disagreement', async () => {
    // Adams (A000370) voted Yea on roll 323 (Voteview rollnumber 683); Voteview is given Nay.
    const icpsr = '21545';
    const run = await runCongress({
      voteview: (name, text) =>
        name === 'HS119_votes.csv' ? setCastCode(text, 683, icpsr, '6') : text,
    });
    const votes = await rows(run.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(votes.find((row) => row.source_key === 'house:119:2:323|bioguide:A000370')?.option).toBe(
      'yes',
    );
    const out = await report(run.bucket);
    expect(out.counts['clerk_disagreements_us_house']).toBe(1);
    const checks = await rows(run.bucket, 'clerk_checks', ClerkCheckRowSchema);
    expect(checks.find((row) => row.roll_call_key === 'house:119:2:323')?.disagreements).toBe(1);
  });

  it('Clerk missing member kept from Voteview', async () => {
    const run = await runCongress({
      answers: (answers) => {
        const url = clerkUrl(119, 2, 323);
        const saved = answers.get(url);
        if (saved === undefined || 'kind' in saved) throw new Error('no roll 323');
        // The first recorded vote (A000370, Yea) taken out, with the totals that count it.
        const body = saved.body
          .replace(/<recorded-vote>[\s\S]*?<\/recorded-vote>/, '')
          .replace('<yea-total>392</yea-total>', '<yea-total>391</yea-total>');
        answers.set(url, { body, contentType: 'application/xml' });
      },
    });
    const votes = await rows(run.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(votes.find((row) => row.source_key === 'house:119:2:323|bioguide:A000370')?.option).toBe(
      'yes',
    );
    expect((await report(run.bucket)).counts['clerk_missing_member_us_house']).toBe(1);
    expect((await rollCall(run.bucket, 'house:119:2:323')).cross_check).toBe('clerk');
  });

  it('Senate tallies counted with party codes', async () => {
    const run = await runCongress();
    const roll = await rollCall(run.bucket, 'senate:119:1:372');
    expect(roll.cross_check).toBe('voteview_only');
    expect(roll.party_tallies?.map((tally) => tally.party)).toEqual([
      'democratic',
      'independent',
      'republican',
    ]);
    const total = (roll.party_tallies ?? []).reduce((sum, t) => sum + t.yes, 0);
    expect(total).toBe(roll.yes_count);
    expect(roll.source_url).toBe(
      'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1191/vote_119_1_00372.htm',
    );
  });

  it('unmapped party code gives no tallies', async () => {
    const run = await runCongress({
      voteview: (name, text) =>
        name === 'HS119_members.csv'
          ? text.replace(/^(119,Senate,\d+,\d+,\d+,[A-Z]{2},)200,/m, '$1999,')
          : text,
    });
    const roll = await rollCall(run.bucket, 'senate:119:1:372');
    expect(roll.party_tallies).toBeNull();
    expect((await report(run.bucket)).counts['party_code_unmapped_us_senate']).toBeGreaterThan(0);
  });

  it('BILLSTATUS reassigns the measure', async () => {
    const base = await runCongress({
      fallback: NO_CLERK,
      answers: (a) => {
        a.clear();
      },
    });
    expect((await report(base.bucket)).counts['measure_from_billstatus_us_house']).toBe(0);
    // House roll 286 of 2026 (Voteview rollnumber 646) is on H.R. 6500; Voteview is given H.R. 1834.
    const run = await runCongress({
      fallback: NO_CLERK,
      answers: (a) => {
        a.clear();
      },
      voteview: (name, text) =>
        name === 'HS119_rollcalls.csv'
          ? text.replace(/^(119,House,646,[^\n]*?),HR6500,/m, '$1,HR1834,')
          : text,
    });
    const roll = await rollCall(run.bucket, 'house:119:2:286');
    expect(roll.measure_key).toBe('congress:119:hr:6500');
    expect((await report(run.bucket)).counts['measure_from_billstatus_us_house']).toBe(1);
  });

  it('no-measure roll call kept', async () => {
    const run = await runCongress({
      fallback: NO_CLERK,
      answers: (a) => {
        a.clear();
      },
      voteview: (name, text) =>
        name === 'HS119_rollcalls.csv'
          ? text.replace(/^(119,House,683,[^\n]*?),HR2102,/m, '$1,,')
          : text,
    });
    const roll = await rollCall(run.bucket, 'house:119:2:323');
    expect(roll.measure_key).toBeNull();
    expect(roll.measure_type).toBeNull();
    const out = await report(run.bucket);
    expect(out.counts['roll_calls_no_measure_us_house']).toBe(1);
  });

  it('window', async () => {
    // The fixture set's earliest House roll call is 2023-10-25 (roll 528 of 2023).
    FIXTURE_BODIES = fixtureBodies({ house: '2023-10-26' });
    const run = await runCongress();
    const keys = (await rows(run.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
      (row) => row.source_key,
    );
    expect(keys).not.toContain('house:118:1:528');
    expect(keys).toContain('house:118:1:577');
    const out = await report(run.bucket);
    expect(out.counts['window_from_unknown_us_house']).toBe(0);
    expect(out.counts['window_from_unknown_us_senate']).toBe(1);
  });

  it('Clerk reuse', async () => {
    const first = await runCongress({ now: new Date('2026-11-22T12:00:00.000Z'), runId: 'run-a' });
    expect(first.exitCode).toBe(0);
    const second = await runCongress({
      bucket: first.bucket,
      now: new Date('2026-11-22T13:00:00.000Z'),
      runId: 'run-b',
    });
    const asked = second.fetcher.requests.map((req) => req.url);
    // Roll 323 (2026-11-12) is 10 days old and fetched again; roll 286 (2026-09-01) is reused.
    expect(asked).toContain(clerkUrl(119, 2, 323));
    expect(asked).not.toContain(clerkUrl(119, 2, 286));
    expect((await rollCall(second.bucket, 'house:119:2:286')).cross_check).toBe('clerk');
    const third = await runCongress({
      bucket: first.bucket,
      now: new Date('2026-12-02T12:00:00.000Z'),
      runId: 'run-c',
    });
    // Twenty days on, roll 323 is reused too.
    expect(third.fetcher.requests.map((req) => req.url)).not.toContain(clerkUrl(119, 2, 323));
    const votes = await rows(third.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(votes.filter((row) => row.roll_call_key === 'house:119:2:323')).toHaveLength(433);
  });

  it('a same-day roll call Voteview lacks is kept, then replaced by Voteview', async () => {
    // Roll 323 of 2026 is Voteview's House 683, roll 190 of 2025 its House 189.
    const first = await runCongress({ now: new Date('2026-11-22T12:00:00.000Z'), runId: 'run-a' });
    expect(first.exitCode).toBe(0);
    const shown = await rollCall(first.bucket, 'house:119:2:323');
    expect(shown.cross_check).toBe('clerk');
    expect(shown.checked_at).toBe('2026-11-22T12:00:00.000Z');
    expect((await rollCall(first.bucket, 'house:119:1:190')).cross_check).toBe('clerk');

    const kept = await runCongress({
      bucket: first.bucket,
      now: new Date('2026-11-22T14:00:00.000Z'),
      runId: 'run-b',
      voteview: (name, text) =>
        name.startsWith('HS119_') ? text.replace(/^119,House,(683|189),[^\n]*\n/gm, '') : text,
    });
    expect(kept.exitCode).toBe(0);
    // The previous row stands as it was written, with its member votes.
    const keptRow = await rollCall(kept.bucket, 'house:119:2:323');
    expect(keptRow.cross_check).toBe('clerk');
    expect(keptRow.checked_at).toBe(shown.checked_at);
    expect(keptRow.yes_count).toBe(shown.yes_count);
    const keptVotes = await rows(kept.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(keptVotes.filter((row) => row.roll_call_key === 'house:119:2:323')).toHaveLength(433);
    // An earlier session's roll call below the highest Voteview carries for that session (346)
    // is one Voteview passed over: it goes with Voteview's file.
    const keys = (await rows(kept.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
      (row) => row.source_key,
    );
    expect(keys).not.toContain('house:119:1:190');
    expect(keys).toContain('house:119:1:346');

    const replaced = await runCongress({
      bucket: kept.bucket,
      now: new Date('2026-11-22T16:00:00.000Z'),
      runId: 'run-c',
      voteview: (_name, text) => text,
    });
    expect(replaced.exitCode).toBe(0);
    // Voteview issues the key again: the row is rebuilt from Voteview's file this run.
    const again = await rollCall(replaced.bucket, 'house:119:2:323');
    expect(again.checked_at).toBe('2026-11-22T16:00:00.000Z');
    expect(again.cross_check).toBe('clerk');
    const votes = await rows(replaced.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(votes.filter((row) => row.roll_call_key === 'house:119:2:323')).toHaveLength(433);
  });

  it('the last roll call of a session that Voteview has not issued is kept into the next session', async () => {
    // Roll 346 of 2025 (Voteview's House 345) is the session's last House roll in the saved files.
    const first = await runCongress({
      now: new Date('2026-11-22T12:00:00.000Z'),
      runId: 'run-a',
    });
    expect(first.exitCode).toBe(0);
    const shown = await rollCall(first.bucket, 'house:119:1:346');
    expect(shown.cross_check).toBe('clerk');
    const shownVotes = (
      await rows(first.bucket, 'member_votes', RecordsMemberVoteRowSchema)
    ).filter((row) => row.roll_call_key === 'house:119:1:346').length;
    expect(shownVotes).toBeGreaterThan(400);

    const kept = await runCongress({
      bucket: first.bucket,
      now: new Date('2026-11-22T14:00:00.000Z'),
      runId: 'run-b',
      voteview: (name, text) =>
        name.startsWith('HS119_') ? text.replace(/^119,House,345,[^\n]*\n/gm, '') : text,
    });
    expect(kept.exitCode).toBe(0);
    // Voteview's 2025 file now ends at roll 190: roll 346 is above it, so it is kept as written.
    const keptRow = await rollCall(kept.bucket, 'house:119:1:346');
    expect(keptRow.cross_check).toBe('clerk');
    expect(keptRow.session).toBe('119-1');
    expect(keptRow.vote_date).toBe(shown.vote_date);
    expect(keptRow.yes_count).toBe(shown.yes_count);
    const keptVotes = await rows(kept.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(keptVotes.filter((row) => row.roll_call_key === 'house:119:1:346')).toHaveLength(
      shownVotes,
    );
    expect((await rollCall(kept.bucket, 'house:119:1:190')).cross_check).toBe('clerk');
    // The run says how many it kept, by count only.
    expect(kept.lines.some((line) => line.includes('records.same_day_kept'))).toBe(true);

    const replaced = await runCongress({
      bucket: kept.bucket,
      now: new Date('2026-11-22T16:00:00.000Z'),
      runId: 'run-c',
      voteview: (_name, text) => text,
    });
    expect(replaced.exitCode).toBe(0);
    // Voteview carries it again, so nothing is kept from the previous output by the same-day rule;
    // the Clerk check older than 14 days is reused as for every other roll call.
    expect(replaced.lines.some((line) => line.includes('records.same_day_kept'))).toBe(false);
    expect((await rollCall(replaced.bucket, 'house:119:1:346')).cross_check).toBe('clerk');
  });

  it('daily cap', async () => {
    const run = await runCongress({
      answers: (a) => {
        for (const url of [...a.keys()])
          if (url.startsWith('https://clerk.house.gov/')) a.delete(url);
      },
      fallback: (url) =>
        url.startsWith('https://clerk.house.gov/')
          ? { kind: 'disallowed', reason: 'daily_cap' }
          : undefined,
    });
    expect(run.exitCode).toBe(0);
    const out = await report(run.bucket);
    expect(out.fallbacks).toContain('clerk_deferred');
    expect(out.counts['clerk_deferred_us_house']).toBe(11);
    expect((await rollCall(run.bucket, 'house:119:2:323')).cross_check).toBe('voteview_only');
    // The first cap stops the host for the run: one request, the rest deferred without one.
    expect(
      run.fetcher.requests.filter((req) => req.url.startsWith('https://clerk.house.gov/')),
    ).toHaveLength(1);
  });

  it('Senate refused', async () => {
    const run = await runCongress({
      fallback: (url) =>
        url.startsWith('https://www.senate.gov/')
          ? { kind: 'error', status: 403, reason: 'http_status' }
          : undefined,
    });
    const out = await report(run.bucket);
    expect(out.fallbacks).toContain('senate_voteview_only');
    const senate = (await rows(run.bucket, 'roll_calls', RecordsRollCallRowSchema)).filter(
      (row) => row.body_key === 'us-senate',
    );
    expect(senate.length).toBeGreaterThan(40);
    expect(senate.every((row) => row.cross_check === 'voteview_only')).toBe(true);
    expect(senate.every((row) => new URL(row.source_url).hostname === 'www.senate.gov')).toBe(true);
    // One probe and no more Senate requests.
    expect(
      run.fetcher.requests.filter((req) => req.url.startsWith('https://www.senate.gov/')),
    ).toHaveLength(1);
  });

  it('probe answer in the report', async () => {
    const xml = await savedText('congress', 'senate_119_2_279.xml');
    const newest = senateXmlUrl(119, 2, 228);
    const answered = await runCongress({
      answers: (a) => a.set(newest, { body: xml, contentType: 'text/xml' }),
    });
    expect((await report(answered.bucket)).senate_lis).toEqual({
      status: 'ok',
      http_status: 200,
      roll_call_key: 'senate:119:2:228',
      xml_sha256: createHash('sha256').update(xml).digest('hex'),
    });
    expect((await report(answered.bucket)).fallbacks).not.toContain('senate_voteview_only');
    const refused = await runCongress({
      answers: (a) => a.set(newest, { kind: 'error', status: 403, reason: 'http_status' }),
    });
    expect((await report(refused.bucket)).senate_lis).toEqual({
      status: 'refused',
      http_status: 403,
      roll_call_key: 'senate:119:2:228',
      xml_sha256: null,
    });
  });

  it('the Senate file supplies the question, the result and the member votes', async () => {
    // Roll 279's file given the number of the fixture set's newest Senate roll call.
    const xml = (await savedText('congress', 'senate_119_2_279.xml')).replace(
      '<vote_number>279</vote_number>',
      '<vote_number>228</vote_number>',
    );
    const run = await runCongress({
      answers: (a) => a.set(senateXmlUrl(119, 2, 228), { body: xml, contentType: 'text/xml' }),
    });
    const roll = await rollCall(run.bucket, 'senate:119:2:228');
    expect(roll.cross_check).toBe('senate_lis');
    expect(roll.question).toBe('On the Cloture Motion');
    expect(roll.result).toBe('Cloture Motion Agreed to');
    expect([roll.yes_count, roll.no_count, roll.not_voting_count]).toEqual([45, 33, 22]);
    const out = await report(run.bucket);
    expect(out.counts['senate_lis_ok_us_senate']).toBe(1);
    expect(out.counts['lis_unmapped_us_senate']).toBe(1);
  });

  it('shrink gate', async () => {
    const at = (current: number) => [
      { congress: 118, chamber: 'house' as const, roll_calls: current },
    ];
    const before = [{ congress: 118, chamber: 'house' as const, roll_calls: 1000 }];
    expect(shrinkFailures(at(949), before, 119)).toHaveLength(1);
    expect(shrinkFailures(at(950), before, 119)).toHaveLength(0);
    const now = (current: number) => [
      { congress: 119, chamber: 'senate' as const, roll_calls: current },
    ];
    const was = [{ congress: 119, chamber: 'senate' as const, roll_calls: 1000 }];
    expect(shrinkFailures(now(799), was, 119)).toHaveLength(1);
    expect(shrinkFailures(now(800), was, 119)).toHaveLength(0);
    expect(shrinkFailures(at(1), null, 119)).toEqual([]);

    const first = await runCongress({ runId: 'run-a' });
    const meta = await readStageMeta(first.bucket, STAGE_ID, 'US');
    // The closed 118th's House falls from 2 roll calls to 1: the run fails and keeps its output.
    const second = await runCongress({
      bucket: first.bucket,
      runId: 'run-b',
      voteview: (name, text) =>
        name === 'HS118_rollcalls.csv' ? text.replace(/^118,House,523,[^\n]*\n/m, '') : text,
    });
    expect(second.exitCode).toBe(1);
    expect(await readStageMeta(second.bucket, STAGE_ID, 'US')).toEqual(meta);
    const failed = second.bucket.keys().filter((key) => key.includes('_failed-run-b'));
    expect(failed).toHaveLength(1);
    expect(
      second.fetcher.requests.some((req) => req.url.startsWith('https://clerk.house.gov/')),
    ).toBe(false);
  });

  it('header mismatch keeps the last good output', async () => {
    const first = await runCongress({ runId: 'run-a' });
    const meta = await readStageMeta(first.bucket, STAGE_ID, 'US');
    const second = await runCongress({
      bucket: first.bucket,
      runId: 'run-b',
      voteview: (name, text) =>
        name === 'HS119_rollcalls.csv' ? text.replace('vote_question', 'question_text') : text,
    });
    expect(second.exitCode).toBe(1);
    expect(await readStageMeta(second.bucket, STAGE_ID, 'US')).toEqual(meta);
    expect(second.lines.some((line) => line.includes('records.voteview_header'))).toBe(true);
  });

  it('state files after meta', async () => {
    const bucket = await congressBucket();
    await storeHistoryCongresses(bucket, undefined);
    const metaKey = bucketKeys.stageMeta(STAGE_ID, 'US');
    const putJson = bucket.putJson.bind(bucket);
    bucket.putJson = (key, value, schema) =>
      key === metaKey ? Promise.reject(new Error('store down')) : putJson(key, value, schema);
    await expect(runCongress({ bucket })).rejects.toThrow('store down');
    expect(await bucket.head(versionMapKey('us-house'))).toBeNull();
    expect(await bucket.head(selectionKey('us-senate'))).toBeNull();
  });

  it('texts only for selected measures', async () => {
    const run = await runCongress({
      selected: (key) => key === 'congress:119:hr:1834',
    });
    const bills = run.fetcher.requests.filter((req) => req.url.includes('/bulkdata/BILLS/'));
    expect(bills.map((req) => req.url)).toEqual([billTextUrl(119, 2, 'hr', 1834, 'eh')]);
    const versions = await rows(run.bucket, 'measure_versions', RecordsVersionRowSchema);
    const eh = versions.find((row) => row.source_key === 'congress:119:hr:1834@eh');
    expect(eh?.text_basis).toBe('whole');
    expect(eh?.text_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await run.bucket.head(bucketKeys.textCache(eh?.text_sha256 ?? ''))).not.toBeNull();
    expect(versions.filter((row) => row.text_sha256 !== null)).toHaveLength(1);
    const measures = await rows(run.bucket, 'measures', RecordsMeasureRowSchema);
    expect(measures.find((row) => row.source_key === 'congress:119:hr:1834')).toMatchObject({
      identifier: 'H.R. 1834',
      source_url: 'https://www.congress.gov/bill/119th-congress/house-bill/1834',
      body_key: 'us-house',
      session: '119',
    });
    // A later run finds the text in the last good output and asks for no BILLS file.
    const again = await runCongress({
      bucket: run.bucket,
      runId: 'run-2',
      selected: (key) => key === 'congress:119:hr:1834',
    });
    expect(
      again.fetcher.requests.filter((req) => req.url.includes('/bulkdata/BILLS/')),
    ).toHaveLength(0);
  });

  it('sponsors read for unvoted measures; texts only for selected ones (rules 6 and 7)', async () => {
    const bucket = await congressBucket();
    // The past Congresses the ingest reads from 2017, empty, as runCongress stores them for a
    // bucket of its own.
    await storeHistoryCongresses(bucket, undefined);
    // The 119th House bills' zip with two made-up unvoted measures beside the saved files: H.R.
    // 9001 by a current member (selected), H.R. 9002 by a former one with a current cosponsor.
    const entries = [...(await billStatusTexts())]
      .filter(([key]) => key.startsWith('congress:119:hr:') && key !== 'congress:119:hr:1')
      .map(([key, text]) => ({
        name: `BILLSTATUS-119hr${key.split(':')[3] ?? ''}.xml`,
        data: Buffer.from(text),
      }));
    for (const n of [9001, 9002]) {
      entries.push({
        name: `BILLSTATUS-119hr${String(n)}.xml`,
        data: readFileSync(join(SELECT_FIXTURES, `zz-BILLSTATUS-119hr${String(n)}.xml`)),
      });
    }
    await bucket.putBytes(
      bucketKeys.dataset('govinfo-billstatus', BILLSTATUS_EDITION, 'BILLSTATUS-119-hr.zip'),
      storedZip(entries),
      'application/zip',
    );
    await publishFixtureFullBundle(bucket);
    const run = await runCongress({
      bucket,
      selected: (key) => key === 'congress:119:hr:1834',
      answers: (a) => {
        a.set(billTextUrl(119, 2, 'hr', 9001, 'ih'), {
          body: readFileSync(join(SELECT_FIXTURES, 'zz-BILLS-119hr9001ih.xml'), 'utf8'),
          contentType: 'text/xml',
        });
      },
    });
    expect(run.exitCode).toBe(0);
    const sponsors = await rows(run.bucket, 'measure_sponsors', RecordsSponsorRowSchema);
    expect(
      sponsors
        .filter((row) => row.measure_key === 'congress:119:hr:9001')
        .map((row) => [row.person_key, row.role]),
    ).toEqual([
      ['bioguide:Z900001', 'primary'],
      ['bioguide:Z900002', 'co'],
    ]);
    expect(sponsors.some((row) => row.measure_key === 'congress:119:hr:9002')).toBe(false);
    const measures = await rows(run.bucket, 'measures', RecordsMeasureRowSchema);
    expect(measures.find((row) => row.source_key === 'congress:119:hr:9001')).toMatchObject({
      identifier: 'H.R. 9001',
      body_key: 'us-house',
    });
    expect(measures.some((row) => row.source_key === 'congress:119:hr:9002')).toBe(false);
    // Texts: the voted selected measure's and the sponsored one's newest, never the other's.
    const bills = run.fetcher.requests.filter((req) => req.url.includes('/bulkdata/BILLS/'));
    expect(bills.map((req) => req.url).sort()).toEqual(
      [billTextUrl(119, 2, 'hr', 1834, 'eh'), billTextUrl(119, 2, 'hr', 9001, 'ih')].sort(),
    );
    const versions = await rows(run.bucket, 'measure_versions', RecordsVersionRowSchema);
    expect(
      versions.find((row) => row.source_key === 'congress:119:hr:9001@ih')?.text_sha256,
    ).toMatch(/^[0-9a-f]{64}$/);
    const selection = await rows(run.bucket, 'selection', SelectionRowSchema);
    expect(selection.find((row) => row.measure_key === 'congress:119:hr:9001')).toEqual({
      body_key: 'us-house',
      measure_key: 'congress:119:hr:9001',
      selected: true,
      basis: 'sponsorship',
      reason: 'sponsorship',
      lopsided_only: false,
      screen: null,
    });
    expect(selection.find((row) => row.measure_key === 'congress:119:hr:1834')?.reason).toBe(
      'vote',
    );
    const out = await report(run.bucket);
    expect(out.counts['selected_sponsorship_us_house']).toBe(1);
    expect(out.counts['measures_unvoted_us_house']).toBe(1);
    expect(out.counts['selected_executive_us_house']).toBe(0);
  });

  it('with no published full bundle rule 6 selects nothing, and the run still passes', async () => {
    const run = await runCongress({ selected: () => false });
    expect(run.exitCode).toBe(0);
    expect(run.lines.some((line) => line.includes('records.current_members_unknown'))).toBe(true);
    const selection = await rows(run.bucket, 'selection', SelectionRowSchema);
    expect(selection.every((row) => !row.selected)).toBe(true);
    expect(run.fetcher.requests.some((req) => req.url.includes('/bulkdata/BILLS/'))).toBe(false);
  });

  it('a version with more division texts than its row takes fails alone; one with 42 is kept', async () => {
    const tooMany = 'congress:119:hr:1834@eh';
    const omnibus = 'congress:119:hr:6500@eh';
    const run = await runCongress({
      textUnits: (key) => (key === tooMany ? DIVISION_TEXTS_MAX + 1 : key === omnibus ? 42 : 1),
    });
    // The run, its files and the state are written as on any night.
    expect(run.exitCode).toBe(0);
    expect(await readStageMeta(run.bucket, STAGE_ID, 'US')).not.toBeNull();
    const versions = await rows(run.bucket, 'measure_versions', RecordsVersionRowSchema);
    const kept = versions.find((row) => row.source_key === omnibus);
    expect(kept?.text_basis).toBe('capped');
    expect(kept?.division_text_sha256).toHaveLength(42);
    expect(kept?.text_sha256).toBe(kept?.full_text_sha256);
    for (const sha of kept?.division_text_sha256 ?? []) {
      expect(await run.bucket.head(bucketKeys.textCache(sha))).not.toBeNull();
    }
    // The refused row keeps no text, as one whose text could not be read, and stores none.
    const refused = versions.find((row) => row.source_key === tooMany);
    expect(refused).toMatchObject({
      text_basis: null,
      text_sha256: null,
      full_text_sha256: null,
      division_text_sha256: [],
    });
    const lost = createHash('sha256').update(`DIVISION 1—FIXTURE ${tooMany}`).digest('hex');
    expect(await run.bucket.head(bucketKeys.textCache(lost))).toBeNull();
    // Counted and logged by key, with the field and the code, never the text.
    const out = await report(run.bucket);
    expect(out.counts['version_invalid_us_house']).toBe(1);
    expect(out.counts['version_invalid_us_senate']).toBe(0);
    const line = run.lines.find((l) => l.includes('"records.version_invalid"'));
    expect(line).toBeDefined();
    expect(JSON.parse(line ?? '{}')).toMatchObject({
      versionKey: tooMany,
      units: DIVISION_TEXTS_MAX + 1,
      issues: ['division_text_sha256 too_big'],
    });
    // The version map carries every division hash of the kept version and none of the refused.
    const map = gunzipSync(
      (await run.bucket.getBytes(versionMapKey('us-house'))) ?? new Uint8Array(),
    )
      .toString('utf8')
      .trim()
      .split('\n')
      .map((l) => VersionMapRowSchema.parse(JSON.parse(l)));
    const tied = map.filter((row) => row.version_key === omnibus);
    expect(tied.length).toBeGreaterThan(0);
    for (const row of tied) expect(row.division_text_sha256).toEqual(kept?.division_text_sha256);
    for (const row of map.filter((r) => r.version_key === tooMany)) {
      expect(row.text_sha256).toBeNull();
      expect(row.division_text_sha256).toEqual([]);
    }
  });

  it('logs hold counts only', async () => {
    const run = await runCongress();
    const text = run.lines.join('\n');
    const clerk = await savedText('congress', 'clerk', 'house_119_2_323.xml');
    const names = [...clerk.matchAll(/<legislator[^>]*>([^<]+)<\/legislator>/g)].map(
      (m) => m[1] ?? '',
    );
    expect(names.length).toBeGreaterThan(400);
    for (const name of names.filter((n) => n.length > 5)) {
      expect(text.includes(name)).toBe(false);
    }
    const bill = Buffer.from(
      (await readSavedSample(join(SOURCES, 'govinfo', 'BILLS-119hr1834eh.xml'))).bytes,
    ).toString('utf8');
    expect(bill).toContain('To advance policy priorities');
    expect(text).not.toContain('To advance policy priorities');
    // Keys and counts only: no person key either.
    expect(text).not.toContain('bioguide:');
    expect(run.lines.some((line) => line.includes('"stage.done"'))).toBe(true);
  });

  it('Congress.gov links, ordinals and cleaned text', () => {
    expect(congressGovUrl('congress:119:hjres:35')).toBe(
      'https://www.congress.gov/bill/119th-congress/house-joint-resolution/35',
    );
    expect(congressGovUrl('congress:118:sconres:2')).toBe(
      'https://www.congress.gov/bill/118th-congress/senate-concurrent-resolution/2',
    );
    expect(['120', '121', '122', '123', '111', '112'].map((n) => ordinal(Number(n)))).toEqual([
      '120th',
      '121st',
      '122nd',
      '123rd',
      '111th',
      '112th',
    ]);
    expect(cleanText(' On  Passage\n\tof the Bill ', 300)).toBe('On Passage of the Bill');
    expect(cleanText('\u0007', 10)).toBeNull();
    expect(cleanText('x'.repeat(20), 5)).toBe('xxxxx');
  });

  it('readPassed', () => {
    for (const value of ['Passed', 'Agreed to', 'Bill Passed', 'Veto Overridden']) {
      expect(readPassed(value)).toBe(true);
    }
    for (const value of [
      'Failed',
      'Not Agreed to',
      'Motion Rejected',
      'Joint Resolution Defeated',
      'Veto Sustained',
    ]) {
      expect(readPassed(value)).toBe(false);
    }
    expect(readPassed('Point of Order Well Taken')).toBeNull();
  });
});

describe('the cross-checks of the 2017 window (D-1024)', { timeout: STAGE_CASE_MS }, () => {
  /** House roll calls, two a day, given oldest last so the plan must sort them. */
  function pendingRollCalls(count: number): CheckCandidate[] {
    const first = Date.parse('2017-01-03T00:00:00.000Z');
    return Array.from({ length: count }, (_, i) => ({
      key: `house:115:1:${String(i + 1)}`,
      date: new Date(first + Math.floor(i / 2) * 86_400_000).toISOString().slice(0, 10),
      congress: 115,
      session: 1,
      number: i + 1,
    })).reverse();
  }

  it('with 5,000 checks pending and a cap of 1,000, a run makes 1,000, newest first, and leaves 4,000', () => {
    const items = pendingRollCalls(5000);
    const checked = new Set<string>();
    const first = planCrossChecks(items, (item) => checked.has(item.key), 1000);
    expect(first.reuse).toHaveLength(0);
    expect(first.fetch).toHaveLength(1000);
    expect(first.pending).toHaveLength(4000);
    expect(first.fetch.map((item) => item.number)).toEqual(
      Array.from({ length: 1000 }, (_, i) => 5000 - i),
    );
    expect(first.pending[0]?.number).toBe(4000);
    // The next run reuses the checks just made and continues from there.
    for (const item of first.fetch) checked.add(item.key);
    const second = planCrossChecks(items, (item) => checked.has(item.key), 1000);
    expect(second.reuse).toHaveLength(1000);
    expect(second.fetch.map((item) => item.number)).toEqual(
      Array.from({ length: 1000 }, (_, i) => 4000 - i),
    );
    expect(second.pending).toHaveLength(3000);
    // Five runs check every roll call once.
    let runs = 2;
    let plan = second;
    while (plan.pending.length > 0) {
      for (const item of plan.fetch) checked.add(item.key);
      plan = planCrossChecks(items, (item) => checked.has(item.key), 1000);
      runs += 1;
    }
    expect([runs, plan.fetch.length, plan.reuse.length]).toEqual([5, 1000, 4000]);
  });

  it('the cap keeps a nightly run of both chambers under 90 minutes at the two-second pace', () => {
    expect(2 * CONGRESS_NEW_CHECKS_PER_RUN * 2).toBeLessThanOrEqual(90 * 60);
    expect(SENATE_NEW_CHECKS_PER_RUN).toBe(60);
    expect([...SENATE_RECHECK_DAYS].sort((a, b) => a - b)).toEqual([1, 3, 14]);
    expect(() => planCrossChecks([], () => false, -1)).toThrow(RangeError);
    expect(planCrossChecks(pendingRollCalls(3), () => false, 0).pending).toHaveLength(3);
  });

  it('a run makes at most the cap of Clerk and Senate checks, newest first, and the next goes on', async () => {
    // Roll 279's file given the number of the fixture set's newest Senate roll call (the probe).
    const xml = (await savedText('congress', 'senate_119_2_279.xml')).replace(
      '<vote_number>279</vote_number>',
      '<vote_number>228</vote_number>',
    );
    const answers = (a: Map<string, Answer>) =>
      a.set(senateXmlUrl(119, 2, 228), { body: xml, contentType: 'text/xml' });
    const clerkAsked = (run: Run) =>
      run.fetcher.requests
        .map((req) => req.url)
        .filter((url) => url.startsWith('https://clerk.house.gov/'));

    const first = await runCongress({ checksPerRun: 4, answers });
    expect(first.exitCode).toBe(0);
    expect(clerkAsked(first)).toEqual([
      clerkUrl(119, 2, 323),
      clerkUrl(119, 2, 286),
      clerkUrl(119, 2, 14),
      clerkUrl(119, 2, 11),
    ]);
    const senateAsked = new Set(
      first.fetcher.requests.map((req) => req.url).filter((url) => url.includes('senate.gov')),
    );
    expect([...senateAsked].sort()).toEqual(
      [
        senateXmlUrl(119, 2, 218),
        senateXmlUrl(119, 2, 226),
        senateXmlUrl(119, 2, 227),
        senateXmlUrl(119, 2, 228),
      ].sort(),
    );
    const out = await report(first.bucket);
    expect(out.counts['clerk_ok_us_house']).toBe(4);
    expect(out.counts['clerk_pending_us_house']).toBe(7);
    expect(out.counts['clerk_deferred_us_house']).toBe(0);
    // The fixture set's 53 Senate roll calls, less the four checked.
    expect(out.counts['senate_lis_pending_us_senate']).toBe(49);
    expect(out.fallbacks).not.toContain('clerk_deferred');
    expect(first.lines.some((line) => line.includes('records.cross_checks_pending'))).toBe(true);
    // A roll call whose check has not run is written as an unchecked one is.
    const checks = await rows(first.bucket, 'clerk_checks', ClerkCheckRowSchema);
    expect(checks).toHaveLength(11);
    expect(checks.find((row) => row.roll_call_key === 'house:119:1:346')).toMatchObject({
      status: 'deferred',
      fetched_at: null,
    });
    expect((await rollCall(first.bucket, 'house:119:1:346')).cross_check).toBe('voteview_only');
    expect((await rollCall(first.bucket, 'house:119:2:323')).cross_check).toBe('clerk');

    const second = await runCongress({
      bucket: first.bucket,
      checksPerRun: 4,
      answers,
      runId: 'run-2',
    });
    expect(clerkAsked(second)).toEqual([
      clerkUrl(119, 1, 346),
      clerkUrl(119, 1, 190),
      clerkUrl(119, 1, 145),
      clerkUrl(119, 1, 144),
    ]);
    const again = await report(second.bucket);
    expect(again.counts['clerk_ok_us_house']).toBe(8);
    expect(again.counts['clerk_pending_us_house']).toBe(3);
    // Roll 228's check is reused; the three the Senate did not answer are asked again.
    expect(again.counts['senate_lis_pending_us_senate']).toBe(48);
    expect((await rollCall(second.bucket, 'house:119:2:323')).cross_check).toBe('clerk');
    expect((await rollCall(second.bucket, 'house:119:1:346')).cross_check).toBe('clerk');

    const third = await runCongress({ bucket: first.bucket, checksPerRun: 4, runId: 'run-3' });
    expect(clerkAsked(third)).toEqual([
      clerkUrl(119, 1, 52),
      clerkUrl(118, 1, 577),
      clerkUrl(118, 1, 528),
    ]);
    expect((await report(third.bucket)).counts['clerk_pending_us_house']).toBe(0);
  });

  it("a 2017 roll call of the 115th Congress is read and kept from the body's window", async () => {
    const run = await runCongress({ history: (_name, text) => text });
    expect(run.exitCode).toBe(0);
    const house = await rollCall(run.bucket, 'house:115:1:8');
    expect(house).toMatchObject({
      body_key: 'us-house',
      session: '115-1',
      vote_date: '2017-01-04',
      measure_key: 'congress:115:hr:21',
    });
    expect((await rollCall(run.bucket, 'senate:115:1:179')).vote_date).toBe('2017-07-28');
    const votes = await rows(run.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    const onHouse = votes.filter((row) => row.roll_call_key === 'house:115:1:8');
    expect(onHouse.filter((row) => row.option === 'yes')).toHaveLength(238);
    expect(onHouse.filter((row) => row.option === 'no')).toHaveLength(184);
    // The President's positions are not member votes.
    const onSenate = votes.filter((row) => row.roll_call_key === 'senate:115:1:179');
    expect(onSenate).toHaveLength(100);
    const meta = await readStageMeta(run.bucket, STAGE_ID, 'US');
    expect(Object.keys(meta?.datasets ?? {})).toEqual(
      expect.arrayContaining(['voteview-rollcalls:115', 'voteview-votes:117']),
    );
    // Every member who voted maps to a person, those not voting included.
    expect(onHouse).toHaveLength(433);

    // A House window from 2017-01-05 leaves out roll 8 of 2017-01-04.
    FIXTURE_BODIES = fixtureBodies({ house: '2017-01-05', senate: '2017-01-03' });
    const later = await runCongress({ history: (_name, text) => text, runId: 'run-2' });
    const keys = (await rows(later.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
      (row) => row.source_key,
    );
    expect(keys).not.toContain('house:115:1:8');
    expect(keys).toContain('senate:115:1:179');
  });

  it("a former senator's vote maps through the historical LIS id", async () => {
    const probe = (await savedText('congress', 'senate_119_2_279.xml')).replace(
      '<vote_number>279</vote_number>',
      '<vote_number>228</vote_number>',
    );
    const vote = await historyText('senate_115_1_179.xml');
    const answers = (a: Map<string, Answer>) => {
      a.set(senateXmlUrl(119, 2, 228), { body: probe, contentType: 'text/xml' });
      a.set(senateXmlUrl(115, 1, 179), { body: vote, contentType: 'text/xml' });
    };
    // McCain (S197, bioguide M000303) voted Nay; Voteview's row of his vote is taken out, so his
    // vote can only come from the Senate's file, through an id the current file does not hold.
    const withoutVoteview = (name: string, text: string) =>
      name === 'HS115_votes.csv' ? text.replace(/^115,Senate,179,15039,[^\n]*\n/m, '') : text;
    expect(vote).toContain('<lis_member_id>S197</lis_member_id>');
    expect(await savedText('congress', 'legislators-senate-ids.csv')).not.toContain('S197');

    const mapped = await runCongress({ history: withoutVoteview, pastLegislators: true, answers });
    expect(mapped.exitCode).toBe(0);
    expect((await rollCall(mapped.bucket, 'senate:115:1:179')).cross_check).toBe('senate_lis');
    const votes = await rows(mapped.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    const mccain = (row: { roll_call_key: string; person_key: string }) =>
      row.roll_call_key === 'senate:115:1:179' && row.person_key === 'bioguide:M000303';
    expect(votes.find(mccain)?.option).toBe('no');

    const unmapped = await runCongress({ history: withoutVoteview, answers, runId: 'run-2' });
    const without = await rows(unmapped.bucket, 'member_votes', RecordsMemberVoteRowSchema);
    expect(without.some(mccain)).toBe(false);
    const lisUnmapped = async (run: Run) =>
      (await report(run.bucket)).counts['lis_unmapped_us_senate'] ?? 0;
    expect(await lisUnmapped(unmapped)).toBe((await lisUnmapped(mapped)) + 1);
    expect(unmapped.lines.some((line) => line.includes('records.past_legislators_missing'))).toBe(
      true,
    );
  });
});
