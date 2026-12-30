import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { BElectionSchema, BResultSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import type { DarkStateAlertPayload } from '../ops/dark-states.ts';
import { TalliesFileSchema } from '../sources/state-results/store.ts';
import { runStateResults } from '../sources/state-results/index.ts';
import { ResultsFetchError } from '../sources/state-results/types.ts';
import type { StateResultsSource } from '../sources/state-results/types.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { CERTIFICATION_FILE, CertificationRowSchema } from './deadlines/certification.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import { auditVoteDayResults, resultsDue, resultsPlanStates } from './s07-results-plan.ts';
import type { ResultsPlanState } from './s07-results-plan.ts';

async function writeStageRows(
  bucket: DataBucket,
  stage: StageId,
  stateCode: string,
  name: string,
  rows: readonly unknown[],
): Promise<{ readonly name: string; readonly rows: number; readonly sha256: string }> {
  const key = bucketKeys.stageOut(stage, stateCode, `${name}.ndjson.gz`);
  const body = gzipSync(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`));
  const bytes = new Uint8Array(body);
  await bucket.putBytes(key, bytes, 'application/gzip');
  return {
    name,
    rows: rows.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const LOS_ANGELES = 'America/Los_Angeles';
// A Tuesday general election.
const ELECTION = '2027-11-02';

function state(over: Partial<ResultsPlanState> = {}): ResultsPlanState {
  return {
    state: 'WA',
    electionDates: [ELECTION],
    zone: LOS_ANGELES,
    pollsCloseLocal: '20:00',
    electionNightReads: true,
    certifiedSeen: new Map(),
    lastFinishedAt: null,
    ...over,
  };
}

function plan(now: string, states: readonly ResultsPlanState[] = [state()]) {
  return resultsDue({ states, now: new Date(now) });
}

describe('resultsDue', () => {
  it('election night mode inside the window', () => {
    // 00:37, 20:37 and 23:37 on the election date and 05:37 the next day, Los Angeles (UTC-7).
    for (const at of [
      '2027-11-02T07:37:00.000Z',
      '2027-11-03T03:37:00.000Z',
      '2027-11-03T06:37:00.000Z',
      '2027-11-03T12:37:00.000Z',
    ]) {
      expect(plan(at), at).toEqual([{ state: 'WA', mode: 'election_night' }]);
    }
    // 06:37 the next day (still daylight time) is no longer election night: it is the day's canvass run.
    expect(plan('2027-11-03T13:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // A state whose host does not allow election-night reading has no election-night mode.
    expect(plan('2027-11-03T03:37:00.000Z', [state({ electionNightReads: false })])).toEqual([]);
    expect(plan('2027-11-03T03:37:00.000Z', [state({ pollsCloseLocal: null })])).toEqual([]);
  });

  it('canvass mode runs once a day from 06:00 local onward, retries if missed, and continues past 60 days up to 120 days while uncertified', () => {
    // Before 06:00 local (13:37 UTC = 05:37 PST) is too early.
    expect(plan('2027-11-12T13:37:00.000Z')).toEqual([]);
    // 06:37 in Los Angeles is 14:37 UTC in standard time.
    expect(plan('2027-11-12T14:37:00.000Z')).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // If the 06:37 run was missed (lastFinishedAt still yesterday), 07:37 local retries.
    expect(
      plan('2027-11-12T15:37:00.000Z', [state({ lastFinishedAt: '2027-11-11T14:45:00.000Z' })]),
    ).toEqual([{ state: 'WA', mode: 'canvass' }]);
    // Once today's canvass run finishes at 06:42 local (14:42 UTC), later hours skip the state.
    expect(
      plan('2027-11-12T15:37:00.000Z', [state({ lastFinishedAt: '2027-11-12T14:42:00.000Z' })]),
    ).toEqual([]);
    // Once the newest export carries the certified label the daily run stops.
    const certified = state({ certifiedSeen: new Map([[ELECTION, true]]) });
    expect(plan('2027-11-12T14:37:00.000Z', [certified])).toEqual([]);
    // For a 2026-11-03 election without certification, daily canvass does NOT stop on Jan 2 (day 60);
    // it continues on Jan 3 (day 61) through Mar 3 (day 120) and stops on Mar 4 (day 121).
    const nov2026 = state({ electionDates: ['2026-11-03'] });
    expect(plan('2027-01-02T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-01-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-03T14:37:00.000Z', [nov2026])).toEqual([{ state: 'WA', mode: 'canvass' }]);
    expect(plan('2027-03-04T14:37:00.000Z', [nov2026])).toEqual([]);
  });

  it('weekly on Mondays runs even after a late start until a run finishes on or after 11:00 UTC', () => {
    // Monday 2027-11-29 11:37 UTC: every state, whatever its elections.
    const monday = '2027-11-29T11:37:00.000Z';
    expect(
      plan(monday, [state({ electionDates: [] }), state({ state: 'US', electionDates: [] })]),
    ).toEqual([
      { state: 'WA', mode: 'weekly' },
      { state: 'US', mode: 'weekly' },
    ]);
    // A late Monday start (12:03 UTC or 15:37 UTC) still runs weekly when nothing finished yet since 11:00 UTC.
    expect(
      plan('2027-11-29T12:03:00.000Z', [
        state({ electionDates: [], lastFinishedAt: '2027-11-22T11:45:00.000Z' }),
      ]),
    ).toEqual([{ state: 'WA', mode: 'weekly' }]);
    // Once Monday's weekly run finishes at 12:15 UTC, subsequent Monday hours skip the state.
    expect(
      plan('2027-11-29T13:37:00.000Z', [
        state({ electionDates: [], lastFinishedAt: '2027-11-29T12:15:00.000Z' }),
      ]),
    ).toEqual([]);
    // Monday before 11:00 UTC and Tuesday 11:37 UTC select nothing.
    expect(plan('2027-11-29T10:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    expect(plan('2027-11-30T11:37:00.000Z', [state({ electionDates: [] })])).toEqual([]);
    // A state in its canvass at its Monday canvass run is read in canvass mode, ahead of weekly states.
    const eastern = state({ state: 'NC', zone: 'America/New_York', electionDates: ['2027-11-20'] });
    expect(plan(monday, [state({ state: 'US', electionDates: [] }), eastern])).toEqual([
      { state: 'NC', mode: 'canvass' },
      { state: 'US', mode: 'weekly' },
    ]);
  });

  it('no mode, no run', () => {
    // A Wednesday afternoon with no election near: nothing is read.
    expect(
      plan('2027-10-13T20:37:00.000Z', [state(), state({ state: 'MN', electionDates: [] })]),
    ).toEqual([]);
    expect(plan('2027-10-13T20:37:00.000Z', [])).toEqual([]);
  });

  it('resultsPlanStates reads lastFinishedAt from s07-results stage metadata', async () => {
    const bucket = createMemoryBucket();
    // 12:10 UTC on Monday 2027-01-04 is 06:10 CST in MN (after both 11:00 UTC and 06:00 local).
    const runAt = new Date('2027-01-04T12:10:00.000Z');
    const ctx = filingsRunContext({ bucket, now: runAt });
    await bucket.putJson(
      bucketKeys.stageMeta('s07-results', 'MN'),
      {
        stage: 's07-results',
        state: 'MN',
        run_id: 'fixture-run',
        started_at: '2027-01-04T12:05:00.000Z',
        finished_at: runAt.toISOString(),
        git_sha: null,
        files: [],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );
    const [mn] = await resultsPlanStates(ctx, ['MN']);
    expect(mn?.lastFinishedAt).toBe(runAt.toISOString());
    // Because MN finished after both 11:00 UTC and 06:00 CST on Monday 2027-01-04, 12:37 UTC skips it.
    expect(
      resultsDue({
        states: mn === undefined ? [] : [mn],
        now: new Date('2027-01-04T12:37:00.000Z'),
      }),
    ).toEqual([]);
  });

  it('emits results_state.vote_day from the store per vote day so a spring election never hides an empty November', async () => {
    const bucket = createMemoryBucket();
    const now = new Date('2026-12-29T14:00:00.000Z');
    const captured = captureLogger();
    const ctx = filingsRunContext({ bucket, now, log: captured.log });

    const fieldMeta = {
      election_date: {
        source_url: 'https://example.gov/elections',
        checked_at: '2026-10-01T00:00:00.000Z',
        quote: 'Election scheduled.',
        confidence: 'high' as const,
      },
    };
    const electionRows = [
      // Spring election (2026-09-15, within 120 days) with stored contests & placed result.
      BElectionSchema.parse({
        source_key: 'wi-spring-seat|2026-09-15|general|',
        office_key: 'wi-spring-seat',
        election_date: '2026-09-15',
        kind: 'general',
        party: null,
        turnout_class: 'spring_local',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: fieldMeta,
      }),
      // November general (2026-11-03, 56 days ago) with ZERO stored contests!
      BElectionSchema.parse({
        source_key: 'wi-nov-sheriff|2026-11-03|general|',
        office_key: 'wi-nov-sheriff',
        election_date: '2026-11-03',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        deadline_conflict: null,
        elects_outright: true,
        field_meta: fieldMeta,
      }),
    ];
    const electionFile = await writeStageRows(
      bucket,
      's04-expand',
      'WI',
      'elections',
      electionRows,
    );
    const officeRefFile = await writeStageRows(bucket, 's04-expand', 'WI', OFFICE_REFS_FILE, [
      OfficeRefRowSchema.parse({
        slug: 'wi-nov-sheriff',
        identity: 'census:550001|sheriff|tiger:county:55001',
        origin: 's04-expand',
        template_key: 'sheriff',
        office_type_id: 'sheriff',
        jurisdiction_key: 'census:550001',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:55001',
        county_geoid: '55001',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'wi_county_officer_2006',
        track_set: 'wi_county_partisan',
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: 1,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 1,
        population: 20000,
        term_start: {
          month: 1,
          day: null,
          nth_weekday: { n: 1, weekday: 'mon' },
          year_offset: 1,
        },
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s04-expand', 'WI'),
      {
        stage: 's04-expand',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T00:00:00.000Z',
        finished_at: '2026-12-28T00:05:00.000Z',
        git_sha: null,
        files: [electionFile, officeRefFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    const certFile = await writeStageRows(bucket, 's05-deadlines', 'WI', CERTIFICATION_FILE, [
      CertificationRowSchema.parse({
        election_key: 'wi-nov-sheriff|2026-11-03|general|',
        date: '2026-12-01',
        citation: 'Wis. Stat. 7.70',
        source_url: 'https://docs.legis.wisconsin.gov/statutes/statutes/7/70',
        quote: 'Canvass completed by December 1.',
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s05-deadlines', 'WI'),
      {
        stage: 's05-deadlines',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T00:00:00.000Z',
        finished_at: '2026-12-28T00:01:00.000Z',
        git_sha: null,
        files: [certFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    // Store contests ONLY for the 2026-09-15 spring date, NOT for 2026-11-03.
    const springTallies = TalliesFileSchema.parse({
      exports: [
        {
          source_id: 'wi-county-canvass',
          object_key: 'datasets/wi-county-canvass-20260915/2026-09-20/canvass.pdf',
          source_sha256: 'a'.repeat(64),
          parser_version: 1,
          certified_stated: true,
          tallies: [
            {
              contestName: 'Spring Seat',
              jurisdictionText: 'Adams County',
              districtText: null,
              partyText: null,
              electionLabel: 'General',
              magnitude: 1,
              candidates: [{ name: 'Sample Winner', partyText: null, votes: 400, writeIn: false }],
              writeInTotal: 0,
            },
          ],
        },
      ],
    });
    await bucket.putBytes(
      bucketKeys.resultsState('WI', '2026-09-15'),
      new Uint8Array(gzipSync(Buffer.from(JSON.stringify(springTallies), 'utf8'))),
      'application/gzip',
    );
    const springResultFile = await writeStageRows(bucket, 's07-results', 'WI', 'results', [
      BResultSchema.parse({
        source_key: 'wi-spring-seat|2026-09-15|general|',
        office_key: 'wi-spring-seat',
        election_key: 'wi-spring-seat|2026-09-15|general|',
        election_date: '2026-09-15',
        kind: 'general',
        party: null,
        turnout_class: 'spring_local',
        total_votes: 400,
        winner_votes: 400,
        margin_votes: null,
        contested: false,
        candidates: [{ name: 'Sample Winner', party: null, votes: 400, winner: true }],
        certified: true,
        source_url: 'https://www.co.portage.wi.gov/canvass.pdf',
        checked_at: '2026-12-28T12:00:00.000Z',
      }),
    ]);
    await bucket.putJson(
      bucketKeys.stageMeta('s07-results', 'WI'),
      {
        stage: 's07-results',
        state: 'WI',
        run_id: 'fixture',
        started_at: '2026-12-28T12:00:00.000Z',
        finished_at: '2026-12-28T12:05:00.000Z',
        git_sha: null,
        files: [springResultFile],
        checks: [],
        datasets: {},
      },
      StageMetaSchema,
    );

    const planStates = await resultsPlanStates(ctx, ['WI']);
    const alerts: DarkStateAlertPayload[] = [];
    const { statuses, alert } = await auditVoteDayResults(ctx, planStates, {
      sendAlert: (payload) => {
        alerts.push(payload);
        return Promise.resolve();
      },
    });

    const spring = statuses.find((s) => s.election_date === '2026-09-15');
    const nov = statuses.find((s) => s.election_date === '2026-11-03');
    expect(spring).toMatchObject({ contests: 1, placed: 1, status: 'fine' });
    expect(nov).toMatchObject({
      state: 'WI',
      election_date: '2026-11-03',
      offices_voted: 1,
      first_term_start: '2027-01-04',
      contests: 0,
      placed: 0,
      reason: 'not_posted',
      status: 'dark',
    });
    expect(alert.shouldSend).toBe(true);
    expect(alerts).toHaveLength(1);

    const voteDayLogs = captured.lines
      .map((l) => l.parsed)
      .filter((e) => e['event'] === 'results_state.vote_day');
    expect(voteDayLogs).toHaveLength(2);
    expect(voteDayLogs.find((e) => e['election_date'] === '2026-11-03')).toMatchObject({
      state: 'WI',
      offices_voted: 1,
      first_term_start: '2027-01-04',
      contests: 0,
      placed: 0,
      reason: 'not_posted',
    });
  });

  it('logs not_posted, no_browser, and fetch_failed with reason, election_date, and host in runStateResults', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const ctx = filingsRunContext({
      bucket,
      now: new Date('2026-11-15T15:00:00.000Z'),
      log: captured.log,
    });
    const parseContext = {
      state: 'WY',
      today: '2026-11-15',
      checkedAt: '2026-11-15T15:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [
        {
          key: 'wy-gov|2026-11-03|general|',
          officeSlug: 'wy-gov',
          date: '2026-11-03',
          kind: 'general' as const,
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const mkSource = (
      id: StateResultsSource['id'],
      fetchImpl: StateResultsSource['fetchDate'],
    ): StateResultsSource => ({
      id,
      state: 'WY',
      status: 'export',
      parserVersion: 1,
      listDates: () => Promise.resolve(['2026-11-03']),
      fetchDate: fetchImpl,
      parse: () => Promise.resolve([]),
    });

    await runStateResults(ctx, 'WY', {
      parseContext,
      certificationByElectionKey: new Map(),
      sources: [
        mkSource('wy-sos-results', () => Promise.resolve(null)),
        mkSource('nd-enr-results', () =>
          Promise.reject(
            new ResultsFetchError('nd-enr-results', 'needs_browser', 'results.example.gov'),
          ),
        ),
        mkSource('ar-results', () =>
          Promise.reject(new ResultsFetchError('ar-results', 'timeout', 'results.tally-enr.com')),
        ),
      ],
    });

    const events = captured.lines.map((l) => l.parsed);
    expect(events.find((e) => e['event'] === 'results_export.not_posted')).toMatchObject({
      state: 'WY',
      source: 'wy-sos-results',
      election_date: '2026-11-03',
      reason: 'not_posted',
    });
    expect(events.find((e) => e['event'] === 'results_export.no_browser')).toMatchObject({
      state: 'WY',
      source: 'nd-enr-results',
      election_date: '2026-11-03',
      reason: 'no_browser',
      host: 'results.example.gov',
    });
    expect(events.find((e) => e['event'] === 'results_export.fetch_failed')).toMatchObject({
      state: 'WY',
      source: 'ar-results',
      election_date: '2026-11-03',
      reason: 'timeout',
      host: 'results.tally-enr.com',
    });
  });
});
