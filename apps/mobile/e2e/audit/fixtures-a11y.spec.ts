import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

import { SCREENS } from '../screens/routes.ts';
import type { ScreenEntry } from '../screens/routes.ts';
import { expectNoA11yViolations } from '../web/helpers/a11y.ts';
import { walkTabOrder } from './walk.ts';
import type { FocusStop } from './walk.ts';

// The fixture audit (TEST-a11y-auto): axe and a Tab walk over every screen fixture and
// server-written document page of the capture list, except the text-scale entries.

const DEFAULT_MAX_STOPS = 600;
const DOCUMENT_ID = /^(doc|legal)-/;

function requestedIds(): readonly string[] | null {
  const ids = (process.env.AUDIT_ROUTES ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  return ids.length === 0 ? null : ids;
}

function auditedEntries(): ScreenEntry[] {
  const requested = requestedIds();
  return SCREENS.filter(
    (entry) =>
      (entry.path.startsWith('/dev/') || DOCUMENT_ID.test(entry.id)) &&
      !entry.id.endsWith('-x130') &&
      (requested === null || requested.includes(entry.id)),
  );
}

function maxStops(): number {
  const value = process.env.AUDIT_MAX_STOPS;
  if (value === undefined || value === '') {
    return DEFAULT_MAX_STOPS;
  }
  const stops = Number(value);
  if (!Number.isInteger(stops) || stops < 1) {
    throw new Error('AUDIT_MAX_STOPS is not a positive whole number');
  }
  return stops;
}

const limit = maxStops();
const out = process.env.AUDIT_OUT ?? '';

/** The indexes of the stops a rule fails, which the walk file and the page's own marks carry. */
function indexesOf(
  stops: readonly FocusStop[],
  fails: (stop: FocusStop) => boolean,
): readonly number[] {
  return stops.filter(fails).map((stop) => stop.index);
}

for (const entry of auditedEntries()) {
  test(entry.id, async ({ page }, testInfo) => {
    await page.goto(entry.path);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready.then(() => true));
    // An entry that opens a sheet or types into a field is audited in the state it names.
    await entry.prepare?.(page);
    await expectNoA11yViolations(page);
    const stops = await walkTabOrder(page, limit);
    if (out !== '') {
      mkdirSync(out, { recursive: true });
      writeFileSync(
        join(out, `${entry.id}__${testInfo.project.name}.focus.json`),
        `${JSON.stringify(stops, null, 2)}\n`,
      );
    }
    expect
      .soft(
        indexesOf(stops, (stop) => stop.name.trim() === ''),
        'stops with no name',
      )
      .toEqual([]);
    expect
      .soft(
        indexesOf(stops, (stop) => stop.ringVisible === false),
        'stops with no visible focus ring',
      )
      .toEqual([]);
    expect
      .soft(
        indexesOf(stops, (stop) => stop.tabIndex > 0),
        'stops with a positive tabIndex',
      )
      .toEqual([]);
  });
}
