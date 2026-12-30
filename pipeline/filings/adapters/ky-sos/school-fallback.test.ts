import { describe, expect, it } from 'vitest';
import {
  KY_EMEETING_FORBIDDEN_PATHS,
  aggregateKyWatchCoverage,
  buildKyAgencyGridUrl,
  classifyKyAgencyFirstPage,
  classifyKySampleBallotStatus,
  evaluateKyTurnoverCheck,
  isAllowedKyEmeetingUrl,
  validateKyAgencyCrosswalk,
} from './school-fallback.ts';

describe('Kentucky statewide eMeeting fallback router, crosswalk, and turnover checks (CR-39)', () => {
  it('builds bounded page-1 grid URLs and rejects forbidden KSBA report/attachment/account paths', () => {
    const gridUrl = buildKyAgencyGridUrl(154);
    expect(gridUrl).toBe(
      'https://members.ksba.org/eMeeting/Public/PublicMeetingsGrid_Read?agencyId=154&isCommittee=False&page=1&pageSize=10&sort=MeetingDate-desc',
    );
    expect(isAllowedKyEmeetingUrl(gridUrl)).toBe(true);
    expect(isAllowedKyEmeetingUrl('https://members.ksba.org/eMeeting/Public?agencyId=154')).toBe(
      true,
    );
    expect(
      isAllowedKyEmeetingUrl('https://members.ksba.org/eMeeting/Public/Meeting?meetingId=55576'),
    ).toBe(true);

    for (const forbidden of KY_EMEETING_FORBIDDEN_PATHS) {
      expect(isAllowedKyEmeetingUrl(`https://members.ksba.org${forbidden}?id=1`)).toBe(false);
    }
    expect(() => buildKyAgencyGridUrl(0)).toThrow(RangeError);
    expect(() => buildKyAgencyGridUrl(-5)).toThrow(RangeError);
  });

  it('classifies all four statewide first-page grid signals and routes 83 weak/empty portals to district/clerk fallback without certifying vacancies', () => {
    const windowStart = '2026-10-27';
    const windowEnd = '2026-12-30';

    const recent = classifyKyAgencyFirstPage({
      agencyId: 153,
      unitKey: 'census:179659-russell-ind',
      rows: [
        {
          meetingId: '101012',
          meetingDate: '2026-12-21',
          meetingType: 'Regular Board Meeting',
          status: 'Published',
        },
      ],
      windowStart,
      windowEnd,
    });
    expect(recent).toMatchObject({
      signal: 'recent_regular_or_special',
      route: 'emeeting_primary',
      certifiesVacancy: false,
      zeroProgressFallback: false,
      renewsHolderClock: false,
      latestEligibleDate: '2026-12-21',
    });

    const empty = classifyKyAgencyFirstPage({
      agencyId: 9,
      unitKey: 'census:116688',
      rows: [],
      windowStart,
      windowEnd,
    });
    expect(empty).toMatchObject({
      signal: 'empty_public_grid',
      route: 'district_site_and_county_clerk',
      certifiesVacancy: false,
      zeroProgressFallback: false,
      renewsHolderClock: false,
    });

    const olderOnly = classifyKyAgencyFirstPage({
      agencyId: 42,
      unitKey: 'census:999042',
      rows: [
        {
          meetingId: '40001',
          meetingDate: '2026-08-15',
          meetingType: 'Regular Meeting',
          status: 'Published',
        },
      ],
      windowStart,
      windowEnd,
    });
    expect(olderOnly).toMatchObject({
      signal: 'older_regular_or_special_only',
      route: 'district_site_and_county_clerk',
      certifiesVacancy: false,
      zeroProgressFallback: false,
    });

    const noEligible = classifyKyAgencyFirstPage({
      agencyId: 77,
      unitKey: 'census:999077',
      rows: [
        {
          meetingId: '101084',
          meetingDate: '2026-12-10',
          meetingType: 'School District Finance Corporation',
          status: 'Published',
        },
      ],
      windowStart,
      windowEnd,
    });
    expect(noEligible).toMatchObject({
      signal: 'populated_no_eligible_meeting',
      route: 'district_site_and_county_clerk',
      certifiesVacancy: false,
      zeroProgressFallback: true,
    });
  });

  it('validates 1-to-1 agency crosswalk across 171 units, holds Raceland-Worthington, and flags duplicates', () => {
    const validRows = Array.from({ length: 171 }, (_, idx) => {
      const unitKey = idx === 10 ? 'census:179660' : `census:200${String(idx).padStart(3, '0')}`;
      return {
        unitKey,
        agencyId: idx + 1,
        directoryTitle: `District ${String(idx + 1)}`,
        publicTitle: `District ${String(idx + 1)}`,
        officeKeys:
          idx < 120 ? [1, 2, 3, 4, 5].map((d) => `${unitKey}:div-${String(d)}`) : [unitKey],
      };
    });
    const res = validateKyAgencyCrosswalk(validRows);
    expect(res.valid).toBe(true);
    expect(res.unitCount).toBe(171);
    expect(res.officeKeyCount).toBe(651);
    expect(res.heldCrosswalkUnits).toEqual(['census:179660']);

    const dupRes = validateKyAgencyCrosswalk([
      ...validRows.slice(0, 2),
      {
        unitKey: 'census:999999',
        agencyId: 1,
        directoryTitle: 'District 1',
        publicTitle: 'District 1',
        officeKeys: ['census:999999'],
      },
    ]);
    expect(dupRes.valid).toBe(false);
    expect(dupRes.duplicateAgencyIds).toEqual([1]);
    expect(dupRes.duplicatePublicTitles).toEqual(['District 1']);
  });

  it('aggregates 651 watch keys preserving 253 initial keys and grouping Member Votes / motion actors by unit', () => {
    const entries = [
      // 5 divisions of one initial county unit: unit-level votes (5) repeat on every division row
      ...([1, 2, 3, 4, 5] as const).map((div) => ({
        officeKey: `ky-sample-county-div-${String(div)}`,
        unitKey: 'census:179664',
        directHolderCount: div === 2 ? 0 : 1,
        unitMemberVoteCount: 5,
        unitMotionActorCount: 4,
        panel: 'wave5_initial_69' as const,
      })),
      // 248 more initial keys -> 253 initial total
      ...Array.from({ length: 248 }, (_, i) => ({
        officeKey: `ky-init-${String(i)}`,
        unitKey: `census:init-${String(Math.floor(i / 5))}`,
        directHolderCount: 0,
        unitMemberVoteCount: 0,
        unitMotionActorCount: 0,
        panel: 'wave5_initial_69' as const,
      })),
      // 398 statewide extension keys -> 651 total
      ...Array.from({ length: 398 }, (_, i) => ({
        officeKey: `ky-ext-${String(i)}`,
        unitKey: `census:ext-${String(Math.floor(i / 5))}`,
        directHolderCount: i === 0 ? 5 : 0,
        unitMemberVoteCount: i < 5 ? 5 : 0,
        unitMotionActorCount: i < 5 ? 3 : 0,
        panel: 'statewide_extension_102' as const,
      })),
    ];

    const summary = aggregateKyWatchCoverage(entries);
    expect(summary.totalOfficeKeys).toBe(651);
    expect(summary.initialPanelOfficeKeys).toBe(253);
    expect(summary.extensionOfficeKeys).toBe(398);
    expect(summary.directHolderObservations).toBe(9);
    // Unit-level votes are grouped by unit (5 + 5 = 10), NOT summed across divisions (25 + 25 = 50)!
    expect(summary.unitGroupedMemberVotes).toBe(10);
    expect(summary.unitGroupedMotionActors).toBe(7);
  });

  it('tracks Henderson Div 2 as a dated vacancy expiring Dec 31 and holds all five Jefferson scheduled oaths until completion proof', () => {
    // Blank district label on board page alone is investigative only, never a vacancy.
    const blankOnly = evaluateKyTurnoverCheck({
      officeKey: 'ky-henderson-county-school-district-board-of-education-member-division-2',
      unitKey: 'census:179664',
      divisionLabel: 'Division 2',
      asOf: '2026-12-30',
      districtPageBlankLabel: true,
    });
    expect(blankOnly.status).toBe('investigative_blank_label_not_vacancy');

    // Passed Nov 16 resignation/vacancy motion is active on Dec 30 through Dec 31...
    const hendersonDec30 = evaluateKyTurnoverCheck({
      officeKey: 'ky-henderson-county-school-district-board-of-education-member-division-2',
      unitKey: 'census:179664',
      divisionLabel: 'Division 2',
      asOf: '2026-12-30',
      districtPageBlankLabel: true,
      passedResignationVacancy: {
        meetingDate: '2026-11-16',
        outgoingName: 'Morgan Chen',
        termEnd: '2026-12-31',
      },
      vacancyUpdateHeadingOnlyDate: '2026-12-14',
    });
    expect(hendersonDec30).toMatchObject({
      status: 'dated_vacancy_active',
      outgoingName: 'Morgan Chen',
      effectiveThrough: '2026-12-31',
    });

    // ...and NEVER extends into the new 2027 term on Jan 1!
    const hendersonJan1 = evaluateKyTurnoverCheck({
      officeKey: 'ky-henderson-county-school-district-board-of-education-member-division-2',
      unitKey: 'census:179664',
      divisionLabel: 'Division 2',
      asOf: '2027-01-01',
      passedResignationVacancy: {
        meetingDate: '2026-11-16',
        outgoingName: 'Morgan Chen',
        termEnd: '2026-12-31',
      },
    });
    expect(hendersonJan1.status).toBe('dated_vacancy_expired_recheck_new_term');

    // Five Jefferson County scheduled Jan 5 oaths remain provisional without completion proof.
    const jeffersonIncoming = [
      'Alex Rivera',
      'Jordan Patel',
      'Taylor Brooks',
      'Casey Nguyen',
      'Riley Morales',
    ];
    for (const [i, incomingName] of jeffersonIncoming.entries()) {
      const div = i + 1;
      const beforeProof = evaluateKyTurnoverCheck({
        officeKey: `ky-jefferson-county-school-district-board-of-education-member-division-${String(div)}`,
        unitKey: 'census:179668',
        divisionLabel: `Division ${String(div)}`,
        asOf: '2027-01-05',
        scheduledOathAgenda: {
          scheduledDate: '2027-01-05',
          incomingName,
          certifiedElectionResultConfirmed: true,
          completedOathOrServiceConfirmed: false,
        },
      });
      expect(beforeProof.status).toBe('provisional_oath_pending_completion_proof');
      expect(beforeProof.requiresDailyTurnoverCheck).toBe(true);

      const afterProof = evaluateKyTurnoverCheck({
        officeKey: `ky-jefferson-county-school-district-board-of-education-member-division-${String(div)}`,
        unitKey: 'census:179668',
        divisionLabel: `Division ${String(div)}`,
        asOf: '2027-01-05',
        scheduledOathAgenda: {
          scheduledDate: '2027-01-05',
          incomingName,
          certifiedElectionResultConfirmed: true,
          completedOathOrServiceConfirmed: true,
        },
      });
      expect(afterProof.status).toBe('seated_confirmed');
    }

    // 120 unavailable county sample ballots convey no evidence of an empty race.
    expect(classifyKySampleBallotStatus({ county: 'Jefferson', available: false })).toEqual({
      county: 'Jefferson',
      status: 'unavailable_no_inference',
      impliesEmptyRace: false,
    });
  });
});
