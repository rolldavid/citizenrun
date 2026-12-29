import { describe, expect, it } from 'vitest';
import {
  dayDispute,
  electionWindow,
  headlineDispute,
  speakingTracks,
  standingWindow,
  sureWindow,
  trackDispute,
} from './disputed-window.ts';

const claim = (value: string | null) => ({ value });
const conflict = (
  track: string,
  field: string,
  computed: string | null,
  scraped: string | null,
) => ({
  track,
  field,
  computed: claim(computed),
  scraped: claim(scraped),
});
const CALM = { opens: false, hour: false, petition: false, closes: null, lastHour: null };
const WINDOW = {
  opensOn: '2027-01-04',
  closesOn: '2027-03-03',
  closesTime: '17:00',
};
const track = (kind: string, dates: Partial<typeof WINDOW> & { petitionDue?: string } = {}) => ({
  ...WINDOW,
  track: kind,
  ...dates,
});
const DAYS = { first: '2027-03-01', last: '2027-03-05' };

describe('trackDispute', () => {
  const own = track('nonpartisan');

  it('names the parts of a window that two sources give differently', () => {
    const of = (field: string, a: string, b: string) =>
      trackDispute(own, [conflict('nonpartisan', field, a, b)]);
    expect(of('opens_on', '2027-01-04', '2027-01-05')).toEqual({ ...CALM, opens: true });
    expect(of('petition_due', '2027-02-01', '2027-02-03')).toEqual({ ...CALM, petition: true });
    expect(of('closes_time', '12:00', '17:00')).toEqual({ ...CALM, hour: true, lastHour: '17:00' });
    // The first and the last of every day a source gives, the stored one among them.
    expect(of('closes_on', '2027-03-05', '2027-03-01')).toEqual({ ...CALM, closes: DAYS });
    expect(of('closes_on', '2027-03-04', '2027-03-05').closes).toEqual({
      first: '2027-03-03',
      last: '2027-03-05',
    });
    // A field this build does not know is taken as the closing day.
    expect(of('something_new', '2027-03-01', '2027-03-05').closes).toEqual(DAYS);
  });

  it('knows nothing of a dispute about another track', () => {
    const writeIn = [conflict('write_in', 'closes_on', '2027-03-01', '2027-03-05')];
    expect(trackDispute(own, writeIn)).toEqual(CALM);
    expect(trackDispute(track('write_in'), writeIn).closes).toEqual(DAYS);
    // An entry that names no track counts for every one.
    const [{ field, computed, scraped }] = writeIn as [(typeof writeIn)[number]];
    expect(trackDispute(own, [{ field, computed, scraped }]).closes).toEqual(DAYS);
  });

  it('finds none where the values agree, one of them is missing or there is no entry', () => {
    const about = (a: string | null, b: string | null) =>
      trackDispute(own, [conflict('nonpartisan', 'closes_on', a, b)]);
    expect(trackDispute(own, null)).toEqual(CALM);
    expect(about('2027-03-03', '2027-03-03')).toEqual(CALM);
    expect(about(null, '2027-03-05')).toEqual(CALM);
    expect(trackDispute(own, [{ field: 'closes_on', computed: null }])).toEqual(CALM);
  });
});

describe('dayDispute', () => {
  const sure = (kind: string, closesOn: string) => ({ track: kind, closesOn, unsettled: null });
  const unsure = (kind: string, unsettled = DAYS) => ({ track: kind, closesOn: null, unsettled });

  it('hears a track of a few only where none stands before it', () => {
    const kinds = (...tracks: string[]) =>
      speakingTracks(tracks.map((each) => ({ track: each }))).map((each) => each.track);
    expect(kinds('incumbent', 'party_primary', 'write_in', 'independent')).toEqual([
      'party_primary',
      'independent',
    ]);
    expect(kinds('incumbent', 'write_in')).toEqual(['write_in']);
    expect(kinds('incumbent')).toEqual(['incumbent']);
    expect(kinds()).toEqual([]);
  });

  it('is not settled by a track of a few that is sure of the day', () => {
    for (const side of ['write_in', 'incumbent']) {
      const tracks = [unsure('party_primary'), sure(side, '2027-03-01')];
      expect(dayDispute('2027-03-01', tracks), side).toEqual(DAYS);
      expect(dayDispute('2027-03-03', [...tracks, sure(side, '2027-03-03')]), side).toEqual(DAYS);
      expect(dayDispute('2027-04-01', tracks), side).toBeNull();
      expect(dayDispute('2027-03-01', [sure('party_primary', '2027-03-01'), unsure(side)])).toBe(
        null,
      );
      expect(dayDispute('2027-03-01', [unsure(side)]), side).toEqual(DAYS);
    }
  });

  it('is in dispute on a day one speaking track gives and another is sure of', () => {
    const tracks = (day: string) => [unsure('party_primary'), sure('independent', day)];
    expect(dayDispute('2027-03-05', tracks('2027-03-05'))).toEqual(DAYS);
    // No source of the disputed track gives a day between its two.
    expect(dayDispute('2027-03-03', tracks('2027-03-03'))).toBeNull();
    expect(
      dayDispute('2027-03-05', [
        unsure('party_primary'),
        unsure('independent', { first: '2027-03-04', last: '2027-03-09' }),
      ]),
    ).toEqual({ first: '2027-03-01', last: '2027-03-09' });
  });
});

