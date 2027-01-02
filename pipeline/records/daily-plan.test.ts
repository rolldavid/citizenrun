// records-daily-plan (PIPE-wf-records, D-945): which states the daily states job reads; and the two records
// workflows, which share one publisher group.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import {
  OPENSTATES_ACCOUNT_DAILY_LIMIT,
  OPENSTATES_DAILY_BUDGET,
  OPENSTATES_DAILY_STATES_MAX,
  OPENSTATES_RESERVED_REQUESTS,
} from '../sources/openstates-api.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { loadDailyFiles } from './daily-file.ts';
import type { DailyRecordsFile } from './daily-file.ts';
import {
  MissingDailySessionError,
  POST_SESSION_SIGNING_DAYS,
  inPostSessionSigningWindow,
  inSession,
  isListingChange,
  isUnknownSessionOpenSeason,
  planDailyStates,
  postSessionSigningStates,
  runDailyPlan,
} from './daily-plan.ts';
import { SESSION_CALENDAR_2027, calendarSessionsMap } from './session-calendar.ts';
import { writeDailyAdditions } from './openstates.ts';

const bodies = loadRecordsBodies(dataDir()) ?? [];
const files = loadDailyFiles(repoRoot());

function fileOf(state: string): DailyRecordsFile {
  const file = files.get(state);
  if (file === undefined) throw new Error(`no daily file for ${state}`);
  return file;
}

/** North Carolina's file with one session, from `start` to `end`. */
function ncWith(start: string, end: string | null): DailyRecordsFile {
  const nc = fileOf('NC');
  return {
    ...nc,
    openstates: {
      ...nc.openstates,
      sessions: [{ id: '2027', name: 'Fixture session', start, end }],
    },
  };
}

function listingEvent(file: DailyRecordsFile, observedAt: string): ChangeEvent {
  return {
    url: file.own_source.listing_url,
    host: file.own_source.host,
    state: file.state,
    site_key: 'legislature:fixture',
    category: 'legislature',
    page_kind: 'roll_calls',
    kind: 'changed',
    previous_change_sha256: 'a'.repeat(64),
    change_sha256: 'b'.repeat(64),
    previous_text_sha256: null,
    text_sha256: 'c'.repeat(64),
    observed_at: observedAt,
    previous_checked_at: null,
  };
}

