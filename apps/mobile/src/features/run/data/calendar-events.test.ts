import type { ElectionView, FieldMeta, FilingTrack, RunPlan } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';

import { calendarEventKey, calendarEventsOf } from './calendar-events';

const CHECKED_AT = '2026-11-09T12:00:00.000Z';
const SOURCE = 'https://example.test/elections';

function proof(sourceUrl: string): FieldMeta {
  return {
    sourceUrl,
    quote: null,
    confidence: 'high',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

const TRACK = {
  id: '01890000-0000-7000-8000-000000000501',
  track: 'nonpartisan',
  opensOn: '2026-12-01',
  openingBasis: null,
  closesOn: '2027-01-15',
  closesTime: '12:00',
  timezone: 'America/New_York',
  petitionOpens: null,
  petitionDue: '2027-01-10',
  feeCents: null,
  signatures: null,
  whereToFile: null,
  basis: 'scraped',
  sourceUrl: SOURCE,
  quote: null,
  ruleCitation: null,
  confidence: 'high',
  checkedAt: CHECKED_AT,
  fieldMeta: {
    opensOn: proof(`${SOURCE}/opensOn`),
    closesOn: proof(`${SOURCE}/closesOn`),
    petitionDue: proof(`${SOURCE}/petitionDue`),
  },
} satisfies FilingTrack;

const ELECTION = {
  id: '01890000-0000-7000-8000-000000000502',
  officeId: '01890000-0000-7000-8000-000000000301',
  electionDate: '2027-03-02',
  electionDateMeta: proof(`${SOURCE}/date`),
  kind: 'general',
  party: null,
  turnoutClass: 'midterm_general',
  filingOpens: null,
  filingDeadline: null,
  petitionDue: null,
  deadlineBasis: null,
  deadlineConflict: null,
  filingStatus: 'open',
  tracks: [TRACK],
  candidatesCount: 0,
} satisfies ElectionView;

const BASE = {
  ...fixtureDeclarationDetail(fixtureOfficeSummary()).plan,
  election: ELECTION,
  track: TRACK,
} satisfies RunPlan;

describe('calendarEventsOf', () => {
  it('four dates from the selected track', async () => {
    await eachZone(() => {
      expect(calendarEventsOf(BASE)).toEqual([
        {
          kind: 'opens',
          date: '2026-12-01',
          closesTime: null,
          timezone: 'America/New_York',
          sourceUrl: `${SOURCE}/opensOn`,
        },
        {
          kind: 'deadline',
          date: '2027-01-15',
          closesTime: '12:00',
          timezone: 'America/New_York',
          sourceUrl: `${SOURCE}/closesOn`,
        },
        {
          kind: 'petition',
          date: '2027-01-10',
          closesTime: null,
          timezone: 'America/New_York',
          sourceUrl: `${SOURCE}/petitionDue`,
        },
        {
          kind: 'election',
          date: '2027-03-02',
          closesTime: null,
          timezone: null,
          sourceUrl: `${SOURCE}/date`,
        },
      ]);
    });
  });

  it('a null date is left out', async () => {
    await eachZone(() => {
      const events = calendarEventsOf({ ...BASE, track: { ...TRACK, petitionDue: null } });
      expect(events.map((event) => event.kind)).toEqual(['opens', 'deadline', 'election']);
    });
  });

  it('no election, no events', async () => {
    await eachZone(() => {
      expect(calendarEventsOf({ ...BASE, election: null })).toEqual([]);
    });
  });

  it("the election's columns when no track is chosen", async () => {
    await eachZone(() => {
      const events = calendarEventsOf({
        ...BASE,
        track: null,
        election: {
          ...ELECTION,
          filingOpens: '2026-12-02',
          filingDeadline: { date: '2027-01-16', time: '17:00', timezone: 'America/Chicago' },
          petitionDue: '2027-01-11',
        },
      });
      expect(events).toEqual([
        {
          kind: 'opens',
          date: '2026-12-02',
          closesTime: null,
          timezone: 'America/Chicago',
          sourceUrl: null,
        },
        {
          kind: 'deadline',
          date: '2027-01-16',
          closesTime: '17:00',
          timezone: 'America/Chicago',
          sourceUrl: null,
        },
        {
          kind: 'petition',
          date: '2027-01-11',
          closesTime: null,
          timezone: 'America/Chicago',
          sourceUrl: null,
        },
        {
          kind: 'election',
          date: '2027-03-02',
          closesTime: null,
          timezone: null,
          sourceUrl: `${SOURCE}/date`,
        },
      ]);
    });
  });

  it('no proof, no link', async () => {
    await eachZone(() => {
      const events = calendarEventsOf({
        ...BASE,
        track: { ...TRACK, fieldMeta: {}, sourceUrl: null },
      });
      const trackEvents = events.filter((event) => event.kind !== 'election');
      expect(trackEvents).toHaveLength(3);
      for (const event of trackEvents) {
        expect(event.sourceUrl).toBeNull();
      }
    });
  });

  it('the deadline falls back to the track source', async () => {
    await eachZone(() => {
      const events = calendarEventsOf({ ...BASE, track: { ...TRACK, fieldMeta: {} } });
      expect(events.find((event) => event.kind === 'deadline')?.sourceUrl).toBe(SOURCE);
      expect(events.find((event) => event.kind === 'opens')?.sourceUrl).toBeNull();
    });
  });

  it('dates are never moved', async () => {
    await eachZone(() => {
      const events = calendarEventsOf({ ...BASE, track: { ...TRACK, closesOn: '2027-01-01' } });
      expect(events.find((event) => event.kind === 'deadline')?.date).toBe('2027-01-01');
    });
  });

  it('the reports follow the four dates, under a key that holds no due date', () => {
    const report = {
      key: 'zz_pre_general-general-2027',
      name: 'Pre-general report',
      dueOn: '2027-02-18',
      periodStart: null,
      periodEnd: null,
      filedWith: 'state_agency',
      agencyName: null,
      citation: 'Fixture Code 1-101',
      sourceUrl: `${SOURCE}/reports`,
      quote: null,
      calendarSourceUrl: null,
      calendarAgrees: false,
      checkedAt: CHECKED_AT,
      confidence: 'low',
    } satisfies RunPlan['financeReports'][number];
    const events = calendarEventsOf({ ...BASE, financeReports: [report] });
    expect(events).toHaveLength(5);
    expect(events[4]).toEqual({
      kind: 'report',
      date: '2027-02-18',
      closesTime: null,
      timezone: null,
      sourceUrl: `${SOURCE}/reports`,
      report: { key: report.key, name: 'Pre-general report', disputed: true },
    });
    expect(events.map(calendarEventKey)).toEqual([
      'opens',
      'deadline',
      'petition',
      'election',
      'report-zz_pre_general-general-2027',
    ]);
    // A plan kept on the device from before the key existed gives no report event.
    const { key: _key, ...old } = report;
    const kept = { ...BASE, financeReports: [old] } as unknown as RunPlan;
    expect(calendarEventsOf(kept)).toHaveLength(4);
  });

  it('an election day that was worked out is only expected', () => {
    const expected = (electionDateMeta: FieldMeta | null) =>
      calendarEventsOf({ ...BASE, election: { ...ELECTION, electionDateMeta } })[3]?.expected;
    expect(expected(ELECTION.electionDateMeta)).toBeUndefined();
    expect(expected({ ...ELECTION.electionDateMeta, confidence: 'low' })).toBe(true);
    expect(
      expected({ ...ELECTION.electionDateMeta, derived: { rule: 'result_cycle', inputCount: 1 } }),
    ).toBe(true);
    expect(expected(null)).toBeUndefined();
  });
});
