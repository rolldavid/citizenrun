import { createI18n } from '@citizenrun/shared';
import type { CorrectionItem } from '@citizenrun/shared';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import { presentCorrection } from './present-corrections';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every committee and every change here is invented.
const SUBJECT = {
  kind: 'committee',
  key: 'fec:C00000005',
  name: 'Fixture Platform One',
  href: '/committees/C00000005',
} as const;

const LABEL_CHANGE: CorrectionItem = {
  id: '01890000-0000-7000-8000-0000000000d1',
  kind: 'label_change',
  date: '2026-11-18',
  targetType: 'entity_platform',
  subject: SUBJECT,
  line: line('record.label_changed', {
    date: '2026-11-18',
    reason: 'source_correction',
    oldForm: 'platform',
    oldTopic: null,
    oldRubricPhrase: null,
    oldName: null,
    newForm: 'notPlatform',
    newTopic: null,
    newRubricPhrase: null,
    newName: null,
  }),
};

const CORRECTION: CorrectionItem = {
  id: '01890000-0000-7000-8000-0000000000d2',
  kind: 'correction',
  date: '2026-12-01',
  targetType: 'money_row',
  subject: {
    ...SUBJECT,
    key: 'fec:C00000001',
    name: 'Fixture Committee A PAC',
    href: '/committees/C00000001',
  },
  line: line('record.correction_in_force', { date: '2026-12-01' }),
};

/** A line as a newer server may send it: a template this build has no words for. */
function unworded(template: string): RenderedLine {
  return { template, values: {} } as RenderedLine;
}

describe('presentCorrection', () => {
  it('a label change and a correction render their lines', () => {
    const change = presentCorrection(LABEL_CHANGE, t, ctx);
    expect(change).toEqual({
      date: 'Wednesday, November 18, 2026',
      subject: { label: 'Fixture Platform One', href: '/committees/C00000005' },
      line: 'Label changed on Wednesday, November 18, 2026: a payment platform to not a payment platform, reason: a correction in the official source.',
    });

    const correction = presentCorrection(CORRECTION, t, ctx);
    expect(correction?.date).toBe('Tuesday, December 1, 2026');
    expect(correction?.subject).toEqual({
      label: 'Fixture Committee A PAC',
      href: '/committees/C00000001',
    });
    expect(correction?.line).toBe(
      'Corrected on Tuesday, December 1, 2026 after a report. The next data update will carry the correction.',
    );
    // The row holds the day, the subject and the sentence, and nothing else of the item.
    expect(Object.keys(correction ?? {})).toEqual(['date', 'subject', 'line']);
  });

  it('the day is written the same way whichever catalog the translate function starts in', () => {
    // The method screens' translate function starts in their own catalog, not the common one.
    const fromMethod = createI18n().getFixedT('en', 'method') as unknown as TFunction;
    const change = presentCorrection(LABEL_CHANGE, fromMethod, ctx);
    expect(change?.date).toBe('Wednesday, November 18, 2026');
    expect(presentCorrection(CORRECTION, fromMethod, ctx)?.date).toBe('Tuesday, December 1, 2026');
    const fromFunding = createI18n().getFixedT('en', 'funding') as unknown as TFunction;
    expect(presentCorrection(CORRECTION, fromFunding, ctx)?.date).toBe('Tuesday, December 1, 2026');
    // Nothing else of the row changes with it.
    expect(change).toEqual(presentCorrection(LABEL_CHANGE, t, ctx));
  });

  it('an unknown template gives null', () => {
    const newer = unworded('record.from_a_newer_server');
    expect(presentCorrection({ ...CORRECTION, line: newer }, t, ctx)).toBeNull();
    expect(presentCorrection({ ...LABEL_CHANGE, line: newer }, t, ctx)).toBeNull();
  });
});
