import { createI18n, trackDispute } from '@citizenrun/shared';
import type { ElectionView, FieldMeta, FilingTrack, TFunction } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { deadlineDate, deadlineInputOfElection } from '@citizenrun/shared/pages/filing-words';
import { describe, expect, it } from 'vitest';

import { deadlineInputOfTrack, presentDeadlineBlock } from './present-deadline-block';
import type { DeadlineInput } from './present-deadline-block';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
// Noon on Sunday, November 15 in New York.
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

// Every source here is invented: the pages of Fixture Wren County.
const PROOF: FieldMeta = {
  sourceUrl: 'https://wrencounty.example/elections/filing',
  quote: 'Filing closes at 5:00 pm on November 27.',
  confidence: 'high',
  checkedAt: '2026-11-09T15:00:00.000Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

type Conflict = ElectionView['deadlineConflict'];

function input(window: Partial<DeadlineInput['window']>, conflict: Conflict = null) {
  const whole: DeadlineInput['window'] = {
    status: 'open',
    opensOn: null,
    closesOn: '2026-11-27',
    closesTime: null,
    zone: 'America/New_York',
    ...window,
  };
  return {
    window: whole,
    dispute: trackDispute({ ...whole, track: 'nonpartisan' }, conflict),
    itemKey: 'office:fixture',
    testID: 'probe.deadline',
  } satisfies DeadlineInput;
}

const CONFLICT: NonNullable<ElectionView['deadlineConflict']> = [
  {
    track: 'nonpartisan',
    field: 'closes_on',
    computed: { value: '2026-11-27', ruleCitation: 'Fixture Code 10-2' },
    scraped: {
      value: '2026-11-30',
      sourceUrl: 'https://elections.wrencounty.example/calendar',
      quote: 'Candidate filing closes November 30.',
      checkedAt: '2026-11-09T15:00:00.000Z',
    },
  },
];

describe('presentDeadlineBlock', () => {
  it('open with a sourced time', () => {
    expect(presentDeadlineBlock(input({ closesTime: '17:00' }), t, ctx)).toEqual({
      state: 'open',
      daysLeft: 12,
      headline: 'Filing closes in 12 days',
      flagLabel: null,
      lines: ['Closes Fri, Nov 27 at 5:00 pm Eastern.'],
      itemKey: 'office:fixture',
      testID: 'probe.deadline',
    });
  });

  it('open without a time', () => {
    const props = presentDeadlineBlock(input({}), t, ctx);
    expect(props.lines).toEqual(['Closes Fri, Nov 27.']);
    // No hour anywhere: none is assumed.
    const words = [props.headline, ...props.lines, props.flagLabel ?? ''].join(' ');
    expect(words).not.toMatch(/\d:\d\d|\bam\b|\bpm\b|noon|midnight|end of day|Eastern/iu);
  });

  it('the last day is said and not counted, with its hour or that nobody knows it', () => {
    expect(presentDeadlineBlock(input({ closesOn: '2026-11-15' }), t, ctx)).toMatchObject({
      headline: 'Filing closes today, hour not known',
      flagLabel: 'Closes today',
      lines: ['Closes Sun, Nov 15, hour not known.'],
    });
    expect(
      presentDeadlineBlock(input({ closesOn: '2026-11-15', closesTime: '17:00' }), t, ctx),
    ).toMatchObject({
      headline: 'Filing closes today at 5:00 pm Eastern',
      flagLabel: 'Closes today',
      lines: ['Closes Sun, Nov 15 at 5:00 pm Eastern.'],
    });
  });

  it('seven days flags', () => {
    const five = presentDeadlineBlock(input({ closesOn: '2026-11-20' }), t, ctx);
    expect(five.daysLeft).toBe(5);
    expect(five.flagLabel).toBe('5 days to file');
    expect(presentDeadlineBlock(input({ closesOn: '2026-11-22' }), t, ctx).flagLabel).toBe(
      '7 days to file',
    );
    expect(presentDeadlineBlock(input({ closesOn: '2026-11-23' }), t, ctx).flagLabel).toBeNull();
    expect(presentDeadlineBlock(input({ closesOn: '2026-11-16' }), t, ctx).flagLabel).toBe(
      '1 day to file',
    );
    // A window that is not open is never flagged, however near it is.
    const soon = input({ status: 'not_open_yet', opensOn: '2026-11-16', closesOn: '2026-11-18' });
    expect(presentDeadlineBlock(soon, t, ctx).flagLabel).toBeNull();
  });

  it('not open yet', () => {
    const props = presentDeadlineBlock(
      input({ status: 'not_open_yet', opensOn: '2026-12-01', closesOn: '2026-12-15' }),
      t,
      ctx,
    );
    expect(props.state).toBe('not_open');
    expect(props.daysLeft).toBeNull();
    expect(props.headline).toBe('Filing opens in 16 days');
    expect(props.lines).toEqual(['Opens Tue, Dec 1.', 'Closes Tue, Dec 15.']);
  });

  it('an opening nobody knows: the closing day alone, and no count', () => {
    const near = { closesOn: '2026-11-20', closesTime: '17:00' };
    const expected = {
      state: 'closes',
      daysLeft: null,
      headline: 'Closes Fri, Nov 20 at 5:00 pm Eastern.',
      flagLabel: null,
      lines: [],
    };
    const status = 'opens_not_known';
    expect(presentDeadlineBlock(input({ ...near, status }), t, ctx)).toMatchObject(expected);
    // A track has no status of its own: its closing day alone does not say that filing is open.
    expect(presentDeadlineBlock(input({ ...near, status: null }), t, ctx)).toMatchObject(expected);
    // Its opening does once it has passed, and so does a law that sets none.
    const opened = input({ ...near, status: null, opensOn: '2026-11-02' });
    expect(presentDeadlineBlock(opened, t, ctx)).toMatchObject({ state: 'open', daysLeft: 5 });
    const byLaw = input({ ...near, status: null, openingBasis: 'not_set_by_law' });
    expect(presentDeadlineBlock(byLaw, t, ctx)).toMatchObject({
      state: 'open',
      flagLabel: '5 days to file',
    });
  });

  it('a window too far ahead to count its days says its dates alone', () => {
    const far = presentDeadlineBlock(input({ closesOn: '2027-11-26' }), t, ctx);
    expect(far.headline).toBe('Closes Nov 26, 2027.');
    expect(far.lines).toEqual([]);
    const ahead = presentDeadlineBlock(
      input({ status: 'not_open_yet', opensOn: '2027-11-19', closesOn: '2027-11-26' }),
      t,
      ctx,
    );
    expect(ahead.headline).toBe('Opens Nov 19, 2027.');
    expect(ahead.lines).toEqual(['Closes Nov 26, 2027.']);
    // The ninety-ninth day is counted.
    const last = presentDeadlineBlock(input({ closesOn: '2027-02-22' }), t, ctx);
    expect(last.headline).toBe('Filing closes in 99 days');
  });

  it('closed', () => {
    const props = presentDeadlineBlock(input({ closesOn: '2026-11-02' }), t, ctx);
    expect(props.state).toBe('closed');
    expect(props.daysLeft).toBeNull();
    expect(props.flagLabel).toBeNull();
    expect(props.lines).toEqual(['Closed Mon, Nov 2.']);
  });

  it('a window without a closing day says that the date is unavailable', () => {
    const props = presentDeadlineBlock(input({ closesOn: null, opensOn: '2026-11-02' }), t, ctx);
    expect(props).toEqual({
      state: 'unknown',
      daysLeft: null,
      headline: 'Filing deadline',
      flagLabel: null,
      lines: ['Date unavailable'],
      itemKey: 'office:fixture',
      testID: 'probe.deadline',
    });
  });

  it("next year's date carries the year", () => {
    const props = presentDeadlineBlock(input({ closesOn: '2027-02-05' }), t, ctx);
    expect(props.lines).toEqual(['Closes Feb 5, 2027.']);
    expect(deadlineDate('2027-02-05', 'America/New_York', ctx)).toBe('Feb 5, 2027');
    expect(deadlineDate('2026-11-27', 'America/New_York', ctx)).toBe('Fri, Nov 27');
    // The year is the zone's: in Honolulu it is still 2026 when UTC has turned to 2027.
    const newYear = { locale: 'en', now: new FakeClock('2027-01-01T03:00:00.000Z').now() };
    expect(deadlineDate('2026-12-31', 'Pacific/Honolulu', newYear)).toBe('Thu, Dec 31');
    expect(deadlineDate('2026-12-31', 'Etc/UTC', newYear)).toBe('Dec 31, 2026');
  });

  it('a day two sources give differently is never said as certain, and neither is picked', () => {
    const unsure = presentDeadlineBlock(input({}, CONFLICT), t, ctx);
    expect(unsure).toMatchObject({
      state: 'unknown',
      daysLeft: null,
      headline: 'Filing deadline',
      flagLabel: null,
      lines: ['Date unavailable'],
    });
    expect(JSON.stringify(unsure)).not.toMatch(/Nov (27|30)|\bdays\b/u);
    // A conflict about a field this build does not know is taken as one about the closing day.
    const [entry] = CONFLICT;
    if (entry === undefined) {
      throw new Error('the fixture holds one conflict');
    }
    const other = [{ ...entry, field: 'something_new' }];
    expect(presentDeadlineBlock(input({}, other), t, ctx).state).toBe('unknown');
    // Nothing differs: no entry, a value that is missing, or the same value twice.
    const same = { ...entry, scraped: { ...entry.scraped, value: entry.computed.value } };
    const oneSided = { ...entry, scraped: { ...entry.scraped, value: null } };
    for (const conflict of [[], [oneSided], [same]]) {
      expect(presentDeadlineBlock(input({}, conflict), t, ctx).headline).toBe(
        'Filing closes in 12 days',
      );
    }
  });

  it('a disputed window is closed only after the last of its days, and then without a day', () => {
    const at = (now: string) =>
      presentDeadlineBlock(input({}, CONFLICT), t, { ...ctx, now: new Date(now) });
    expect(at('2026-11-29T17:00:00.000Z').state).toBe('unknown');
    const after = at('2026-12-01T17:00:00.000Z');
    expect(after.state).toBe('closed');
    expect(JSON.stringify(after)).not.toMatch(/Nov (27|30)/u);
  });

  it('an hour in dispute is left out, and so is an opening day', () => {
    const [entry] = CONFLICT;
    if (entry === undefined) {
      throw new Error('the fixture holds one conflict');
    }
    const about = (
      field: string,
      computed: string,
      scraped: string,
    ): NonNullable<ElectionView['deadlineConflict']> => [
      {
        ...entry,
        field,
        computed: { ...entry.computed, value: computed },
        scraped: { ...entry.scraped, value: scraped },
      },
    ];
    const hour = about('closes_time', '17:00', '12:00');
    expect(presentDeadlineBlock(input({ closesTime: '17:00' }, hour), t, ctx).lines).toEqual([
      'Closes Fri, Nov 27.',
    ]);
    const opens = about('opens_on', '2026-12-01', '2026-12-04');
    const props = presentDeadlineBlock(
      input({ status: 'not_open_yet', opensOn: '2026-12-01', closesOn: '2026-12-15' }, opens),
      t,
      ctx,
    );
    expect(props.headline).toBe('Closes Tue, Dec 15.');
    expect(props.lines).toEqual([]);
  });

  it('zone fallback', () => {
    // 03:00 UTC on November 16 is still November 15 in New York, the zone used when none is given.
    const late = { locale: 'en', now: new FakeClock('2026-11-16T03:00:00.000Z').now() };
    const props = presentDeadlineBlock(input({ zone: null, closesTime: '17:00' }), t, late);
    expect(props.daysLeft).toBe(12);
    expect(presentDeadlineBlock(input({ zone: 'Etc/UTC' }), t, late).daysLeft).toBe(11);
    // A closing hour with no zone names none.
    expect(props.lines).toEqual(['Closes Fri, Nov 27 at 5:00 pm local time.']);
  });
});

describe('the deadline inputs', () => {
  const CALM = { opens: false, hour: false, petition: false, closes: null, lastHour: null };
  const TRACK: FilingTrack = {
    id: '01890000-0000-7000-8000-000000000105',
    track: 'nonpartisan',
    opensOn: '2026-11-02',
    openingBasis: null,
    closesOn: '2026-11-27',
    closesTime: '17:00',
    timezone: 'America/Chicago',
    petitionOpens: null,
    petitionDue: null,
    feeCents: 5000,
    signatures: 25,
    whereToFile: null,
    basis: 'both',
    sourceUrl: PROOF.sourceUrl,
    quote: PROOF.quote,
    ruleCitation: null,
    confidence: 'high',
    checkedAt: PROOF.checkedAt,
    fieldMeta: { closesOn: PROOF },
  };
  const ELECTION: ElectionView = {
    id: '01890000-0000-7000-8000-000000000104',
    officeId: '01890000-0000-7000-8000-000000000101',
    electionDate: '2027-04-06',
    electionDateMeta: null,
    kind: 'general',
    party: null,
    turnoutClass: 'spring_local',
    filingOpens: '2026-11-02',
    filingDeadline: { date: '2026-11-27', time: '17:00', timezone: 'America/Chicago' },
    petitionDue: null,
    deadlineBasis: 'both',
    deadlineConflict: CONFLICT,
    filingStatus: 'open',
    tracks: [TRACK],
    candidatesCount: 0,
  };
  const OFFICE = {
    jurisdiction: {
      id: '01890000-0000-7000-8000-000000000102',
      name: 'Fixture Wren County',
      kind: 'county',
      state: 'ZZ',
      website: null,
      timezone: 'America/New_York',
    },
  } as const;

  it('an election gives its headline window', () => {
    expect(deadlineInputOfElection(ELECTION, OFFICE)).toEqual({
      window: {
        status: 'open',
        opensOn: '2026-11-02',
        closesOn: '2026-11-27',
        closesTime: '17:00',
        zone: 'America/Chicago',
      },
      // The hour goes with its day.
      dispute: {
        ...CALM,
        closes: { first: '2026-11-27', last: '2026-11-30' },
        hour: true,
        lastHour: '17:00',
      },
    });
    // With no deadline the zone is the jurisdiction's.
    expect(
      deadlineInputOfElection(
        { ...ELECTION, filingDeadline: null, deadlineConflict: null },
        OFFICE,
      ),
    ).toEqual({
      window: {
        status: 'open',
        opensOn: '2026-11-02',
        closesOn: null,
        closesTime: null,
        zone: 'America/New_York',
      },
      dispute: CALM,
    });
    // A deadline with no zone of its own is read in the jurisdiction's.
    expect(
      deadlineInputOfElection(
        { ...ELECTION, filingDeadline: { date: '2026-11-27', time: null, timezone: null } },
        OFFICE,
      ).window.zone,
    ).toBe('America/New_York');
  });

  it('a track gives its own window, and only what is disputed of it', () => {
    const [entry] = CONFLICT;
    if (entry === undefined) throw new Error('the fixture holds one conflict');
    expect(deadlineInputOfTrack(TRACK, CONFLICT).dispute.closes?.last).toBe('2026-11-30');
    expect(deadlineInputOfTrack(TRACK, [{ ...entry, track: 'write_in' }])).toEqual({
      window: {
        status: null,
        openingBasis: null,
        opensOn: '2026-11-02',
        closesOn: '2026-11-27',
        closesTime: '17:00',
        zone: 'America/Chicago',
      },
      dispute: CALM,
    });
  });
});
