import { describe, expect, it } from 'vitest';
import { currentDeadline, reminderRowOf, reminderUnsettled } from './reminder-deadline.ts';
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
    unsettled: null,
  } satisfies ReminderTrack;
}

function election(tracks: ReminderTrack[], over: Partial<ReminderElection> = {}): ReminderElection {
  return {
    id: 'fixture-election',
    electionDate: '2027-04-06',
    retired: false,
    partisan: true,
    filingDeadline: '2027-03-01',
    filingDeadlineTime: null,
    unsettled: null,
    tracks,
    ...over,
  };
}

describe('reminderUnsettled', () => {
  const DAYS = { first: '2027-03-01', last: '2027-03-05' };
  const disputed = (kind: string): ReminderTrack => ({ ...track(kind, null), unsettled: DAYS });
  const own = { ballotLine: 'independent' };

  it('is so while the days sources give for the own track hold the stored one', () => {
    const now = election([disputed('independent'), track('write_in', '2027-04-01')]);
    expect(reminderUnsettled(now, '2027-03-01', own, TODAY)).toBe(true);
    expect(reminderUnsettled(now, '2027-02-20', own, TODAY)).toBe(false);
    // No day is named then, not even that of another track.
    expect(currentDeadline(now, STORED, own, TODAY)).toBeNull();
  });

  it('is not so where another track is disputed, or an own one is sure of the day', () => {
    const now = election([track('independent', '2027-03-01'), disputed('write_in')]);
    expect(reminderUnsettled(now, '2027-03-01', own, TODAY)).toBe(false);
    expect(currentDeadline(now, STORED, own, TODAY)?.closesOn).toBe('2027-03-01');
    expect(reminderUnsettled(now, '2027-03-01', { ballotLine: 'write_in' }, TODAY)).toBe(true);
    // A follower counts to the headline, which another track is sure of.
    expect(reminderUnsettled(now, '2027-03-01', null, TODAY)).toBe(false);
    expect(currentDeadline(now, STORED, null, TODAY)?.closesOn).toBe('2027-03-01');
  });

  it('is so though a track of a few is sure of the day', () => {
    for (const side of ['write_in', 'incumbent']) {
      const now = election([disputed('party_primary'), track(side, '2027-03-01')], {
        filingDeadline: null,
        unsettled: DAYS,
      });
      for (const run of [{ ballotLine: null }, { ballotLine: 'party:democratic' }, null]) {
        expect(reminderUnsettled(now, '2027-03-01', run, TODAY)).toBe(true);
        expect(currentDeadline(now, STORED, run, TODAY)).toBeNull();
        // A day that moved is not made up from another track's either.
        const moved = { closesOn: '2027-02-20', closesTime: null };
        expect(currentDeadline(now, moved, run, TODAY)).toBeNull();
      }
    }
  });

  it('goes by the write-in track where it is the only one', () => {
    const line = { ballotLine: null };
    const sure = election([track('write_in', '2027-03-01'), disputed('incumbent')]);
    for (const run of [line, null]) {
      expect(currentDeadline(sure, STORED, run, TODAY)?.closesOn).toBe('2027-03-01');
    }
    const unsure = election([disputed('write_in'), track('incumbent', '2027-03-01')]);
    expect(reminderUnsettled(unsure, '2027-03-01', line, TODAY)).toBe(true);
  });

  it('ends with the last of the days, and with the election', () => {
    const now = election([disputed('independent')]);
    const at = (today: string, of = now) => reminderUnsettled(of, '2027-03-01', own, today);
    expect(at('2027-03-05')).toBe(true);
    expect(at('2027-03-06')).toBe(false);
    const sooner = { ...now, electionDate: '2027-03-03' };
    expect(at('2027-03-03', sooner)).toBe(true);
    expect(at('2027-03-04', sooner)).toBe(false);
  });

  it('is never so of an election that is gone', () => {
    const now = election([disputed('independent')], { retired: true });
    expect(reminderUnsettled(now, '2027-03-01', own, TODAY)).toBe(false);
    expect(reminderUnsettled(undefined, '2027-03-01', own, TODAY)).toBe(false);
  });
});

describe('reminderRowOf', () => {
  const own = { ballotLine: 'independent' };
  const DAYS = { first: '2027-03-01', last: '2027-03-05' };
  const disputed = election([{ ...track('independent', null), unsettled: DAYS }]);
  const settled = election([track('independent', '2027-03-05')]);
  const at = (
    of: ReminderElection,
    { today = TODAY, unsettled = false }: { today?: string; unsettled?: boolean } = {},
  ) => reminderRowOf(of, { ...STORED, unsettled }, own, today);

  it('says that the day is not settled only until the dispute ends', () => {
    for (const unsettled of [true, false]) {
      expect(at(disputed, { unsettled })).toEqual({ kind: 'unsettled' });
      // No source agreed on the day it was written with either.
      expect(at(disputed, { unsettled, today: '2028-03-01' })).toEqual({ kind: 'gone' });
    }
  });

  it('names the day once it is settled, and nothing where none is left', () => {
    expect(at(settled, { unsettled: true })).toMatchObject({
      kind: 'day',
      deadline: { closesOn: '2027-03-05' },
    });
    const none = election([track('independent', null)], { filingDeadline: null });
    expect(at(none, { unsettled: true })).toEqual({ kind: 'gone' });
    // One that named a day from the start stands as it was written.
    expect(at(none)).toEqual({ kind: 'day', deadline: null });
  });
});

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
