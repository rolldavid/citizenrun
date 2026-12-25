import { describe, expect, it } from 'vitest';
import { bucketKeys, selectionKey, versionMapKey } from '../lib/bucket.ts';
import { billStatusFileUrl } from '../sources/govinfo-bill.ts';
import { clerkUrl } from '../sources/house-clerk.ts';
import { voteMenuUrl } from '../sources/senate-list.ts';
import { senateXmlUrl } from '../sources/senate-lis.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  clerkAs,
  notVotingIds,
  outputMeta,
  outputRows,
  priorMeasure,
  priorRollCall,
  seedPrior,
  sourceText,
  todayFetcher,
  voteMenuText,
} from './__fixtures__/congress-today/zz-today.ts';
import type { Answer, TodayFetcher } from './__fixtures__/congress-today/zz-today.ts';
import { stubMethod } from './congress.fixtures.ts';
import { HOUSE_CAP, congressToday, highestRollNumber, sessionOfDay } from './congress-today.ts';
import type { CongressTodayOutcome } from './congress-today.ts';
import { INGEST_REPORT_FILE } from './io.ts';
import {
  ClerkCheckRowSchema,
  RecordsIngestReportSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRecordedVoteRowSchema,
  RecordsRollCallRowSchema,
} from './rows.ts';
import type { RecordsIngestReport, RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';

const NOW = new Date('2026-12-08T12:00:00.000Z');
const HR6500 = 'congress:119:hr:6500';
const BILL_URL = billStatusFileUrl(119, 'hr', 6500);
const ERROR_BODY = '<xml>Error sanitizing file "roll287.xml". Please try again.</xml>';
/** A case reads up to 40 saved Clerk files. */
const CASE_MS = 30_000;

/** The output before the run: House rolls 284 and 285, Senate votes 275 to 281 but 279. */
function priorRows(): RecordsRollCallRow[] {
  return [
    priorRollCall('house:119:2:284', HR6500),
    priorRollCall('house:119:2:285'),
    ...[275, 276, 277, 278, 280, 281].map((n) => priorRollCall(`senate:119:2:${String(n)}`)),
  ];
}

type Saved = { clerk286: string; senate279: string; menu: string; bill: string };

async function saved(): Promise<Saved> {
  return {
    clerk286: await sourceText('congress', 'clerk', 'house_119_2_286.xml'),
    senate279: await sourceText('congress', 'senate_119_2_279.xml'),
    menu: await voteMenuText(),
    bill: await sourceText('govinfo', 'BILLSTATUS-119hr6500.xml'),
  };
}

const xml = (body: string): Answer => ({ body, contentType: 'text/xml' });

/**
 * The answers of a session day: roll 286 then the Clerk's error body, the saved list, Senate vote
 * 279 and H.R. 6500's status file; `change` overrides any URL.
 */
function dayAnswers(
  s: Saved,
  change: (url: string) => Answer | undefined = () => undefined,
): (url: string) => Answer | undefined {
  const base = new Map<string, Answer>([
    [clerkUrl(119, 2, 286), xml(s.clerk286)],
    [clerkUrl(119, 2, 287), xml(ERROR_BODY)],
    [voteMenuUrl(119, 2), xml(s.menu)],
    [senateXmlUrl(119, 2, 279), xml(s.senate279)],
    [BILL_URL, xml(s.bill)],
  ]);
  return (url) => change(url) ?? base.get(url);
}

type Run = CongressTodayOutcome & {
  exitCode: 0 | 1;
  bucket: MemoryBucket;
  fetcher: TodayFetcher;
};

async function run(opts: {
  answer: (url: string) => Answer | undefined;
  prior?: RecordsRollCallRow[];
  measures?: RecordsMeasureRow[];
  bucket?: MemoryBucket;
  runId?: string;
  now?: Date;
}): Promise<Run> {
  const now = opts.now ?? NOW;
  const bucket = opts.bucket ?? createMemoryBucket();
  if (opts.bucket === undefined) {
    const seedCtx = fixtureContext({
      bucket,
      fetcher: todayFetcher(bucket, () => undefined),
      now,
      runId: 'seed-run',
    });
    await seedPrior(seedCtx, opts.prior ?? priorRows(), opts.measures ?? []);
  }
  const fetcher = todayFetcher(bucket, opts.answer);
  const ctx = fixtureContext({ bucket, fetcher, now, runId: opts.runId ?? 'today-run' });
  const outcome = await congressToday(ctx, { method: stubMethod(), dryRun: false });
  return { ...outcome, bucket, fetcher };
}

function urls(fetcher: TodayFetcher, prefix: string): string[] {
  return fetcher.requests.map((req) => req.url).filter((url) => url.startsWith(prefix));
}

async function report(bucket: MemoryBucket): Promise<RecordsIngestReport> {
  const bytes = await bucket.getBytes(
    bucketKeys.stageOut('s13-records-congress', 'US', INGEST_REPORT_FILE),
  );
  return RecordsIngestReportSchema.parse(JSON.parse(Buffer.from(bytes ?? []).toString('utf8')));
}

describe('sessionOfDay and highestRollNumber', () => {
  it('gives the Congress and session of a day', () => {
    expect(sessionOfDay('2026-12-08')).toEqual({ congress: 119, session: 2 });
    expect(sessionOfDay('2027-01-02')).toEqual({ congress: 119, session: 2 });
    expect(sessionOfDay('2027-01-03')).toEqual({ congress: 120, session: 1 });
    expect(sessionOfDay('2025-06-30')).toEqual({ congress: 119, session: 1 });
  });

  it('reads the highest roll of one chamber and session only (a roll number restarts each session)', () => {
    const keys = ['house:119:1:600', 'house:119:2:12', 'senate:119:2:300', 'house:118:2:500'];
    expect(highestRollNumber(keys, 'house', 119, 2)).toBe(12);
    expect(highestRollNumber(keys, 'senate', 119, 2)).toBe(300);
    expect(highestRollNumber(keys, 'senate', 119, 1)).toBe(0);
  });
});

describe('congressToday', () => {
  it(
    "stops the House loop at the Clerk's error body",
    async () => {
      const s = await saved();
      const r = await run({ answer: dayAnswers(s) });
      expect(r.exitCode).toBe(0);
      expect(r.house).toBe(1);
      expect(urls(r.fetcher, 'https://clerk.house.gov/')).toEqual([
        clerkUrl(119, 2, 286),
        clerkUrl(119, 2, 287),
      ]);
      const keys = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
        (row) => row.source_key,
      );
      expect(keys).toContain('house:119:2:286');
      expect(keys).not.toContain('house:119:2:287');
      const checks = await outputRows(r.bucket, 'clerk_checks', ClerkCheckRowSchema);
      expect(checks.map((row) => [row.roll_call_key, row.status])).toEqual([
        ['house:119:2:286', 'ok'],
      ]);
    },
    CASE_MS,
  );

  it(
    'reads at most 40 House rolls in a run',
    async () => {
      const s = await saved();
      const r = await run({
        answer: dayAnswers(s, (url) => {
          const match = /\/evs\/2026\/roll(\d+)\.xml$/.exec(url);
          return match === null ? undefined : xml(clerkAs(s.clerk286, Number(match[1])));
        }),
      });
      expect(HOUSE_CAP).toBe(40);
      expect(r.house).toBe(40);
      const clerk = urls(r.fetcher, 'https://clerk.house.gov/');
      expect(clerk).toHaveLength(40);
      expect(clerk.at(-1)).toBe(clerkUrl(119, 2, 325));
      const keys = new Set(
        (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
          (row) => row.source_key,
        ),
      );
      expect(keys.has('house:119:2:325')).toBe(true);
      expect(keys.has('house:119:2:326')).toBe(false);
      expect((await report(r.bucket)).counts['today_house_cap_reached_us_house']).toBe(1);
      // Forty rolls on one measure: its status file is read once.
      expect(urls(r.fetcher, BILL_URL)).toHaveLength(1);
    },
    CASE_MS,
  );

  it(
    'writes a Not Voting member as not_voting and every member vote of the roll',
    async () => {
      const s = await saved();
      const r = await run({ answer: dayAnswers(s) });
      const ids = notVotingIds(s.clerk286);
      expect(ids.length).toBeGreaterThan(0);
      const votes = (await outputRows(r.bucket, 'member_votes', RecordsMemberVoteRowSchema)).filter(
        (row) => row.roll_call_key === 'house:119:2:286',
      );
      const byPerson = new Map(votes.map((row) => [row.person_key, row.option]));
      for (const id of ids) {
        expect(byPerson.get(`bioguide:${id}`)).toBe('not_voting');
      }
      const row = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).find(
        (call) => call.source_key === 'house:119:2:286',
      );
      expect(row).toBeDefined();
      expect(votes).toHaveLength(
        (row?.yes_count ?? 0) +
          (row?.no_count ?? 0) +
          (row?.present_count ?? 0) +
          (row?.not_voting_count ?? 0),
      );
      expect(row?.cross_check).toBe('clerk');
      expect(row?.source_url).toBe(clerkUrl(119, 2, 286));
      expect(row?.vote_date).toBe('2026-09-01');
      expect(row?.measure_key).toBe(HR6500);
    },
    CASE_MS,
  );

  it(
    'reads the Senate votes the list holds and the output does not',
    async () => {
      const s = await saved();
      const r = await run({ answer: dayAnswers(s) });
      expect(r.senate).toBe(1);
      expect(urls(r.fetcher, 'https://www.senate.gov/')).toEqual([
        voteMenuUrl(119, 2),
        senateXmlUrl(119, 2, 279),
      ]);
      const row = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).find(
        (call) => call.source_key === 'senate:119:2:279',
      );
      expect(row?.cross_check).toBe('senate_lis');
      expect(row?.vote_date).toBe('2026-11-20');
      // A nomination: no measure, and no status file asked for.
      expect(row?.measure_key).toBeNull();
      expect(row?.party_tallies).toBeNull();
      const votes = (await outputRows(r.bucket, 'member_votes', RecordsMemberVoteRowSchema)).filter(
        (vote) => vote.roll_call_key === 'senate:119:2:279',
      );
      expect(votes.length).toBeGreaterThan(0);
      expect(votes.every((vote) => vote.person_key.startsWith('bioguide:'))).toBe(true);
    },
    CASE_MS,
  );

  it(
    'gives refused and no Senate row when the Senate answers 403',
    async () => {
      const s = await saved();
      const forbidden: Answer = { kind: 'error', status: 403, reason: 'http_status' };
      const r = await run({
        answer: dayAnswers(s, (url) =>
          url.startsWith('https://www.senate.gov/') ? forbidden : undefined,
        ),
      });
      expect(r.senate).toBe('refused');
      expect(r.house).toBe(1);
      expect(urls(r.fetcher, 'https://www.senate.gov/')).toEqual([voteMenuUrl(119, 2)]);
      const senate = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema))
        .filter((row) => row.body_key === 'us-senate')
        .map((row) => row.source_key);
      expect(senate).toEqual(
        priorRows()
          .filter((row) => row.body_key === 'us-senate')
          .map((row) => row.source_key),
      );
      const written = await report(r.bucket);
      expect(written.senate_lis?.status).toBe('refused');
      expect(written.fallbacks).toContain('senate_voteview_only');
    },
    CASE_MS,
  );

  it(
    'refused on a vote XML stops the Senate and writes no row for it',
    async () => {
      const s = await saved();
      const r = await run({
        answer: dayAnswers(s, (url) =>
          url === senateXmlUrl(119, 2, 279) ? { kind: 'challenge', status: 403 } : undefined,
        ),
      });
      expect(r.senate).toBe('refused');
      const keys = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
        (row) => row.source_key,
      );
      expect(keys).not.toContain('senate:119:2:279');
    },
    CASE_MS,
  );

  it(
    'reads one status file for a measure missing from the output',
    async () => {
      const s = await saved();
      const r = await run({ answer: dayAnswers(s), prior: priorRows().slice(1) });
      expect(urls(r.fetcher, 'https://www.govinfo.gov/')).toEqual([BILL_URL]);
      const measure = (await outputRows(r.bucket, 'measures', RecordsMeasureRowSchema)).find(
        (row) => row.source_key === HR6500,
      );
      expect(measure?.identifier).toBe('H.R. 6500');
      expect(measure?.source_url).toBe(
        'https://www.congress.gov/bill/119th-congress/house-bill/6500',
      );
      const recorded = await outputRows(r.bucket, 'recorded_votes', RecordsRecordedVoteRowSchema);
      expect(recorded.some((row) => row.measure_key === HR6500)).toBe(true);
      const row = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).find(
        (call) => call.source_key === 'house:119:2:286',
      );
      expect(row?.measure_type).toBe('bill');
      expect(row?.measure_title).toBe(measure?.title);
      const meta = await outputMeta(r.bucket);
      expect(meta?.datasets['govinfo-billstatus-bill']?.source_url).toBe(BILL_URL);
    },
    CASE_MS,
  );

  it(
    'reads no status file for a measure the output holds',
    async () => {
      const s = await saved();
      const r = await run({
        answer: dayAnswers(s),
        measures: [priorMeasure(HR6500, 'Fixture title of H.R. 6500')],
      });
      expect(r.house).toBe(1);
      expect(urls(r.fetcher, 'https://www.govinfo.gov/')).toEqual([]);
      const row = (await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema)).find(
        (call) => call.source_key === 'house:119:2:286',
      );
      expect(row?.measure_title).toBe('Fixture title of H.R. 6500');
    },
    CASE_MS,
  );

  it(
    'keeps the last output and reports no change when nothing is new',
    async () => {
      const s = await saved();
      const bucket = createMemoryBucket();
      const seedCtx = fixtureContext({
        bucket,
        fetcher: todayFetcher(bucket, () => undefined),
        now: NOW,
        runId: 'seed-run',
      });
      await seedPrior(seedCtx, [...priorRows(), priorRollCall('senate:119:2:279')]);
      const before = await outputMeta(bucket);
      const r = await run({
        bucket,
        answer: dayAnswers(s, (url) =>
          url === clerkUrl(119, 2, 286) ? xml(ERROR_BODY) : undefined,
        ),
      });
      expect(r).toMatchObject({ house: 0, senate: 0, changed: false, exitCode: 0 });
      expect(await outputMeta(bucket)).toEqual(before);
    },
    CASE_MS,
  );

  it(
    'keeps every roll call of the output, runs the method over all, and writes the state after the output',
    async () => {
      const s = await saved();
      const r = await run({ answer: dayAnswers(s) });
      expect(r.changed).toBe(true);
      const rows = await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema);
      const keys = rows.map((row) => row.source_key);
      for (const prior of priorRows()) expect(keys).toContain(prior.source_key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toHaveLength(priorRows().length + 2);
      const votes = await outputRows(r.bucket, 'member_votes', RecordsMemberVoteRowSchema);
      expect(new Set(votes.map((vote) => vote.source_key)).size).toBe(votes.length);
      // The prior roll calls' member votes are carried over.
      expect(votes.filter((vote) => vote.roll_call_key === 'house:119:2:284')).toHaveLength(3);
      expect(await r.bucket.getBytes(versionMapKey('us-house'))).not.toBeNull();
      expect(await r.bucket.getBytes(selectionKey('us-senate'))).not.toBeNull();
    },
    CASE_MS,
  );

  it(
    'counts a roll whose Clerk file does not parse and reads none after it',
    async () => {
      const s = await saved();
      const r = await run({
        answer: dayAnswers(s, (url) =>
          url === clerkUrl(119, 2, 286)
            ? xml('<rollcall-vote><vote-metadata/></rollcall-vote>')
            : undefined,
        ),
      });
      expect(r.house).toBe(0);
      expect(urls(r.fetcher, 'https://clerk.house.gov/')).toEqual([clerkUrl(119, 2, 286)]);
      expect((await report(r.bucket)).counts['today_clerk_parse_error_us_house']).toBe(1);
    },
    CASE_MS,
  );

  it(
    'skips a Speaker election-by-name roll and continues reading the next House roll call',
    async () => {
      const s = await saved();
      const speakerRoll = `<?xml version="1.0" encoding="UTF-8"?>
<rollcall-vote>
  <vote-metadata>
    <congress>119</congress>
    <session>2nd</session>
    <rollcall-num>286</rollcall-num>
    <vote-question>Election of the Speaker</vote-question>
    <vote-type>YEA-AND-NAY</vote-type>
    <vote-result>Johnson (LA)</vote-result>
    <action-date>08-Dec-2026</action-date>
    <vote-desc>Election of the Speaker</vote-desc>
    <vote-totals>
      <totals-by-candidate>
        <candidate>Johnson (LA)</candidate>
        <candidate-total>1</candidate-total>
      </totals-by-candidate>
    </vote-totals>
  </vote-metadata>
  <vote-data>
    <recorded-vote><legislator name-id="A000001">Member A</legislator><vote>Johnson (LA)</vote></recorded-vote>
  </vote-data>
</rollcall-vote>`;
      const nextRoll = s.clerk286.replace(
        '<rollcall-num>286</rollcall-num>',
        '<rollcall-num>287</rollcall-num>',
      );
      const r = await run({
        answer: dayAnswers(s, (url) => {
          if (url === clerkUrl(119, 2, 286)) return xml(speakerRoll);
          if (url === clerkUrl(119, 2, 287)) return xml(nextRoll);
          if (url === clerkUrl(119, 2, 288)) return xml(ERROR_BODY);
          return undefined;
        }),
      });
      expect(r.house).toBe(1);
      expect(r.changed).toBe(true);
      expect(urls(r.fetcher, 'https://clerk.house.gov/')).toEqual([
        clerkUrl(119, 2, 286),
        clerkUrl(119, 2, 287),
        clerkUrl(119, 2, 288),
      ]);
      const rows = await outputRows(r.bucket, 'roll_calls', RecordsRollCallRowSchema);
      expect(rows.some((row) => row.source_key === 'house:119:2:287')).toBe(true);
      expect((await report(r.bucket)).counts['today_clerk_candidate_election_us_house']).toBe(1);
    },
    CASE_MS,
  );

  it(
    'raises an alarm when the Senate site refuses twice in a row and clears it once readable',
    async () => {
      const s = await saved();
      const bucket = createMemoryBucket();
      const seedCtx = fixtureContext({
        bucket,
        fetcher: todayFetcher(bucket, () => undefined),
        now: NOW,
        runId: 'seed-alarm',
      });
      await seedPrior(seedCtx, [...priorRows(), priorRollCall('senate:119:2:279')]);
      const refuseSenate = dayAnswers(s, (url) => {
        if (url === clerkUrl(119, 2, 286)) return xml(ERROR_BODY);
        if (url === voteMenuUrl(119, 2))
          return { kind: 'error', status: 403, reason: 'http_status' };
        return undefined;
      });
      const first = await run({ bucket, answer: refuseSenate });
      expect(first.senate).toBe('refused');
      expect(first.alarm).toBe(false);

      const second = await run({ bucket, answer: refuseSenate });
      expect(second.senate).toBe('refused');
      expect(second.alarm).toBe(true);
      expect(second.alarmReasons).toContain('senate_refused_twice');

      const recovered = await run({
        bucket,
        answer: dayAnswers(s, (url) =>
          url === clerkUrl(119, 2, 286) ? xml(ERROR_BODY) : undefined,
        ),
      });
      expect(recovered.senate).toBe(0);
      expect(recovered.alarm).toBe(false);
    },
    CASE_MS,
  );

  it(
    'raises senate_votes_missing only for unfetched votes from the day before yesterday or older',
    async () => {
      const s = await saved();
      const afterMidnightUtc = new Date('2026-12-08T00:30:00.000Z');
      const menuWithDate = (voteDate: string) =>
        `<?xml version="1.0" encoding="UTF-8"?>
<vote_summary>
  <congress>119</congress>
  <session>2</session>
  <congress_year>2026</congress_year>
  <votes>
    <vote><vote_number>282</vote_number><vote_date>${voteDate}</vote_date></vote>
  </votes>
</vote_summary>`;

      // An evening vote dated yesterday (07-Dec) that is temporarily unavailable on the first run
      // after midnight UTC (08-Dec) must not raise the alarm.
      const yesterdayMissing = await run({
        now: afterMidnightUtc,
        prior: [...priorRows(), priorRollCall('senate:119:2:279')],
        answer: dayAnswers(s, (url) => {
          if (url === clerkUrl(119, 2, 286)) return xml(ERROR_BODY);
          if (url === voteMenuUrl(119, 2)) return xml(menuWithDate('07-Dec'));
          if (url === senateXmlUrl(119, 2, 282))
            return { kind: 'error', status: 503, reason: 'http_status' };
          return undefined;
        }),
      });
      expect(yesterdayMissing.alarm).toBe(false);
      expect(yesterdayMissing.alarmReasons).not.toContain('senate_votes_missing');

      // An unfetched vote dated day-before-yesterday (06-Dec) does raise senate_votes_missing.
      const twoDaysOldMissing = await run({
        now: afterMidnightUtc,
        prior: [...priorRows(), priorRollCall('senate:119:2:279')],
        answer: dayAnswers(s, (url) => {
          if (url === clerkUrl(119, 2, 286)) return xml(ERROR_BODY);
          if (url === voteMenuUrl(119, 2)) return xml(menuWithDate('06-Dec'));
          if (url === senateXmlUrl(119, 2, 282))
            return { kind: 'error', status: 503, reason: 'http_status' };
          return undefined;
        }),
      });
      expect(twoDaysOldMissing.alarm).toBe(true);
      expect(twoDaysOldMissing.alarmReasons).toContain('senate_votes_missing');
    },
    CASE_MS,
  );
});