describe('records-daily-plan', () => {
  const outOfSession = ncWith('2025-01-11', '2026-07-01');
  const only = (file: DailyRecordsFile) => new Map([[file.state, file]]);

  it('a state out of session with no listing change is not planned', () => {
    expect(inSession(outOfSession, '2026-12-09')).toBe(false);
    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies,
        today: '2026-12-09',
        changed: new Set(),
      }),
    ).toEqual([]);
  });

  it('a listing change plans it', () => {
    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies,
        today: '2026-12-09',
        changed: new Set(['NC']),
      }),
    ).toEqual(['NC']);
  });

  it('a current session plans it, an open-ended one included', () => {
    for (const file of [ncWith('2026-12-01', '2027-07-01'), ncWith('2026-12-01', null)]) {
      expect(
        planDailyStates({ files: only(file), bodies, today: '2026-12-09', changed: new Set() }),
      ).toEqual(['NC']);
    }
    // A session that has not started yet does not.
    expect(inSession(ncWith('2027-01-14', null), '2026-12-09')).toBe(false);
  });

  it('a state with a daily file and no Open States body is never planned', () => {
    const al = fileOf('AL');
    // Every committed daily file now has its bodies, so Alabama's are left out of the list here.
    const withoutAl = bodies.filter((body) => body.state !== 'AL');
    expect(withoutAl.some((body) => body.state === 'AL')).toBe(false);
    expect(
      planDailyStates({
        files: only({ ...al, openstates: ncWith('2026-12-01', null).openstates }),
        bodies: withoutAl,
        today: '2026-12-09',
        changed: new Set(['AL']),
      }),
    ).toEqual([]);
  });

  it("the crawl's change event on the listing after the state's last daily run plans it", async () => {
    const bucket = createMemoryBucket();
    const nc = fileOf('NC');
    const ctx = filingsRunContext({ bucket, now: '2026-12-09T11:41:00.000Z' });
    const map = new Map([['NC', outOfSession]]);
    // No change event: nothing planned, and the line is the empty array.
    expect((await runDailyPlan(ctx, map, bodies)).line).toBe('states=[]');
    // A page gone is not a change; another page of the host is not the listing.
    expect(isListingChange(nc, { ...listingEvent(nc, ctx.now.toISOString()), kind: 'gone' })).toBe(
      false,
    );
    expect(
      isListingChange(nc, {
        ...listingEvent(nc, ctx.now.toISOString()),
        url: 'https://www.ncleg.gov/Members/MemberList/H',
        page_kind: 'roster',
      }),
    ).toBe(false);
    await writeChangeEvents(ctx, 'NC', '2026-12-09', 'NC-0', [
      listingEvent(nc, '2026-12-09T06:00:00.000Z'),
    ]);
    expect((await runDailyPlan(ctx, map, bodies)).line).toBe('states=["NC"]');
    // A daily run after the change: the change is behind it.
    const after = filingsRunContext({ bucket, now: '2026-12-09T07:00:00.000Z' });
    await writeDailyAdditions(
      after,
      'NC',
      { rollCalls: [], memberVotes: [], members: [], measures: [], versions: [], sponsors: [] },
      { source: 'nc-votes', counts: {}, conflicts: [] },
    );
    expect((await runDailyPlan(ctx, map, bodies)).states).toEqual([]);
  });

  it('plans a state when any of the three session signals is open and honors unknown-open Dec 1 to Jun 30', () => {
    const calendarOnly = new Map([['NC', [{ start: '2027-01-13', end: '2027-07-31' }]]]);
    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies: bodies.filter((b) => b.state === 'NC'),
        today: '2027-01-15',
        changed: new Set(),
        calendar: calendarOnly,
      }),
    ).toEqual(['NC']);

    const sourceOnly = new Map([['NC', [{ start: '2026-12-05', end: '2026-12-20' }]]]);
    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies: bodies.filter((b) => b.state === 'NC'),
        today: '2026-12-09',
        changed: new Set(),
        sourceSessions: sourceOnly,
      }),
    ).toEqual(['NC']);

    expect(isUnknownSessionOpenSeason('2026-12-01')).toBe(true);
    expect(isUnknownSessionOpenSeason('2027-06-30')).toBe(true);
    expect(isUnknownSessionOpenSeason('2027-07-01')).toBe(false);
    expect(isUnknownSessionOpenSeason('2026-11-30')).toBe(false);

    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies: bodies.filter((b) => b.state === 'NC'),
        today: '2026-12-09',
        changed: new Set(),
        unknownSessions: new Set(['NC']),
      }),
    ).toEqual(['NC']);
    expect(
      planDailyStates({
        files: only(outOfSession),
        bodies: bodies.filter((b) => b.state === 'NC'),
        today: '2026-09-15',
        changed: new Set(),
        unknownSessions: new Set(['NC']),
      }),
    ).toEqual([]);
  });

  it('fails loudly naming the missing state when a test calendar or daily files map omits an in-session state', () => {
    const fullCalendar = new Map(calendarSessionsMap(SESSION_CALENDAR_2027));
    expect(fullCalendar.size).toBe(51);

    // Calendar lacking TX while TX is in session on 2027-01-15 must fail loudly naming TX.
    const calendarWithoutTx = new Map(fullCalendar);
    calendarWithoutTx.delete('TX');
    expect(() =>
      planDailyStates({
        files,
        bodies,
        today: '2027-01-15',
        changed: new Set(),
        calendar: calendarWithoutTx,
      }),
    ).toThrow(MissingDailySessionError);
    try {
      planDailyStates({
        files,
        bodies,
        today: '2027-01-15',
        changed: new Set(),
        calendar: calendarWithoutTx,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(MissingDailySessionError);
      expect((error as MissingDailySessionError).missingCalendarRows).toEqual(['TX']);
      expect((error as Error).message).toContain('TX');
    }

    // Daily files map lacking ND while calendar says ND opened 2027-01-05 must fail loudly naming ND.
    const filesWithoutNd = new Map(files);
    filesWithoutNd.delete('ND');
    try {
      planDailyStates({
        files: filesWithoutNd,
        bodies,
        today: '2027-01-06',
        changed: new Set(),
        calendar: fullCalendar,
      });
      throw new Error('expected MissingDailySessionError');
    } catch (error) {
      expect(error).toBeInstanceOf(MissingDailySessionError);
      expect((error as MissingDailySessionError).missingDailyFiles).toContain('ND');
      expect((error as Error).message).toContain('ND');
    }
  });

  it('keeps planning a state for 60 days after session adjournment for governor signings and vetoes', () => {
    expect(POST_SESSION_SIGNING_DAYS).toBe(60);
    const adjourned = ncWith('2026-01-10', '2026-04-01');
    // Day 1 and day 60 after adjournment: still planned.
    expect(inSession(adjourned, '2026-04-02')).toBe(false);
    expect(inPostSessionSigningWindow(adjourned, '2026-04-02')).toBe(true);
    expect(inPostSessionSigningWindow(adjourned, '2026-05-31')).toBe(true);
    expect(
      planDailyStates({ files: only(adjourned), bodies, today: '2026-05-31', changed: new Set() }),
    ).toEqual(['NC']);
    expect(postSessionSigningStates(only(adjourned), bodies, '2026-05-31')).toEqual(['NC']);
    // Day 61 after adjournment (2026-06-01): no longer planned.
    expect(inPostSessionSigningWindow(adjourned, '2026-06-01')).toBe(false);
    expect(
      planDailyStates({ files: only(adjourned), bodies, today: '2026-06-01', changed: new Set() }),
    ).toEqual([]);
  });
});

