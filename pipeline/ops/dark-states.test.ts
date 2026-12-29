import { JOB_PAYLOADS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { filingsRunContext } from '../testing/filings.ts';
import {
  DARK_ALERT_STATE_KEY,
  DarkStateAlertStateSchema,
  DarkStateSilenceSchema,
  buildDarkStatesAlert,
  classifyVoteDay,
  dispatchDarkStatesAlert,
  isSilenceActive,
} from './dark-states.ts';
import type { DarkStateAlertPayload, DarkStateSilence, VoteDayStatus } from './dark-states.ts';

function statusOf(over: Partial<VoteDayStatus> = {}): VoteDayStatus {
  const base = {
    state: 'AR',
    election_date: '2026-11-03',
    days_since: 56,
    offices_voted: 2287,
    first_term_start: '2027-01-01',
    certification_date: '2026-12-03',
    sources: ['ar-results'],
    files_stored: 0,
    contests: 0,
    placed: 0,
    last_good_read: '2026-12-29T06:00:00.000Z',
    reason: 'not_posted' as const,
    host: 'results.tally-enr.com',
    ...over,
  };
  return {
    ...base,
    status: over.status ?? classifyVoteDay(base, '2026-12-29'),
  };
}

describe('dark-state classification', () => {
  it('classifies dark when offices voted, zero contests, and >= 14 days elapsed or term starts within 10 days', () => {
    // 14+ days since election with 0 contests -> dark.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 0,
          placed: 0,
          days_since: 14,
          first_term_start: '2027-02-01',
          certification_date: null,
        },
        '2026-11-17',
      ),
    ).toBe('dark');

    // Only 5 days since election, but term starts in 10 days -> dark.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 0,
          placed: 0,
          days_since: 5,
          first_term_start: '2026-11-18',
          certification_date: null,
        },
        '2026-11-08',
      ),
    ).toBe('dark');

    // Only 5 days since election and term starts in 11+ days -> still fine.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 0,
          placed: 0,
          days_since: 5,
          first_term_start: '2026-11-19',
          certification_date: null,
        },
        '2026-11-08',
      ),
    ).toBe('fine');

    // No offices voted -> fine even with 0 contests.
    expect(
      classifyVoteDay(
        {
          offices_voted: 0,
          contests: 0,
          placed: 0,
          days_since: 40,
          first_term_start: null,
          certification_date: null,
        },
        '2026-12-13',
      ),
    ).toBe('fine');
  });

  it('classifies half-dark when < 10% placed at least 14 days after statutory certification', () => {
    // 9 of 100 placed (9%) on day 14 past certification -> half_dark.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 250,
          placed: 9,
          days_since: 45,
          first_term_start: '2027-01-04',
          certification_date: '2026-12-01',
        },
        '2026-12-15',
      ),
    ).toBe('half_dark');

    // 10 of 100 placed (10%) -> fine.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 250,
          placed: 10,
          days_since: 45,
          first_term_start: '2027-01-04',
          certification_date: '2026-12-01',
        },
        '2026-12-15',
      ),
    ).toBe('fine');

    // Only 13 days past certification -> fine.
    expect(
      classifyVoteDay(
        {
          offices_voted: 100,
          contests: 250,
          placed: 1,
          days_since: 44,
          first_term_start: '2027-01-04',
          certification_date: '2026-12-01',
        },
        '2026-12-14',
      ),
    ).toBe('fine');
  });
});

