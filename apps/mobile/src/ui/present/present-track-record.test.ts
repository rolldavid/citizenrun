import { createI18n } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  TRACK_FOUR_YEARS,
  TRACK_KNOWN,
  TRACK_NOT_KNOWN,
  TRACK_ODD_YEAR,
  TRACK_STATE,
  VOTES_NOW,
  federalFunding,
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
      label: 'Raised',
      figure: '$4,123,456',
      lines: [
        'Federal, 2025-26',
        'Reports through Sep 30, 2026',
        '9,480 itemized gifts, $194.32 on average',
      ],
    });
    expect(present(TRACK_KNOWN, 'card')?.money?.lines[3]).toBe(
      'Of the money from individuals, 25% came from donors who gave $200 or less',
    );
    expect(present(TRACK_STATE)?.money?.label).toBe('Contributions');
  });

  it('says the day of the reports of a federal campaign alone', () => {
    const { period } = TRACK_KNOWN.funding;
    if (period === null) throw new Error('the period is known');
    const lines = (level: typeof period.level) =>
      present({ votes: null, funding: { status: 'known', period: { ...period, level } } })?.money
        ?.lines;
    expect(lines('federal')).toContain('Reports through Sep 30, 2026');
    expect(lines('state')?.join(' ')).not.toContain('through');
  });

  it('says of a person with several campaigns that some may not be in the total', () => {
    const some = 'Some of their campaigns in this period may not be in these amounts.';
    const record = { votes: null, funding: federalFunding({ severalCampaigns: true }) };
    for (const form of ['card', 'row'] as const) {
      expect(present(record, form)?.money?.lines[0]).toBe(some);
      expect(present(TRACK_KNOWN, form)?.money?.lines).not.toContain(some);
    }
  });

  it('gifts of too few people leave the total alone, and nothing is called not known', () => {
    const { period } = TRACK_KNOWN.funding;
    if (period === null) throw new Error('the period is known');
    const funding = {
      status: 'known' as const,
      period: { ...period, smallDonorShareBp: null, giftCount: null, averageGiftCents: null },
    };
    expect(present({ votes: null, funding }, 'card')?.money).toEqual({
      label: 'Raised',
      figure: '$4,123,456',
      lines: ['Federal, 2025-26', 'Reports through Sep 30, 2026'],
    });
  });

  it("a state's or a place's period is its own days, or its election year, never two years", () => {
    const place = (record: TrackRecordShape) => present(record)?.money?.lines[0];
    expect(place(TRACK_STATE)).toBe('Washington, Feb 3, 2025 to Sep 28, 2026');
    expect(place(TRACK_FOUR_YEARS)).toBe('Louisiana, Jan 1, 2021 to Dec 31, 2024');
    expect(place(TRACK_ODD_YEAR)).toBe('Virginia, Jan 1, 2022 to Dec 31, 2023');
    const { period } = TRACK_ODD_YEAR.funding;
    if (period === null) throw new Error('the period is known');
    const of = (over: Partial<typeof period>) =>
      place({ votes: null, funding: { status: 'known', period: { ...period, ...over } } });
    expect(of({ from: null, to: null })).toBe('Virginia, 2023 election year');
    const local = { scope: 'ZZ-TOWN', level: 'local', from: null, to: null } as const;
    expect(of({ ...local, scopeName: 'Fixture City' })).toBe('Fixture City, 2023 election year');
    // An older answer sends no name.
    expect(of(local)).toBe('Local, 2023 election year');
  });

  it('what is not known keeps its place', () => {
    expect(present(TRACK_NOT_KNOWN)).toMatchObject({
      votes: { figure: null, lines: [] },
      money: { label: 'Campaign money', figure: null, lines: [] },
    });
    expect(present(TRACK_NOT_KNOWN)?.votes).not.toHaveProperty('missing');
  });

  it('votes on file in part are not complete, on the lead and on another body', () => {
    expect(present(TRACK_STATE)?.votes).toEqual({
      label: 'Recorded votes',
      figure: null,
      missing: 'not complete',
      lines: ['Earlier office: Fixture House of Representatives, 2015 to 2018'],
    });
    const bodies = [...VOTES_NOW.bodies, ...TRACK_STATE.votes.bodies];
    expect(present({ votes: { bodies }, funding: null })?.votes?.lines[1]).toBe(
      'Earlier office: Fixture House of Representatives, 2015 to 2018 · not complete',
    );
  });

  it('a half that is switched off for everyone is not drawn, nor a record with neither', () => {
    expect(present({ ...TRACK_KNOWN, funding: null })?.money).toBeNull();
    expect(present({ votes: null, funding: null })).toBeNull();
  });
});
