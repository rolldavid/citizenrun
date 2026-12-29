import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  attachFilingToTrack,
  effectiveEventForStatus,
  inferTermClass,
  reconcileFilingLifecycle,
} from './parallel-tracks.ts';
import type { FilingLifecycleObservation } from './parallel-tracks.ts';
import type { ParallelTrackWindow } from './windows.ts';

function row(overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Avery Sample',
    first_name: 'Avery',
    middle_name: null,
    last_name: 'Sample',
    suffix: null,
    office_text: 'City Council Member, Ward 2',
    district_text: 'Ward 2',
    jurisdiction_text: 'Example City',
    party: 'democratic',
    filed_on: '2027-02-10',
    status: 'filed',
    election_date: '2027-05-18',
    source_url: 'https://elections.example.invalid/candidates',
    ...overrides,
  };
}

describe('parallel-track document attachment and lifecycle replay', () => {
  const OPEN_TRACKS: readonly ParallelTrackWindow[] = [
    {
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-05-18',
      contestKind: 'primary',
      track: 'party_primary',
      opensOn: '2027-02-01',
      closesOn: '2027-03-01',
      party: 'democratic',
      districtKey: 'ward:zz:2',
      termClass: 'regular',
    },
    {
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-11-02',
      contestKind: 'general',
      track: 'independent',
      opensOn: '2027-02-15',
      closesOn: '2027-07-15',
      party: 'independent',
      districtKey: 'ward:zz:2',
      termClass: 'regular',
    },
    {
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-11-02',
      contestKind: 'general',
      track: 'write_in',
      opensOn: '2027-07-16',
      closesOn: '2027-10-15',
      party: null,
      districtKey: 'ward:zz:2',
      termClass: 'regular',
    },
    {
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-11-02',
      contestKind: 'special',
      track: 'nonpartisan',
      opensOn: '2027-02-01',
      closesOn: '2027-08-01',
      party: null,
      districtKey: 'ward:zz:2',
      termClass: 'remainder',
    },
    {
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-06-15',
      contestKind: 'runoff',
      track: 'runoff',
      opensOn: '2027-05-19',
      closesOn: '2027-06-15',
      party: 'democratic',
      districtKey: 'ward:zz:2',
      termClass: 'regular',
    },
  ];

  it('attaches returned documents from one jurisdiction poll to exact election, district, primary/independent/write-in/runoff track, and regular vs remainder term', () => {
    const primary = attachFilingToTrack(
      {
        officeHint: 'zz-example-city-council-ward-2',
        electionKind: 'primary',
        row: row(),
      },
      OPEN_TRACKS,
    );
    expect(primary).toEqual({
      officeSlug: 'zz-example-city-council-ward-2',
      electionDate: '2027-05-18',
      contestKind: 'primary',
      districtKey: 'ward:zz:2',
      districtText: 'Ward 2',
      party: 'democratic',
      track: 'party_primary',
      termClass: 'regular',
      effectiveEvent: 'filing',
    });

    const independent = attachFilingToTrack(
      {
        officeHint: 'zz-example-city-council-ward-2',
        electionKind: 'general',
        row: row({
          election_date: '2027-11-02',
          party: 'independent',
          status: 'qualified',
        }),
      },
      OPEN_TRACKS,
    );
    expect(independent).toMatchObject({
      electionDate: '2027-11-02',
      contestKind: 'general',
      track: 'independent',
      termClass: 'regular',
      effectiveEvent: 'qualification',
    });

    const writeIn = attachFilingToTrack(
      {
        officeHint: 'zz-example-city-council-ward-2',
        electionKind: 'general',
        row: row({
          office_text: 'City Council Member, Ward 2 (Write-In)',
          election_date: '2027-11-02',
          party: null,
          status: 'qualified',
        }),
      },
      OPEN_TRACKS,
    );
    expect(writeIn).toMatchObject({
      electionDate: '2027-11-02',
      track: 'write_in',
      termClass: 'regular',
    });

    const remainder = attachFilingToTrack(
      {
        officeHint: 'zz-example-city-council-ward-2',
        electionKind: 'special',
        row: row({
          office_text: 'City Council Member, Ward 2 (Unexpired Term)',
          election_date: '2027-11-02',
          party: null,
          status: 'on_ballot',
        }),
      },
      OPEN_TRACKS,
    );
    expect(remainder).toMatchObject({
      electionDate: '2027-11-02',
      contestKind: 'special',
      termClass: 'remainder',
      effectiveEvent: 'ballot_placement',
    });

    const runoff = attachFilingToTrack(
      {
        officeHint: 'zz-example-city-council-ward-2',
        electionKind: 'general_runoff',
        row: row({
          election_date: '2027-06-15',
          status: 'advanced',
        }),
      },
      OPEN_TRACKS,
    );
    expect(runoff).toMatchObject({
      electionDate: '2027-06-15',
      contestKind: 'general_runoff',
      track: 'runoff',
      effectiveEvent: 'advancement',
    });
  });

  it('distinguishes registration, filing, qualification, ballot placement, withdrawal, reinstatement, certification, and disappearance recheck', () => {
    expect(effectiveEventForStatus('committee_registered')).toBe('registration');
    expect(effectiveEventForStatus('filed')).toBe('filing');
    expect(effectiveEventForStatus('qualified')).toBe('qualification');
    expect(effectiveEventForStatus('on_ballot')).toBe('ballot_placement');
    expect(effectiveEventForStatus('withdrawn')).toBe('withdrawal');
    expect(effectiveEventForStatus('filed', { priorEvent: 'withdrawal' })).toBe('reinstatement');
    expect(effectiveEventForStatus('on_ballot', { certified: true })).toBe('certification');
    expect(effectiveEventForStatus('filed', { disappeared: true })).toBe('recheck_required');
    expect(inferTermClass('County Commissioner (Remainder Term)', 'special')).toBe('remainder');
    expect(inferTermClass('County Commissioner', 'general')).toBe('regular');
  });

  it('replaying a late withdrawal and corrected filing produces zero duplicate persons and zero duplicate alerts', () => {
    const initial: FilingLifecycleObservation = {
      state: 'ZZ',
      source: 'zz-clerk',
      officeHint: 'zz-example-city-council-ward-2',
      electionKind: 'primary',
      row: row({ name: 'Avery Sample', status: 'filed' }),
      observedAt: '2027-02-10T10:00:00.000Z',
      evidenceDigest: 'a'.repeat(64),
    };
    const lateWithdrawal: FilingLifecycleObservation = {
      state: 'ZZ',
      source: 'zz-clerk',
      officeHint: 'zz-example-city-council-ward-2',
      electionKind: 'primary',
      row: row({ name: 'Avery Sample', status: 'withdrawn' }),
      observedAt: '2027-03-04T15:00:00.000Z',
      evidenceDigest: 'b'.repeat(64),
    };
    const correctedFiling: FilingLifecycleObservation = {
      state: 'ZZ',
      source: 'zz-clerk',
      officeHint: 'zz-example-city-council-ward-2',
      electionKind: 'primary',
      row: row({ name: 'Avery Q. Sample', middle_name: 'Q.', status: 'qualified' }),
      observedAt: '2027-03-05T12:00:00.000Z',
      evidenceDigest: 'c'.repeat(64),
    };

    const firstPass = reconcileFilingLifecycle(
      [initial, lateWithdrawal, correctedFiling],
      OPEN_TRACKS,
    );
    expect(firstPass.persons).toHaveLength(1);
    expect(firstPass.persons[0]).toMatchObject({
      latestName: 'Avery Q. Sample',
      status: 'qualified',
      effectiveEvent: 'reinstatement',
      needsRecheck: false,
      termClass: 'regular',
      track: 'party_primary',
    });
    expect(firstPass.persons[0]?.history.map((h) => h.event)).toEqual([
      'filing',
      'withdrawal',
      'reinstatement',
    ]);
    expect(firstPass.alerts).toHaveLength(3);

    // Replaying the late withdrawal + corrected filing again produces ZERO duplicate persons or alerts.
    const replayed = reconcileFilingLifecycle(
      [initial, lateWithdrawal, correctedFiling, lateWithdrawal, correctedFiling],
      OPEN_TRACKS,
    );
    expect(replayed.persons).toEqual(firstPass.persons);
    expect(replayed.alerts).toEqual(firstPass.alerts);

    // Disappearance marks recheck_required without turning the candidate into a withdrawal.
    const afterDisappearance = reconcileFilingLifecycle(
      [
        initial,
        {
          ...initial,
          observedAt: '2027-02-15T10:00:00.000Z',
          evidenceDigest: 'd'.repeat(64),
          disappeared: true,
        },
      ],
      OPEN_TRACKS,
    );
    expect(afterDisappearance.persons).toHaveLength(1);
    expect(afterDisappearance.persons[0]).toMatchObject({
      status: 'filed',
      effectiveEvent: 'filing',
      needsRecheck: true,
    });
  });
});
