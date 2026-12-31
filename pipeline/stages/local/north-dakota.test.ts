import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { ndTownships, parseNdTownships } from '../../sources/state-local-rosters/nd-townships.ts';
import type { PdfItem } from '../../sources/state-local-rosters/va.ts';
import { directoryHolderOf } from '../s09-local.ts';
import {
  ND_DEFAULT_ANNUAL_MEETING_2027,
  SD_DEFAULT_ANNUAL_MEETING_2027,
  evaluateDakotaTownshipRoleClock,
  ndSeats,
  summarizeDakotaTownshipCohorts,
  type DakotaRoleClockInput,
} from './north-dakota.ts';

const [stutsman, mchenry] = ndTownships;

function pdfLine(y: number, cols: Record<number, string>): PdfItem[] {
  return Object.entries(cols).map(([x, str]) => ({ x: Number(x), y, width: 10, str }));
}

function buildStutsmanFixture(readOn = '2026-12-30') {
  const items: PdfItem[] = [
    ...pdfLine(552, { 180: stutsman.heading }),
    ...pdfLine(539, { 33: 'TOWNSHIP', 160: 'FULL NAME & POSITION', 478: 'TERM' }),
    ...pdfLine(520, { 8: 'Cedar Township', 105: 'Alex Mercer, Chairman', 471: '2024-2027' }),
    ...pdfLine(510, { 8: 'Cedar Township', 105: 'Jordan Vale, Supervisor', 471: '2025-2028' }),
    ...pdfLine(500, { 8: 'Cedar Township', 105: 'Taylor Brooks, Supervisor', 471: '2026-2029' }),
    ...pdfLine(490, { 8: 'Cedar Township', 105: 'Morgan Ellis, Clerk', 471: '2025-2027' }),
    ...pdfLine(480, { 8: 'Cedar Township', 105: 'Casey Bennett, Treasurer', 471: '2026-2028' }),
  ];
  const parsed = parseNdTownships(stutsman, [items], readOn);
  if (parsed.kind !== 'ok') throw new Error('expected ok parse');
  const rows = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);

  const unit = jurisdiction('census:991001', {
    state: 'ND',
    kind: 'township',
    name: 'Cedar township',
    census_active: true,
  });
  const records = ['Board of Supervisors', 'Clerk', 'Treasurer'].map((label, i) =>
    office(`nd-cedar-${String(i)}`, {
      title: `${unit.name} ${label}`,
      jurisdiction_key: unit.source_key,
      district_key: `tiger:cousub:${stutsman.fips}00001`,
      office_type_id: i ? 'township-officer' : 'township-board',
      seats: i ? 1 : 3,
    }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: stutsman.fips,
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      template_key: ['township-supervisors', 'township-clerk', 'township-treasurer'][i] ?? null,
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  return {
    rows,
    units: [unit],
    refs,
    records: new Map(records.map((r) => [r.slug, r])),
  };
}

function buildMcHenryFixture(readOn = '2026-12-30') {
  const tr = (...cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const html =
    '<table>' +
    tr('', mchenry.heading, '') +
    tr('Meadow', '', '', '', '') +
    tr('Chairman', 'Riley Hayes', '', '', '') +
    tr('', 'Quinn Foster', '', '', '') +
    tr('', 'Avery Parker', '', '', '') +
    tr('Clerk', 'Skyler Walsh', '', '', '') +
    tr('Treasurer', 'Devon Reed', '', '', '') +
    '</table>';
  const parsed = parseNdTownships(mchenry, html, readOn);
  if (parsed.kind !== 'ok') throw new Error('expected ok parse');
  const rows = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);

  const unit = jurisdiction('census:991002', {
    state: 'ND',
    kind: 'township',
    name: 'Meadow township',
    census_active: true,
  });
  const records = ['Board of Supervisors', 'Clerk', 'Treasurer'].map((label, i) =>
    office(`nd-meadow-${String(i)}`, {
      title: `${unit.name} ${label}`,
      jurisdiction_key: unit.source_key,
      district_key: `tiger:cousub:${mchenry.fips}00002`,
      office_type_id: i ? 'township-officer' : 'township-board',
      seats: i ? 1 : 3,
    }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: mchenry.fips,
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      template_key: ['township-supervisors', 'township-clerk', 'township-treasurer'][i] ?? null,
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  return {
    rows,
    units: [unit],
    refs,
    records: new Map(records.map((r) => [r.slug, r])),
  };
}

describe('CR-70: Dakota township election clocks separated from directory clocks', () => {
  it('uses per-township local meeting dates (Mar 10, 17, 18) instead of a single statewide cutoff', () => {
    const check = (localMeetingDate: string, today: string) =>
      evaluateDakotaTownshipRoleClock({
        state: 'ND',
        today,
        readOn: '2026-02-20',
        editionDate: '2026-02-15',
        localMeetingDate,
        termEnd: '2026',
      });

    // On March 11: Hay Creek (Mar 10) is already turnover_pending, while Apple Creek (Mar 17)
    // and Gibbs (Mar 18) are still awaiting their own local meetings.
    expect(check('2026-03-10', '2026-03-11')).toMatchObject({
      status: 'turnover_pending',
      activeOnToday: false,
    });
    expect(check('2026-03-17', '2026-03-11')).toMatchObject({
      status: 'awaiting_local_meeting',
      activeOnToday: true,
    });
    expect(check('2026-03-18', '2026-03-17')).toMatchObject({
      status: 'awaiting_local_meeting',
      activeOnToday: true,
    });
    expect(check('2026-03-18', '2026-03-18')).toMatchObject({
      status: 'turnover_pending',
      activeOnToday: false,
    });
  });

  it('keeps Stutsman 2027/2028/2029 and McHenry active on Mar 1 and preserves 2028/2029 cohorts past local meeting', () => {
    const stut = buildStutsmanFixture('2026-12-30');
    const mch = buildMcHenryFixture('2026-12-30');

    // Dec 30 and Feb 28: all 5 Stutsman + 5 McHenry active.
    expect(ndSeats({ ...stut, today: '2026-12-30' }).size).toBe(5);
    expect(ndSeats({ ...stut, today: '2027-02-28' }).size).toBe(5);

    // Mar 1: NO premature March 1 drop (all 5 Stutsman and all 5 McHenry remain awaiting Mar 16 meeting).
    expect(ndSeats({ ...stut, today: '2027-03-01' }).size).toBe(5);
    expect(ndSeats({ ...mch, today: '2027-03-01' }).size).toBe(5);

    // Custom early local meeting on Mar 10 for Cedar Township:
    const customMeetings = new Map([['38093|cedar', '2027-03-10']]);
    // On Mar 10, the two 2027-ending roles (Chairman + Clerk) enter turnover_pending while the
    // three continuing 2028/2029 cohorts (2 Supervisors + Treasurer) remain active!
    const onMar10 = ndSeats({
      ...stut,
      today: '2027-03-10',
      localMeetingDates: customMeetings,
    });
    expect(onMar10.size).toBe(3);
    expect([...onMar10.keys()].map((r) => [r.office_title, r.term_end])).toEqual([
      ['Supervisor', '2028'],
      ['Supervisor', '2029'],
      ['Treasurer', '2028'],
    ]);

    // On Apr 1 (past default ND Mar 16 meeting): Stutsman retains 2028/2029 cohorts (3);
    // McHenry undated rows enter turnover_pending (0 active without post-meeting confirmation).
    expect(ndSeats({ ...stut, today: '2027-04-01' }).size).toBe(3);
    expect(ndSeats({ ...mch, today: '2027-04-01' }).size).toBe(0);
  });

  it('never silently extends the proof clock when six persistent editions are re-read with an unchanged digest in April', () => {
    const aprilDigest = 'a'.repeat(64);
    const sixPersistent: DakotaRoleClockInput[] = [
      {
        state: 'ND',
        today: '2027-04-01',
        readOn: '2027-04-01',
        firstObservedOn: '2026-12-30',
        editionDate: '2026-06-01',
        editionSha256: aprilDigest,
        previousEditionSha256: aprilDigest,
        localMeetingDate: ND_DEFAULT_ANNUAL_MEETING_2027,
        termEnd: null,
      },
      {
        state: 'SD',
        today: '2027-04-01',
        readOn: '2027-04-01',
        firstObservedOn: '2026-12-30',
        editionDate: '2026-05-01',
        editionSha256: aprilDigest,
        previousEditionSha256: aprilDigest,
        localMeetingDate: SD_DEFAULT_ANNUAL_MEETING_2027,
        termEnd: null,
      },
    ];
    const result = summarizeDakotaTownshipCohorts(sixPersistent);
    expect(result.summary.turnoverPending).toBe(2);
    expect(result.summary.active).toBe(0);
    expect(result.summary.proofClockExtensions).toBe(0);
    expect(result.decisions[0]?.effectiveProofDate).toBe('2026-06-01');
    expect(result.decisions[1]?.effectiveProofDate).toBe('2026-05-01');
    expect(new Set(result.decisions.map((d) => d.proofClockExtended))).toEqual(new Set([false]));
  });

  it('handles seat actions, post-meeting qualification, and historical 2025 editions independently', () => {
    // Resignation supersedes an otherwise continuing 2029 term.
    const resigned = evaluateDakotaTownshipRoleClock({
      state: 'ND',
      today: '2027-04-01',
      readOn: '2026-12-30',
      editionDate: '2026-04-01',
      localMeetingDate: '2027-03-16',
      termEnd: '2029',
      seatActionDate: '2027-01-15',
    });
    expect(resigned.status).toBe('superseded_by_action');
    expect(resigned.activeOnToday).toBe(false);

    // Return WITHOUT qualification stays turnover_pending (oath/bond required per NDCC 58-05).
    const returnOnly = evaluateDakotaTownshipRoleClock({
      state: 'ND',
      today: '2027-03-20',
      readOn: '2026-12-30',
      editionDate: '2026-04-01',
      localMeetingDate: '2027-03-16',
      termEnd: '2027',
      publishedReturnDate: '2027-03-18',
      qualificationDate: null,
    });
    expect(returnOnly.status).toBe('turnover_pending');
    expect(returnOnly.requiresQualificationCheck).toBe(true);

    // Return WITH post-meeting qualification confirms the role.
    const qualified = evaluateDakotaTownshipRoleClock({
      state: 'ND',
      today: '2027-03-25',
      readOn: '2026-12-30',
      editionDate: '2026-04-01',
      localMeetingDate: '2027-03-16',
      termEnd: '2027',
      publishedReturnDate: '2027-03-18',
      qualificationDate: '2027-03-24',
    });
    expect(qualified.status).toBe('confirmed_post_meeting');
    expect(qualified.activeOnToday).toBe(true);
    expect(qualified.effectiveProofDate).toBe('2027-03-24');

    // Historical 2025 edition never promotes to current.
    const historical = evaluateDakotaTownshipRoleClock({
      state: 'ND',
      today: '2026-12-30',
      readOn: '2026-12-30',
      editionDate: '2025-05-01',
      localMeetingDate: '2026-03-17',
      termEnd: null,
      historicalEdition: true,
    });
    expect(historical.status).toBe('historical_only');
    expect(historical.activeOnToday).toBe(false);
  });
});
