import { createI18n } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  TRACK_KNOWN,
  TRACK_NOT_KNOWN,
  TRACK_STATE,
} from '@/lib/view-models/__fixtures__/track-record';

import { presentTrackRecord } from './present-track-record';
import type { TrackRecordShape } from './present-track-record';

const { t } = createI18n();
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };
const present = (record: TrackRecordShape, form: 'card' | 'row' = 'row') =>
  presentTrackRecord(record, 'Dana Fixture', t, ctx, { form, testID: 'person.track-record' });

describe('a track record', () => {
  it('leads with the first body and never adds the votes of two', () => {
    expect(present(TRACK_KNOWN)?.votes).toEqual({
      label: 'Recorded votes',
      figure: '3,812',
      lines: [
        'U.S. House, 2019 to 2026',
        'Earlier office: Fixture House of Representatives, 2015 to 2018 · 1,204 votes',
      ],
    });
  });

  it('names a period of money by its level, and only the card has the small-donor share', () => {
    expect(present(TRACK_KNOWN)?.money).toEqual({
      label: 'Raised, 2025-26',
      figure: '$4,123,456',
      lines: ['Federal, reports through Sep 30, 2026'],
    });
    expect(present(TRACK_KNOWN, 'card')?.money?.lines[1]).toBe(
      '25.0% of the money from individuals came from donors who gave $200 or less',
    );
    expect(present(TRACK_STATE)?.money?.label).toBe('Contributions, 2025-26');
  });

  it('what is not known keeps its place', () => {
    expect(present(TRACK_NOT_KNOWN)).toMatchObject({
      votes: { figure: null, lines: [] },
      money: { label: 'Campaign money', figure: null, lines: [] },
    });
    // A body whose count is not complete is named without a number.
    expect(present(TRACK_STATE)?.votes).toMatchObject({
      figure: null,
      lines: ['Earlier office: Fixture House of Representatives, 2015 to 2018'],
    });
  });

  it('a half that is switched off for everyone is not drawn, nor a record with neither', () => {
    expect(present({ ...TRACK_KNOWN, funding: null })?.money).toBeNull();
    expect(present({ votes: null, funding: null })).toBeNull();
  });
});