// --- The committed daily files under the API budget (OI-openstates-key) ---

/** Every day from `from` to `to`, both included. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let ms = Date.parse(`${from}T00:00:00Z`); ms <= end; ms += 24 * 60 * 60 * 1000) {
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

describe('the committed daily files', () => {
  it('each is planned on the first and last day of each of its sessions', () => {
    expect(files.size).toBeGreaterThan(0);
    for (const [state, file] of files) {
      for (const session of file.openstates.sessions) {
        for (const today of [session.start, session.end ?? session.start]) {
          const planned = planDailyStates({
            files: new Map([[state, file]]),
            bodies,
            today,
            changed: new Set(),
          });
          expect([state, session.id, today, planned]).toEqual([state, session.id, today, [state]]);
        }
      }
    }
  });

  it('no more states have a daily file than the budget is shared among', () => {
    expect(files.size).toBeLessThanOrEqual(OPENSTATES_DAILY_STATES_MAX);
  });

  it('on every day of 2025 to 2027 the states in session, each at its whole budget, stay under the day', () => {
    let busiest = 0;
    for (const today of days('2025-01-01', '2027-12-31')) {
      const planned = planDailyStates({ files, bodies, today, changed: new Set() });
      busiest = Math.max(busiest, planned.length);
      expect(
        planned.length * OPENSTATES_DAILY_BUDGET + OPENSTATES_RESERVED_REQUESTS,
      ).toBeLessThanOrEqual(OPENSTATES_ACCOUNT_DAILY_LIMIT);
    }
    expect(busiest).toBeGreaterThan(0);
    // Every listing changing at once plans every file; the budget holds then too.
    const all = planDailyStates({
      files,
      bodies,
      today: '2026-12-16',
      changed: new Set(files.keys()),
    });
    expect(all).toHaveLength(files.size);
    expect(all.length * OPENSTATES_DAILY_BUDGET + OPENSTATES_RESERVED_REQUESTS).toBeLessThanOrEqual(
      OPENSTATES_ACCOUNT_DAILY_LIMIT,
    );
  });

  it('plans CA, ME, and MS in late December 2026 and covers all 51 jurisdictions in 2027', () => {
    const lateDec = planDailyStates({ files, bodies, today: '2026-12-28', changed: new Set() });
    for (const state of ['CA', 'ME', 'MS']) {
      expect(lateDec, state).toContain(state);
    }

    const jan20 = planDailyStates({ files, bodies, today: '2027-01-20', changed: new Set() });
    for (const state of [
      'AK',
      'AL',
      'CA',
      'CO',
      'CT',
      'DC',
      'GA',
      'HI',
      'IA',
      'IL',
      'KS',
      'KY',
      'MA',
      'ME',
      'MI',
      'MO',
      'MS',
      'NC',
      'NE',
      'NM',
      'NY',
      'OH',
      'OR',
      'PA',
      'RI',
      'VT',
      'WI',
      'WV',
    ]) {
      expect(jan20, state).toContain(state);
    }

    expect(planDailyStates({ files, bodies, today: '2027-02-02', changed: new Set() })).toContain(
      'AL',
    );
    expect(planDailyStates({ files, bodies, today: '2027-04-12', changed: new Set() })).toContain(
      'LA',
    );

    const plannedAnyDay2027 = new Set<string>();
    for (const today of days('2027-01-01', '2027-12-31')) {
      for (const state of planDailyStates({ files, bodies, today, changed: new Set() })) {
        plannedAnyDay2027.add(state);
      }
    }
    expect(plannedAnyDay2027.size).toBe(51);
  });
});

// --- The records workflows (PIPE-wf-records) ---

type YamlMap = Record<string, unknown>;

function workflow(file: string): YamlMap {
  return parse(readFileSync(join(repoRoot(), '.github', 'workflows', file), 'utf8')) as YamlMap; // a workflow file is a YAML map
}

function jobs(flow: YamlMap): Record<string, YamlMap> {
  return flow['jobs'] as Record<string, YamlMap>; // the workflow file's jobs map
}

describe('the records workflows', () => {
  const daily = workflow('pipeline-records-daily.yml');
  const records = workflow('pipeline-records.yml');

  it('both name the one pipeline-records concurrency group, so two publishers never race', () => {
    for (const flow of [daily, records]) {
      // The group queues its waiting runs, so a newer run never replaces one that waits.
      expect(flow['concurrency']).toEqual({
        group: 'pipeline-records',
        'cancel-in-progress': false,
        queue: 'max',
      });
    }
  });

  it('the daily workflow runs Congress four times a day and the states daily at 11:41', () => {
    const on = daily['on'] as { schedule: { cron: string }[] }; // the workflow's triggers
    expect(on.schedule.map((entry) => entry.cron)).toEqual([
      '23 1 * * *',
      '23 7,13,19 * * *',
      '41 11 * * *',
    ]);
    const ids = Object.keys(jobs(daily));
    expect(ids).toEqual(['congress', 'states-plan', 'states', 'states-build', 'local', 'promote']);
    expect(String(jobs(daily)['congress']?.['if'])).toContain(
      "github.event.schedule == '23 1 * * *'",
    );
    expect(String(jobs(daily)['congress']?.['if'])).toContain(
      "github.event.schedule == '23 7,13,19 * * *'",
    );
    expect(jobs(daily)['congress']?.['timeout-minutes']).toBe(240);
    expect(jobs(daily)['states-build']?.['timeout-minutes']).toBe(300);
    for (const id of ['states-plan', 'local']) {
      expect(String(jobs(daily)[id]?.['if']), id).toContain(
        "github.event.schedule == '41 11 * * *'",
      );
    }
  });

  it('the Open States key reaches the states matrix job only, as an environment value', () => {
    const text = readFileSync(
      join(repoRoot(), '.github', 'workflows', 'pipeline-records-daily.yml'),
      'utf8',
    );
    expect(text.match(/secrets\.OPENSTATES_API_KEY/g)).toHaveLength(1);
    for (const [id, job] of Object.entries(jobs(daily))) {
      const mentions = JSON.stringify(job).includes('OPENSTATES_API_KEY');
      expect(mentions, id).toBe(id === 'states');
    }
    expect(JSON.stringify(jobs(records))).not.toContain('OPENSTATES_API_KEY');
  });

  it('the local job skips Saturday (UTC) and no job runs in a container', () => {
    const local = JSON.stringify(jobs(daily)['local']);
    expect(local).toContain('date -u +%u');
    expect(local).toContain("= '6'");
    for (const [id, job] of Object.entries(jobs(daily))) {
      expect(job['container'], id).toBeUndefined();
    }
  });
});