describe('headlineDispute', () => {
  const closing = (kind: string) => conflict(kind, 'closes_on', '2027-03-01', '2027-03-05');

  it('goes by the ordinary tracks that close on the main day, whatever the side tracks say', () => {
    for (const side of ['write_in', 'incumbent']) {
      const tracks = [track('nonpartisan'), track(side)];
      expect(headlineDispute(WINDOW, tracks, [closing(side)]), side).toEqual(CALM);
      // The side track is sure of the day: that makes nobody else's day sure.
      expect(headlineDispute(WINDOW, tracks, [closing('nonpartisan')]).closes, side).toEqual(DAYS);
    }
  });

  it('is in dispute where one of several ordinary tracks is', () => {
    const tracks = [track('party_primary'), track('independent')];
    expect(headlineDispute(WINDOW, tracks, [closing('independent')]).closes).toEqual(DAYS);
  });

  it('goes by a side track where no other closes on that day', () => {
    const tracks = [track('nonpartisan', { closesOn: '2027-02-01' }), track('write_in')];
    expect(headlineDispute(WINDOW, tracks, [closing('write_in')]).closes).toEqual(DAYS);
    expect(headlineDispute(WINDOW, tracks, [closing('nonpartisan')])).toEqual(CALM);
  });

  it('leaves it alone where the disputed track closes on another day', () => {
    const tracks = [track('nonpartisan'), track('write_in', { closesOn: '2027-04-01' })];
    expect(headlineDispute(WINDOW, tracks, [closing('write_in')])).toEqual(CALM);
    expect(headlineDispute(WINDOW, tracks, [closing('nonpartisan')]).closes).toEqual(DAYS);
  });

  it('takes the hour, the opening and the petition from the tracks that give them', () => {
    const tracks = [
      track('nonpartisan', { petitionDue: '2027-02-01' }),
      track('incumbent', { closesTime: '12:00' }),
    ];
    const main = { ...WINDOW, petitionDue: '2027-02-01' };
    const of = (kind: string, field: string, a: string, b: string) =>
      headlineDispute(main, tracks, [conflict(kind, field, a, b)]);
    expect(of('nonpartisan', 'closes_time', '12:00', '17:00').hour).toBe(true);
    expect(of('incumbent', 'closes_time', '12:00', '17:00').hour).toBe(false);
    expect(of('nonpartisan', 'opens_on', '2027-01-04', '2027-01-05').opens).toBe(true);
    expect(of('incumbent', 'opens_on', '2027-01-04', '2027-01-05').opens).toBe(false);
    expect(of('nonpartisan', 'petition_due', '2027-02-01', '2027-02-03').petition).toBe(true);
    // The hour goes with its day.
    expect(headlineDispute(main, tracks, [closing('nonpartisan')])).toMatchObject({
      closes: DAYS,
      hour: true,
    });
  });

  it('counts every entry where the tracks are not known', () => {
    expect(headlineDispute(WINDOW, [], [closing('write_in')]).closes).toEqual(DAYS);
    // No closing day is on file: that is not known, and not in dispute.
    const none = { ...WINDOW, closesOn: null, closesTime: null };
    expect(headlineDispute(none, [], [closing('nonpartisan')]).closes).toBeNull();
  });

  it('reads an election as it is sent', () => {
    const election = {
      filingOpens: WINDOW.opensOn,
      filingDeadline: { date: WINDOW.closesOn, time: WINDOW.closesTime },
      petitionDue: null,
      tracks: [track('nonpartisan'), track('write_in')],
      deadlineConflict: [closing('write_in')],
    };
    expect(electionWindow(election)).toEqual({ ...WINDOW, dispute: CALM });
  });
});

describe('what is said of a disputed window, and what it is called closed by', () => {
  it('leaves out each disputed part, and the hour with its day', () => {
    expect(sureWindow(WINDOW, { ...CALM, closes: DAYS })).toEqual({
      ...WINDOW,
      closesOn: null,
      closesTime: null,
    });
    expect(sureWindow(WINDOW, { ...CALM, hour: true })).toEqual({ ...WINDOW, closesTime: null });
    expect(sureWindow(WINDOW, { ...CALM, opens: true })).toEqual({ ...WINDOW, opensOn: null });
    expect(sureWindow(WINDOW, { ...CALM, petition: true })).toEqual(WINDOW);
  });

  it('stands open until the last day or the last hour a source gives', () => {
    expect(standingWindow(WINDOW, { ...CALM, closes: DAYS })).toEqual({
      ...WINDOW,
      closesOn: '2027-03-05',
      closesTime: null,
    });
    expect(standingWindow(WINDOW, { ...CALM, hour: true, lastHour: '18:00' }).closesTime).toBe(
      '18:00',
    );
    expect(standingWindow(WINDOW, CALM)).toEqual(WINDOW);
  });
});
