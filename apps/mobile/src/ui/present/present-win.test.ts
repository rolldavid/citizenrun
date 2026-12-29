import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  fixtureWinLineCivic,
  fixtureWinLineMoneyRecord,
  fixtureWinLineNotKnown,
  fixtureWinPathAllKnown,
} from '@/lib/view-models/__fixtures__/civic';
import { winLineOf } from '@/lib/view-models/win';

import { presentWinLine, recordSentences } from './present-win';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

describe('recordSentences', () => {
  it('says the record part’s sentences of one person and topic, and nothing of another part', () => {
    const [topic] = fixtureWinPathAllKnown.record.topics;
    if (topic === undefined) {
      throw new Error('the fixture has a topic');
    }
    expect(recordSentences('Carol Wynn', topic, t, 'en')).toEqual([
      'Carol Wynn has 7 recorded votes on Property taxes.',
      'Voted yes on Res. 2026-31, "A fixture board resolution", on September 15, 2026.',
    ]);
    // With no name to say it of, the count is left out.
    expect(recordSentences(null, topic, t, 'en')).toEqual([
      'Voted yes on Res. 2026-31, "A fixture board resolution", on September 15, 2026.',
    ]);
  });
});

describe('presentWinLine', () => {
  it('the win line joins sentences', () => {
    expect(presentWinLine(winLineOf({ winLine: fixtureWinLineCivic, seats: 1 }), t, 'en')).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by November 27, 2026 · $50 fee · 0 signatures',
    );
  });

  it("says nothing of the holder's money or record", () => {
    expect(
      presentWinLine(winLineOf({ winLine: fixtureWinLineMoneyRecord, seats: 1 }), t, 'en'),
    ).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by November 27, 2026 · $50 fee · 0 signatures',
    );
  });

  it('a line that says nothing is null', () => {
    expect(presentWinLine(winLineOf({ winLine: fixtureWinLineNotKnown, seats: 1 }), t, 'en')).toBe(
      null,
    );
    expect(presentWinLine(null, t, 'en')).toBeNull();
  });
});
