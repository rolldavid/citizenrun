import { describe, expect, it } from 'vitest';
import { APP_EVENT_NAMES, APP_EVENT_PROPS, NUDGE_IDS } from './app-events.ts';

describe('app events', () => {
  it('seven event names', () => {
    expect(APP_EVENT_NAMES.options).toEqual([
      'account_created',
      'onboarding_step',
      'onboarding_done',
      'run_tap',
      'nudge_shown',
      'nudge_clicked',
      'nudge_dismissed',
    ]);
    expect(Object.keys(APP_EVENT_PROPS).sort()).toEqual([...APP_EVENT_NAMES.options].sort());
    expect(APP_EVENT_NAMES.safeParse('nudge_seen').success).toBe(false);
  });

  it('nudge events carry a nudge id only, and a logged-out click its target', () => {
    for (const name of ['nudge_shown', 'nudge_dismissed', 'nudge_clicked'] as const) {
      expect(APP_EVENT_PROPS[name].safeParse({ nudge: 'after_run' }).success).toBe(true);
      expect(APP_EVENT_PROPS[name].safeParse({ nudge: 'bar' }).success).toBe(false);
      expect(APP_EVENT_PROPS[name].safeParse({ nudge: 'after_run', extra: 'x' }).success).toBe(
        false,
      );
    }
    const loggedOut = { nudge: 'public_page', target: 'ios', logged_out: true };
    expect(APP_EVENT_PROPS.nudge_clicked.parse(loggedOut)).toEqual(loggedOut);
    expect(APP_EVENT_PROPS.nudge_clicked.safeParse({ ...loggedOut, target: null }).success).toBe(
      true,
    );
    expect(
      APP_EVENT_PROPS.nudge_clicked.safeParse({ ...loggedOut, logged_out: false }).success,
    ).toBe(false);
    expect(APP_EVENT_PROPS.nudge_shown.safeParse(loggedOut).success).toBe(false);
  });

  it('run_tap is an app event', () => {
    expect(APP_EVENT_NAMES.safeParse('run_tap').success).toBe(true);
    expect(APP_EVENT_PROPS.run_tap.parse({ created: true })).toEqual({ created: true });
    expect(APP_EVENT_PROPS.run_tap.safeParse({ created: false }).success).toBe(true);
    expect(APP_EVENT_PROPS.run_tap.safeParse({}).success).toBe(false);
    expect(APP_EVENT_PROPS.run_tap.safeParse({ created: 'yes' }).success).toBe(false);
    expect(
      APP_EVENT_PROPS.run_tap.safeParse({ created: true, ballotLine: 'party:zzmarker' }).success,
    ).toBe(false);
  });

  it('props are strict', () => {
    expect(APP_EVENT_PROPS.account_created.safeParse({ method: 'apple' }).success).toBe(true);
    expect(
      APP_EVENT_PROPS.account_created.safeParse({ method: 'apple', email: 'a@example.test' })
        .success,
    ).toBe(false);
    expect(APP_EVENT_PROPS.account_created.safeParse({ method: 'password' }).success).toBe(false);
    expect(
      APP_EVENT_PROPS.onboarding_step.safeParse({ step: 'done', outcome: 'completed' }).success,
    ).toBe(true);
    expect(
      APP_EVENT_PROPS.onboarding_step.safeParse({ step: 'photo', outcome: 'abandoned' }).success,
    ).toBe(false);
    expect(APP_EVENT_PROPS.onboarding_done.safeParse({}).success).toBe(true);
    expect(APP_EVENT_PROPS.onboarding_done.safeParse({ step: 'done' }).success).toBe(false);
  });

  it('seven nudge ids', () => {
    expect([...NUDGE_IDS]).toEqual([
      'after_run',
      'after_follow_office',
      'messages_inbox',
      'after_post',
      'activity_empty',
      'public_page',
      'right_rail',
    ]);
  });
});
