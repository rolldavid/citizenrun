import { BRAND, JOB_PAYLOADS, WorkflowJobAlarmsReportSchema, createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderOpsAlert } from '../../lib/email/ops-alert.ts';
import { JOB_ALARM_ALERT_SECONDS, planJobAlarmAlerts } from './job-alarm-alerts.ts';

const NOW = new Date('2026-12-27T11:35:00.000Z');

describe('planJobAlarmAlerts', () => {
  it('plans one daily ops.alert per failing workflow job and renders valid operator emails', () => {
    const report = WorkflowJobAlarmsReportSchema.parse({
      version: 1,
      generated_at: '2026-12-27T10:43:00.000Z',
      status: 'checked',
      not_checked_reason: null,
      alarms: [
        {
          workflow: 'pipeline-results.yml',
          job_name: 'results (TX, weekly)',
          reason: 'failed',
          last_success_at: '2026-12-25T09:37:00.000Z',
          last_attempt_at: '2026-12-27T09:55:00.000Z',
          last_conclusion: 'failure',
          age_hours: 49.1,
          threshold_hours: null,
        },
        {
          workflow: 'pipeline-local.yml',
          job_name: 'local-bodies (TX)',
          reason: 'timed_out',
          last_success_at: null,
          last_attempt_at: '2026-12-27T07:17:00.000Z',
          last_conclusion: 'timed_out',
          age_hours: null,
          threshold_hours: 26,
        },
      ],
      full_edition_alarm: null,
    });

    const planned = planJobAlarmAlerts(report, NOW);
    expect(planned).toEqual([
      {
        payload: {
          kind: 'pipeline_job_alarm',
          values: {
            workflow: 'pipeline-results.yml',
            job: 'results (TX, weekly)',
            reason: 'failed',
            conclusion: 'failure',
            hoursSince: 49,
          },
        },
        throttleKey: 'pipeline_job_alarm:pipeline-results.yml:results (TX, weekly)',
        throttleSeconds: JOB_ALARM_ALERT_SECONDS,
      },
      {
        payload: {
          kind: 'pipeline_job_alarm',
          values: {
            workflow: 'pipeline-local.yml',
            job: 'local-bodies (TX)',
            reason: 'timed_out',
            conclusion: 'timed_out',
            hoursSince: null,
          },
        },
        throttleKey: 'pipeline_job_alarm:pipeline-local.yml:local-bodies (TX)',
        throttleSeconds: JOB_ALARM_ALERT_SECONDS,
      },
    ]);

    const t = createI18n({ lng: 'en' }).t;
    for (const item of planned) {
      expect(JOB_PAYLOADS['ops.alert'].safeParse(item.payload).success).toBe(true);
      const rendered = renderOpsAlert({ ...item.payload, env: 'staging' }, t);
      expect(rendered.subject).toContain(`[${BRAND.displayName} staging] Pipeline job alarm:`);
      expect(rendered.text).not.toContain('{{');
      expect(rendered.html).not.toContain('{{');
    }
  });

  it('plans one not_checked ops.alert when GitHub Actions could not be queried', () => {
    const report = WorkflowJobAlarmsReportSchema.parse({
      version: 1,
      generated_at: '2026-12-27T10:43:00.000Z',
      status: 'not_checked',
      not_checked_reason: 'http_403',
      alarms: [],
      full_edition_alarm: null,
    });

    const planned = planJobAlarmAlerts(report, NOW);
    expect(planned).toEqual([
      {
        payload: {
          kind: 'pipeline_job_alarm',
          values: {
            workflow: 'pipeline-ops.yml',
            job: 'job-alarms',
            reason: 'not_checked',
            conclusion: 'http_403',
            hoursSince: null,
          },
        },
        throttleKey: 'pipeline_job_alarm:not_checked',
        throttleSeconds: JOB_ALARM_ALERT_SECONDS,
      },
    ]);
  });

  it('plans a daily lane_late full no_edition alert when the newest written full edition exceeds 30 hours', () => {
    const report = WorkflowJobAlarmsReportSchema.parse({
      version: 1,
      generated_at: '2026-12-27T10:43:00.000Z',
      status: 'checked',
      not_checked_reason: null,
      alarms: [],
      full_edition_alarm: {
        version: '20261225T200000Z-full',
        published_at: '2026-12-25T20:00:00.000Z',
        age_hours: 38.72,
        threshold_hours: 30,
      },
    });

    const planned = planJobAlarmAlerts(report, NOW);
    expect(planned).toEqual([
      {
        payload: {
          kind: 'lane_late',
          values: {
            lane: 'full',
            hoursSince: 38,
            version: '20261225T200000Z-full',
            reason: 'no_edition',
          },
        },
        throttleKey: 'lane_late:full:no_edition',
        throttleSeconds: JOB_ALARM_ALERT_SECONDS,
      },
    ]);
    expect(JOB_PAYLOADS['ops.alert'].safeParse(planned[0]?.payload).success).toBe(true);
  });

  it('ignores stale job-alarm reports older than 26 hours', () => {
    const report = WorkflowJobAlarmsReportSchema.parse({
      version: 1,
      generated_at: '2026-12-25T10:43:00.000Z',
      status: 'checked',
      not_checked_reason: null,
      alarms: [
        {
          workflow: 'pipeline-results.yml',
          job_name: 'plan',
          reason: 'failed',
          last_success_at: null,
          last_attempt_at: '2026-12-25T10:00:00.000Z',
          last_conclusion: 'failure',
          age_hours: null,
          threshold_hours: 26,
        },
      ],
      full_edition_alarm: null,
    });

    expect(planJobAlarmAlerts(report, NOW)).toEqual([]);
  });

  it('orders root/blocking jobs first, suppresses downstream alarms in the same workflow, and deduplicates repeat entries', () => {
    const report = WorkflowJobAlarmsReportSchema.parse({
      version: 1,
      generated_at: '2026-12-27T11:13:00.000Z',
      status: 'checked',
      not_checked_reason: null,
      alarms: [
        {
          workflow: 'pipeline-bundle.yml',
          job_name: 'promote',
          reason: 'failed',
          last_success_at: null,
          last_attempt_at: '2026-12-27T10:30:00.000Z',
          last_conclusion: 'failure',
          age_hours: null,
          threshold_hours: 26,
        },
        {
          workflow: 'pipeline-results.yml',
          job_name: 'history',
          reason: 'failed',
          last_success_at: null,
          last_attempt_at: '2026-12-27T10:07:00.000Z',
          last_conclusion: 'failure',
          age_hours: null,
          threshold_hours: 26,
        },
        {
          workflow: 'pipeline-bundle.yml',
          job_name: 'plan',
          reason: 'failed',
          last_success_at: null,
          last_attempt_at: '2026-12-27T09:07:00.000Z',
          last_conclusion: 'failure',
          age_hours: null,
          threshold_hours: 26,
        },
        {
          workflow: 'pipeline-bundle.yml',
          job_name: 'plan',
          reason: 'failed',
          last_success_at: null,
          last_attempt_at: '2026-12-27T09:07:00.000Z',
          last_conclusion: 'failure',
          age_hours: null,
          threshold_hours: 26,
        },
      ],
      full_edition_alarm: null,
    });

    const planned = planJobAlarmAlerts(report, NOW);
    expect(
      planned.map(
        (item) =>
          `${String(item.payload.values['workflow'])}:${String(item.payload.values['job'])}`,
      ),
    ).toEqual(['pipeline-bundle.yml:plan', 'pipeline-results.yml:history']);
  });
});
