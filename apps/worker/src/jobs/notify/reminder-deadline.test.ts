import { describe, expect, it } from 'vitest';
import { currentDeadline } from './reminder-deadline.ts';
import type { ReminderElection, ReminderTrack } from './reminder-deadline.ts';

const STORED = { closesOn: '2027-03-01', closesTime: '17:00' };

function track(kind: string, closesOn: string | null, sourceUrl: string | null = null) {
  return {
    track: kind,
    closesOn,
    closesTime: null,
    confidence: 'high',
    sourceUrl,
  } satisfies ReminderTrack;
}

function election(tracks: ReminderTrack[], over: Partial<ReminderElection> = {}): ReminderElection {
  return {
    id: 'fixture-election',
    retired: false,
    partisan: true,
    filingDeadline: '2027-03-01',
    filingDeadlineTime: null,
    tracks,
    ...over,
  };
}

describe('currentDeadline', () => {
  it("follows the declarer's own track when its date moved", () => {
    const now = election([
      track('incumbent', '2027-02-20'),
      track('independent', '2027-05-01'),
      track('party_primary', '2027-03-08', 'https://elections.example.test/moved'),
    ]);
    expect(currentDeadline(now, STORED, { ballotLine: 'party:democratic' })).toEqual({
      closesOn: '2027-03-08',
      closesTime: null,
      track: { confidence: 'high', sourceUrl: 'https://elections.example.test/moved' },
    });
  });

  it('keeps the track that still closes on the stored date, the own one before the incumbent', () => {
    const own = track('party_primary', '2027-03-01', 'https://elections.example.test/own');
    const both = election([track('incumbent', '2027-03-01'), own]);
    expect(currentDeadline(both, STORED, { ballotLine: 'party:democratic' })?.track).toEqual({
      confidence: 'high',
      sourceUrl: 'https://elections.example.test/own',
    });
    // A reminder of the incumbent track keeps its own, earlier date.
    const incumbent = election([
      track('incumbent', '2027-03-01'),
      track('party_primary', '2027-03-06'),
    ]);
    expect(currentDeadline(incumbent, STORED, { ballotLine: 'party:democratic' })?.closesOn).toBe(
      '2027-03-01',
    );
  });

  it('takes the track that closes first for a runner who has not chosen a line', () => {
    const now = election([
      track('independent', '2027-05-01'),
      track('party_primary', '2027-03-08'),
    ]);
    expect(currentDeadline(now, STORED, { ballotLine: null })?.closesOn).toBe('2027-03-08');
  });

  it('reads the headline deadline for a follower', () => {
    const now = election([track('party_primary', '2027-04-02')], {
      filingDeadline: '2027-03-15',
      filingDeadlineTime: '12:00',
    });
    expect(currentDeadline(now, STORED, null)).toEqual({
      closesOn: '2027-03-15',
      closesTime: '12:00',
      track: null,
    });
  });

  it('answers null when the election is retired or states no date any more', () => {
    const line = { ballotLine: 'party:democratic' };
    const dated = [track('party_primary', '2027-03-01')];
    expect(currentDeadline(election(dated, { retired: true }), STORED, line)).toBeNull();
    expect(currentDeadline(election([track('party_primary', null)]), STORED, line)).toBeNull();
    expect(currentDeadline(election([], { filingDeadline: null }), STORED, null)).toBeNull();
  });
});