describe('dated silences and daily ops.alert dedup', () => {
  it('requires an explicit until end date on every silence and expires it once today > until', () => {
    expect(
      DarkStateSilenceSchema.safeParse({ state: 'AR', reason: 'missing end date' }).success,
    ).toBe(false);
    const silence: DarkStateSilence = DarkStateSilenceSchema.parse({
      state: 'AR',
      election_date: '2026-11-03',
      until: '2026-12-31',
      reason: 'Awaiting plain JSON rollout',
    });
    expect(isSilenceActive(silence, '2026-12-31')).toBe(true);
    expect(isSilenceActive(silence, '2027-01-01')).toBe(false);
  });

  it('orders new states ahead of ongoing ones, enforces one alert per day, and produces a valid ops.alert payload', () => {
    const ar = statusOf({ state: 'AR', status: 'dark' });
    const wi = statusOf({
      state: 'WI',
      offices_voted: 299,
      contests: 327,
      placed: 1,
      status: 'half_dark',
      reason: 'failed',
    });
    const inv = statusOf({ state: 'IN', status: 'dark', reason: 'failed' });

    const first = buildDarkStatesAlert({
      statuses: [wi, ar, inv],
      today: '2026-12-29',
      previousState: { last_alert_date: '2026-12-28', known_keys: ['AR|2026-11-03'] },
    });
    expect(first.shouldSend).toBe(true);
    expect(first.active.map((s) => s.state)).toEqual(['IN', 'WI', 'AR']);
    expect(first.newKeys).toEqual(['IN|2026-11-03', 'WI|2026-11-03']);
    expect(first.payload).not.toBeNull();
    expect(JOB_PAYLOADS['ops.alert'].safeParse(first.payload).success).toBe(true);
    expect(first.payload?.values['darkCount']).toBe(2);
    expect(first.payload?.values['halfDarkCount']).toBe(1);
    expect(first.payload?.values['newCount']).toBe(2);

    // Second check on the same UTC day does not re-alert.
    const sameDay = buildDarkStatesAlert({
      statuses: [wi, ar, inv],
      today: '2026-12-29',
      previousState: first.nextState,
    });
    expect(sameDay.shouldSend).toBe(false);
    expect(sameDay.reason).toBe('already_alerted_today');
  });

  it('persists daily state in the bucket and stops silencing once a silence end date passes', async () => {
    const bucket = createMemoryBucket();
    const sent: DarkStateAlertPayload[] = [];
    const silences: DarkStateSilence[] = [
      { state: 'AR', until: '2026-12-29', reason: 'Temporary maintenance window' },
    ];
    const ar = statusOf({ state: 'AR', status: 'dark' });

    // On 2026-12-29: silence is active -> no alert sent.
    const ctxDay1 = filingsRunContext({
      bucket,
      now: new Date('2026-12-29T12:00:00.000Z'),
      log: captureLogger().log,
    });
    const res1 = await dispatchDarkStatesAlert(ctxDay1, [ar], {
      silences,
      sendAlert: (payload) => {
        sent.push(payload);
        return Promise.resolve();
      },
    });
    expect(res1.shouldSend).toBe(false);
    expect(res1.silenced).toHaveLength(1);
    expect(sent).toHaveLength(0);

    // On 2026-12-30: silence has expired -> alert fires and records state in bucket.
    const cap2 = captureLogger();
    const ctxDay2 = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: cap2.log,
    });
    const res2 = await dispatchDarkStatesAlert(ctxDay2, [ar], {
      silences,
      sendAlert: (payload) => {
        sent.push(payload);
        return Promise.resolve();
      },
    });
    expect(res2.shouldSend).toBe(true);
    expect(res2.expiredSilences).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(cap2.lines.some((e) => e.parsed['event'] === 'results_state.silence_expired')).toBe(
      true,
    );
    expect(cap2.lines.some((e) => e.parsed['event'] === 'ops.alert')).toBe(true);

    const saved = await bucket.getJson(DARK_ALERT_STATE_KEY, DarkStateAlertStateSchema);
    expect(saved).toEqual({ last_alert_date: '2026-12-30', known_keys: ['AR|2026-11-03'] });

    // Later the same day: deduplicated, no second email.
    const res3 = await dispatchDarkStatesAlert(ctxDay2, [ar], {
      silences,
      sendAlert: (payload) => {
        sent.push(payload);
        return Promise.resolve();
      },
    });
    expect(res3.shouldSend).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
