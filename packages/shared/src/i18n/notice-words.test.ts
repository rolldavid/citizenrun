import { describe, expect, it } from 'vitest';
import { activity } from './en/activity.ts';
import { notifications } from './en/notifications.ts';
import { notifications as serverNotifications } from './en/server/notifications.ts';

// A notice, a push and an e-mail say the plain fact: not how sure it is, on which day it was looked up or
// where it was read.

// Not for people who use the app: alerts of the operation, and the notices that legislatures and
// committees get of what is published about them.
const OTHERS: ReadonlySet<string> = new Set([
  'server.opsAlert',
  'server.email.recordGoLive',
  'server.email.committeeListed',
]);

const DOUBT =
  /confiden|\bsources?\b|\bchecked\b|\bverify|estimate|out of date|public (?:records?|filings?)|how sure|confirm with|we found/i;

function words(value: unknown, path: string): [string, string][] {
  if (OTHERS.has(path)) {
    return [];
  }
  return typeof value === 'string'
    ? [[path, value]]
    : Object.entries(value as object).flatMap(([key, child]) => words(child, `${path}.${key}`));
}

describe('the words of notices, pushes and e-mails', () => {
  it.each([
    ...words(activity, 'activity'),
    ...words(notifications, 'notifications'),
    ...words(serverNotifications, 'server'),
  ])('%s says the fact alone', (_path, text) => {
    expect(text).not.toMatch(DOUBT);
  });
});
