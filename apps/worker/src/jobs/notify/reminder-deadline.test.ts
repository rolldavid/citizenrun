import { describe, expect, it } from 'vitest';
import { currentDeadline } from './reminder-deadline.ts';
import type { ReminderElection, ReminderTrack } from './reminder-deadline.ts';

const STORED = { closesOn: '2027-03-01', closesTime: '17:00' };
const TODAY = '2027-02-15';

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
    expect(currentDeadline(now, STORED, { ballotLine: 'party:democratic' }, TODAY)).toEqual({
      closesOn: '2027-03-08',
      closesTime: null,
      track: { confidence: 'high', sourceUrl: 'https://elections.example.test/moved' },
    });
  });

  it('keeps the track that still closes on the stored date, the own one before the incumbent', () => {
    const own = track('party_primary', '2027-03-01', 'https://elections.example.test/own');
    const both = election([track('incumbent', '2027-03-01'), own]);
    expect(currentDeadline(both, STORED, { ballotLine: 'party:democratic' }, TODAY)?.track).toEqual(
      {
        confidence: 'high',
        sourceUrl: 'https://elections.example.test/own',
      },
    );
    // A reminder of the incumbent track keeps its own, earlier date.
    const incumbent = election([
      track('incumbent', '2027-03-01'),
      track('party_primary', '2027-03-06'),
    ]);
    expect(
      currentDeadline(incumbent, STORED, { ballotLine: 'party:democratic' }, TODAY)?.closesOn,
    ).toBe('2027-03-01');
  });

  it('takes the track that closes first for a runner who has not chosen a line', () => {
    const now = election([
      track('independent', '2027-05-01'),
      track('party_primary', '2027-03-08'),
    ]);
    expect(currentDeadline(now, STORED, { ballotLine: null }, TODAY)?.closesOn).toBe('2027-03-08');
  });

  it('never takes a closed track for one whose date moved', () => {
    const stored = { closesOn: '2027-09-01', closesTime: null };
    // An undecided runner: the independent track has closed, the write-in track moved a week.
    const undecided = election([
      track('independent', '2027-03-01'),
      track('write_in', '2027-09-08'),
    ]);
    expect(currentDeadline(undecided, stored, { ballotLine: null }, '2027-08-18')?.closesOn).toBe(
      '2027-09-08',
    );
    // A party runner whose own track has closed: the incumbent track moved.
    const party = election([
      track('party_primary', '2027-03-01'),
      track('incumbent', '2027-09-08'),
    ]);
    const line = { ballotLine: 'party:democratic' };
    expect(currentDeadline(party, stored, line, '2027-08-18')?.closesOn).toBe('2027-09-08');
    // A track closing today is still open.
    expect(currentDeadline(party, stored, line, '2027-03-01')?.closesOn).toBe('2027-03-01');
    // With every track closed the date is a passed one, which the caller skips.
    expect(currentDeadline(party, stored, line, '2027-10-01')?.closesOn).toBe('2027-03-01');
  });

  it('keeps a closed track whose own day has passed, whatever else is open', () => {
    const now = election([track('independent', '2027-03-01'), track('write_in', '2027-09-08')]);
    expect(currentDeadline(now, STORED, { ballotLine: null }, '2027-03-02')?.closesOn).toBe(
      '2027-03-01',
    );
  });

  it('takes the open track nearest to the stored day when two could have moved', () => {
    const now = election([track('independent', '2027-04-01'), track('write_in', '2027-09-08')]);
    expect(
      currentDeadline(
        now,
        { closesOn: '2027-09-01', closesTime: null },
        { ballotLine: null },
        '2027-03-10',
      )?.closesOn,
    ).toBe('2027-09-08');
  });

  it("keeps a follower's day while a track still closes on it", () => {
    const now = election([
      track('incumbent', '2027-02-20'),
      track('party_primary', '2027-03-01', 'https://elections.example.test/kept'),
    ]);
    now.filingDeadline = '2027-02-20';
    expect(currentDeadline(now, STORED, null, TODAY)).toEqual({
      closesOn: '2027-03-01',
      closesTime: null,
      track: { confidence: 'high', sourceUrl: 'https://elections.example.test/kept' },
    });
  });

  it('reads the headline deadline for a follower', () => {
    const now = election([track('party_primary', '2027-04-02')], {
      filingDeadline: '2027-03-15',
      filingDeadlineTime: '12:00',
    });
    expect(currentDeadline(now, STORED, null, TODAY)).toEqual({
      closesOn: '2027-03-15',
      closesTime: '12:00',
      track: null,
    });
  });

  it('answers null when the election is retired or states no date any more', () => {
    const line = { ballotLine: 'party:democratic' };
    const dated = [track('party_primary', '2027-03-01')];
    expect(currentDeadline(election(dated, { retired: true }), STORED, line, TODAY)).toBeNull();
    expect(
      currentDeadline(election([track('party_primary', null)]), STORED, line, TODAY),
    ).toBeNull();
    expect(currentDeadline(election([], { filingDeadline: null }), STORED, null, TODAY)).toBeNull();
  });
});
