import { describe, expect, it } from 'vitest';
import {
  appendNightlyDirectoryHistory,
  buildDailyExceptionReport,
  buildEditionTransitionBridge,
  buildNightlyDirectoryRecord,
  classifyMaterialLossCause,
  containsContactPii,
  evaluateNightlyDirectoryWorkOrders,
  renderDailyExceptionReportMarkdown,
} from './daily-exception-report.ts';
import type { NightlyDirectoryHistory } from './daily-exception-report.ts';

describe('nightly directory work orders, immediate safety stop, and daily exception report', () => {
  it('persists zero-count nights, resets streaks cleanly, and opens ONE work order per shared cause after 2 consecutive qualifying nights', () => {
    const emptyHistory: NightlyDirectoryHistory = { nights: [] };

    // Night 1: two counties on the same shared CMS reader both drop >= 25 names.
    const night1 = evaluateNightlyDirectoryWorkOrders({
      history: emptyHistory,
      tonight: {
        day: '2026-12-27',
        editionId: '20261227T120000Z-full',
        observations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 120,
            placed: 80,
            held: 5,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 35,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 35 }],
          },
          {
            directory: 'il-county-beta',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 90,
            placed: 55,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 30,
            losses: [{ reason: 'table_header_changed', title: 'Township Supervisor', count: 30 }],
          },
          {
            directory: 'vt-town-list',
            state: 'VT',
            reader: 'vt-town-reader',
            names: 60,
            placed: 30,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 26,
            losses: [{ reason: 'parse_empty', title: 'Selectboard', count: 26 }],
          },
        ],
      },
    });

    // Night 1: 0 work orders (requires 2 consecutive nights).
    expect(night1.workOrders).toHaveLength(0);
    expect(night1.activeStreaks).toEqual({
      'il-county-alpha': 1,
      'il-county-beta': 1,
      'vt-town-list': 1,
    });

    // Night 2: both IL counties fail again on the same shared cause, while VT clears to 0 losses!
    const night2 = evaluateNightlyDirectoryWorkOrders({
      history: night1.updatedHistory,
      tonight: {
        day: '2026-12-28',
        editionId: '20261228T120000Z-full',
        observations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 120,
            placed: 75,
            held: 5,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 40,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 40 }],
          },
          {
            directory: 'il-county-beta',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 90,
            placed: 58,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 28,
            losses: [{ reason: 'table_header_changed', title: 'Township Supervisor', count: 28 }],
          },
          {
            directory: 'vt-town-list',
            state: 'VT',
            reader: 'vt-town-reader',
            names: 60,
            placed: 60,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 0,
            losses: [],
          },
        ],
      },
      replayComparisons: [
        {
          directory: 'il-county-alpha',
          oldParserOnLastGood: 120,
          oldParserOnCurrent: 80,
          newParserOnLastGood: 120,
          newParserOnCurrent: 80,
        },
        {
          directory: 'il-county-beta',
          oldParserOnLastGood: 90,
          oldParserOnCurrent: 62,
          newParserOnLastGood: 90,
          newParserOnCurrent: 62,
        },
      ],
    });

    // ONE repair work order opened for the shared cause covering both IL directories.
    expect(night2.workOrders).toHaveLength(1);
    expect(night2.workOrders[0]).toMatchObject({
      sharedCauseKey: 'county-civic-reader:table_header_changed',
      reader: 'county-civic-reader',
      causeClassification: 'input_changed',
      consecutiveNights: 2,
      directories: ['il-county-alpha', 'il-county-beta'],
      states: ['IL'],
      totalUnexpectedLost: 68,
      requiresHumanReview: true,
      autoApply: false,
    });
    expect(night2.clearedDirectories).toEqual(['vt-town-list']);

    // Night 3: successful zero-count night persists cleanly and clears all prior alarms.
    const night3 = evaluateNightlyDirectoryWorkOrders({
      history: night2.updatedHistory,
      tonight: {
        day: '2026-12-29',
        editionId: '20261229T120000Z-full',
        status: 'ok',
        observations: [],
      },
    });
    expect(night3.updatedHistory.nights).toHaveLength(3);
    expect(night3.updatedHistory.nights[2]).toMatchObject({
      day: '2026-12-29',
      status: 'ok',
      qualifyingDirectories: [],
      unexpectedLostTotal: 0,
    });
    expect(night3.workOrders).toHaveLength(0);
    expect(night3.clearedDirectories).toEqual(['il-county-alpha', 'il-county-beta']);

    // Night 4: if il-county-alpha fails again after the zero-count night, streak starts back at 1 (no immediate 2-night work order).
    const night4 = evaluateNightlyDirectoryWorkOrders({
      history: night3.updatedHistory,
      tonight: {
        day: '2026-12-30',
        editionId: '20261230T120000Z-full',
        observations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 120,
            placed: 85,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 35,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 35 }],
          },
        ],
      },
    });
    expect(night4.activeStreaks['il-county-alpha']).toBe(1);
    expect(night4.workOrders).toHaveLength(0);
  });

  it('triggers an immediate 0-night safety stop for any proven wrong assignment without waiting two nights', () => {
    const evaluation = evaluateNightlyDirectoryWorkOrders({
      history: { nights: [] },
      tonight: {
        day: '2026-12-29',
        editionId: '20261229T120000Z-full',
        observations: [],
      },
      safetySignals: [
        {
          signalId: 'sig-declined-seated',
          reader: 'pa-writein-reader',
          directory: 'pa-dauphin-precincts',
          state: 'PA',
          reason: 'declined_award_seated',
          affectedSeats: 2,
          detectedOn: '2026-12-29',
          evidenceDigest: '0123456789abcdef0123456789abcdef',
        },
      ],
    });

    expect(evaluation.workOrders).toHaveLength(0);
    expect(evaluation.immediateSafetyStops).toHaveLength(1);
    expect(evaluation.immediateSafetyStops[0]).toMatchObject({
      stopId: 'safety-stop:sig-declined-seated',
      reader: 'pa-writein-reader',
      directory: 'pa-dauphin-precincts',
      state: 'PA',
      reason: 'declined_award_seated',
      affectedSeats: 2,
      waitNights: 0,
      immediateStop: true,
      action: 'halt_reader_and_retain_last_good',
      requiresHumanReview: true,
      autoApply: false,
    });
  });

  it('classifies input changes vs code regressions accurately via replay comparison', () => {
    expect(
      classifyMaterialLossCause({
        directory: 'dir-a',
        oldParserOnLastGood: 100,
        oldParserOnCurrent: 40,
        newParserOnLastGood: 100,
        newParserOnCurrent: 40,
      }),
    ).toBe('input_changed');
    expect(
      classifyMaterialLossCause({
        directory: 'dir-b',
        oldParserOnLastGood: 100,
        oldParserOnCurrent: 100,
        newParserOnLastGood: 60,
        newParserOnCurrent: 60,
      }),
    ).toBe('code_regression');
    expect(
      classifyMaterialLossCause({
        directory: 'dir-c',
        oldParserOnLastGood: 100,
        oldParserOnCurrent: 50,
        newParserOnLastGood: 70,
        newParserOnCurrent: 30,
      }),
    ).toBe('both_input_and_code_changed');
  });

  it('builds the Edition Transition Bridge with exact deduplication (5 corroborating sources on 1 seat = 1; 1 person in 2 seats = 2)', () => {
    const bridge = buildEditionTransitionBridge({
      baselineEditionId: '20261228T120000Z-full',
      candidateEditionId: '20261229T120000Z-full',
      loadedEditionId: '20261229T120000Z-full',
      observations: [
        // 5 corroborating sources on 1 single seat -> MUST count ONCE (with 4 corroborating records)!
        {
          seatKey: 'vt:town-alpha:selectboard:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-1',
        },
        {
          seatKey: 'vt:town-alpha:selectboard:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-2',
        },
        {
          seatKey: 'vt:town-alpha:selectboard:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-3',
        },
        {
          seatKey: 'vt:town-alpha:selectboard:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-4',
        },
        {
          seatKey: 'vt:town-alpha:selectboard:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-5',
        },
        // Same person serving in a SECOND distinct seat -> MUST count TWICE across the 2 seats!
        {
          seatKey: 'vt:school-alpha:board:seat-1',
          state: 'VT',
          officeFamily: 'school_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p1',
          sourceId: 'source-school',
        },
        // Third newly named slot in PA.
        {
          seatKey: 'pa:dauphin:precinct-1:judge',
          state: 'PA',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          personId: 'person:p2',
          sourceId: 'pa-dauphin',
        },
        // Distinct transition categories kept strictly separate.
        {
          seatKey: 'il:county-a:trustee:seat-2',
          state: 'IL',
          officeFamily: 'township_board',
          kind: 'lost_name',
          sourceId: 'il-county-alpha',
        },
        {
          seatKey: 'vt:town-alpha:clerk:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'corrected_identity',
          personId: 'person:p3',
          sourceId: 'vt-clerk',
        },
        {
          seatKey: 'vt:town-alpha:treasurer:seat-1',
          state: 'VT',
          officeFamily: 'municipal_board',
          kind: 'verified_replacement',
          personId: 'person:p4',
          sourceId: 'vt-clerk',
        },
        {
          seatKey: 'pa:dauphin:precinct-2:judge',
          state: 'PA',
          officeFamily: 'municipal_board',
          kind: 'confirmed_vacancy',
          sourceId: 'pa-vacancy-notice',
        },
        {
          seatKey: 'il:district-9:board:seat-5',
          state: 'IL',
          officeFamily: 'special_district_board',
          kind: 'added_elective_slot',
          sourceId: 'il-register',
        },
        {
          seatKey: 'il:county-a:dup:seat-9',
          state: 'IL',
          officeFamily: 'township_board',
          kind: 'removed_duplicate',
          sourceId: 'il-dedup',
        },
        {
          seatKey: 'vt:unsized-board:unknown',
          state: 'VT',
          officeFamily: 'special_district_board',
          kind: 'unresolved_capacity',
          sourceId: 'vt-audit',
        },
        {
          seatKey: 'in:2027-primary:mayor:cand-1',
          state: 'IN',
          officeFamily: 'municipal_board',
          kind: 'new_candidate_stage_fact',
          personId: 'person:c1',
          sourceId: 'in-filings',
        },
      ],
      coverageInventory: [
        {
          state: 'VT',
          officeFamily: 'municipal_board',
          totalOffices: 10,
          officesWithNames: 8,
          totalSizedSeats: 40,
          sizedSeatsNamed: 30,
        },
        {
          state: 'VT',
          officeFamily: 'school_board',
          totalOffices: 5,
          officesWithNames: 4,
          totalSizedSeats: 25,
          sizedSeatsNamed: 20,
        },
      ],
    });

    // 5 sources on seat-1 = 1, same person in school seat-1 = +1, PA seat = +1 -> 3 total.
    expect(bridge.newly_named_existing_slots).toBe(3);
    expect(bridge.corroborating_source_records).toBe(4);
    expect(bridge.lost_names).toBe(1);
    expect(bridge.net_name_gain).toBe(2);
    expect(bridge.corrected_identities).toBe(1);
    expect(bridge.verified_replacements).toBe(1);
    expect(bridge.confirmed_vacancies).toBe(1);
    expect(bridge.added_elective_slots).toBe(1);
    expect(bridge.removed_duplicates).toBe(1);
    expect(bridge.unresolved_capacity).toBe(1);
    expect(bridge.new_candidate_stage_facts).toBe(1);
    expect(bridge.completeness_scope).toBe('known_inventory_only');

    const vtSlice = bridge.byState.find((s) => s.key === 'VT');
    expect(vtSlice).toMatchObject({
      newly_named_existing_slots: 2,
      lost_names: 0,
      net_name_gain: 2,
      offices_with_names: 12,
      total_offices: 15,
      sized_seats_named: 50,
      total_sized_seats: 65,
    });
  });

  it('produces one complete zero-PII daily exception report with all required sections', () => {
    const prior = appendNightlyDirectoryHistory(
      { nights: [] },
      buildNightlyDirectoryRecord({
        day: '2026-12-28',
        editionId: '20261228T120000Z-full',
        observations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 100,
            placed: 60,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 40,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 40 }],
          },
        ],
      }),
    );

    const { report } = buildDailyExceptionReport({
      day: '2026-12-29',
      baselineEditionId: '20261228T120000Z-full',
      candidateEditionId: '20261229T120000Z-full',
      loadedEditionId: '20261229T120000Z-full',
      history: prior,
      tonightObservations: [
        {
          directory: 'il-county-alpha',
          state: 'IL',
          reader: 'county-civic-reader',
          names: 100,
          placed: 62,
          held: 0,
          waitingForFirstDay: 0,
          expectedLost: 0,
          unexpectedLost: 38,
          losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 38 }],
        },
      ],
      safetySignals: [
        {
          signalId: 'sig-twin-body',
          reader: 'mi-local-reader',
          directory: 'mi-townships',
          state: 'MI',
          reason: 'twin_body_mismatch',
          affectedSeats: 3,
          detectedOn: '2026-12-29',
          evidenceDigest: 'fedcba9876543210fedcba9876543210',
        },
      ],
      dueSourcesWithoutComparableRead: [
        {
          sourceId: 'fec-f2',
          state: 'US',
          expectedDay: '2026-12-29',
          lastComparableReadOn: '2026-12-27',
          ageDays: 2,
          status: 'failed',
        },
      ],
      unresolvedTimeSensitiveChecks: [
        {
          checkId: 'chk-in-jan6',
          state: 'IN',
          officeFamily: 'municipal_board',
          dueDay: '2027-01-06',
          ageDays: 5,
          reason: 'filing_window_opening',
        },
      ],
      heldDisagreements: [
        {
          state: 'PA',
          officeFamily: 'municipal_board',
          reason: 'duplicate_role_conflict_hold',
          count: 20,
          oldestHeldDay: '2026-12-15',
        },
      ],
      attemptsPendingAcknowledgment: [
        {
          attemptId: 'att-20261229-01',
          state: 'CO',
          lane: 'filings',
          dispatchedAt: '2026-12-29T09:00:00.000Z',
          ageHours: 6.5,
        },
      ],
      transitionObservations: [
        {
          seatKey: 'pa:dauphin:p1:judge',
          state: 'PA',
          officeFamily: 'municipal_board',
          kind: 'newly_named_existing_slot',
          sourceId: 'pa-dauphin',
        },
      ],
      coverageInventory: [
        {
          state: 'PA',
          officeFamily: 'municipal_board',
          totalOffices: 100,
          officesWithNames: 72,
          totalSizedSeats: 300,
          sizedSeatsNamed: 180,
        },
      ],
      candidateEligibleContestsWithCompleteList: 45,
      candidateExplicitEmptyLists: 6,
      ownerDependencies: [
        {
          dependencyId: 'dep-records-mo',
          state: 'MO',
          category: 'public_records_request',
          blockingCount: 14,
          ownerAction: 'Approve consolidated county clerk public roster request',
        },
      ],
    });

    expect(report.editions).toEqual({
      baselineEditionId: '20261228T120000Z-full',
      candidateEditionId: '20261229T120000Z-full',
      loadedEditionId: '20261229T120000Z-full',
    });
    expect(report.immediateSafetyStops).toHaveLength(1);
    expect(report.repairWorkOrders).toHaveLength(1);
    expect(report.dueSourcesWithoutComparableRead).toHaveLength(1);
    expect(report.oldestUnresolvedTimeSensitiveChecks).toHaveLength(1);
    expect(report.unexpectedLossesByReader).toHaveLength(1);
    expect(report.heldDisagreements).toHaveLength(1);
    expect(report.attemptsPendingAcknowledgment).toHaveLength(1);
    expect(report.ownerDependencies).toHaveLength(1);
    expect(report.coverageHeadline).toMatchObject({
      offices_with_names: 72,
      total_offices: 100,
      sized_seats_named: 180,
      total_sized_seats: 300,
      sized_seat_named_fraction: 0.6,
      candidate_eligible_contests_with_complete_list: 45,
      candidate_explicit_empty_lists: 6,
      completeness_scope: 'known_inventory_only',
    });

    const md = renderDailyExceptionReportMarkdown(report).join('\n');
    expect(md).toContain('### Daily exception report (2026-12-29)');
    expect(md).toContain('#### Immediate safety stops (0-night wait)');
    expect(md).toContain('#### Two-night shared-cause directory work orders');
    expect(md).toContain('#### Due sources without comparable read');
    expect(md).toContain('#### Oldest unresolved time-sensitive checks');
    expect(md).toContain('#### Unexpected losses by reader');
    expect(md).toContain('#### Held disagreements');
    expect(md).toContain('#### Attempts pending acknowledgment');
    expect(md).toContain('#### Net changes by state');
    expect(md).toContain('#### Net changes by office family');
    expect(md).toContain('#### Owner dependencies');
    expect(containsContactPii(md)).toBe(false);
    expect(containsContactPii(JSON.stringify(report))).toBe(false);
  });

  it('rejects owner dependency text that accidentally contains personal contact PII', () => {
    expect(() =>
      buildDailyExceptionReport({
        day: '2026-12-29',
        baselineEditionId: '20261228T120000Z-full',
        candidateEditionId: '20261229T120000Z-full',
        tonightObservations: [],
        safetySignals: [],
        replayComparisons: [],
        dueSourcesWithoutComparableRead: [],
        unresolvedTimeSensitiveChecks: [],
        heldDisagreements: [],
        attemptsPendingAcknowledgment: [],
        transitionObservations: [],
        coverageInventory: [],
        candidateEligibleContestsWithCompleteList: 0,
        candidateExplicitEmptyLists: 0,
        ownerDependencies: [
          {
            dependencyId: 'dep-bad',
            state: 'VT',
            category: 'owner_supplied_copy',
            blockingCount: 1,
            ownerAction: 'Contact clerk at 555-0199 or 123 Main St',
          },
        ],
      }),
    ).toThrow(/prohibited contact data/u);
  });

  it('includes zero-PII boardPageAlarms and staleOrWrongScopeForms sections in report and Markdown', () => {
    const { report } = buildDailyExceptionReport({
      day: '2027-01-15',
      baselineEditionId: '20270114T120000Z-full',
      candidateEditionId: '20270115T120000Z-full',
      boardPageAlarms: [
        {
          alarmId: 'bpa:WI:census:550101:stale_after_45_days',
          state: 'WI',
          unitKey: 'census:550101',
          officeTypeId: 'city-council',
          kind: 'stale_after_45_days',
          detectedOn: '2027-01-15',
          seatChangeDay: '2026-12-01',
          lastCheckedOn: '2027-01-15',
        },
        {
          alarmId: 'bpa:MI:census:260101:half_names_gone',
          state: 'MI',
          unitKey: 'census:260101',
          officeTypeId: 'school-board',
          kind: 'half_names_gone',
          detectedOn: '2027-01-15',
          oldNameCount: 6,
          newNameCount: 2,
          removedNameCount: 4,
        },
      ],
      staleOrWrongScopeForms: [
        {
          state: 'WI',
          formId: 'wi-el-169',
          title: '2026 Nonpartisan Nomination Paper',
          reason: 'stale_edition',
          detectedYear: 2026,
          nextElectionYear: 2027,
          listPageUrl: 'https://elections.example.gov/forms',
        },
        {
          state: 'GA',
          formId: 'ga-qualifying',
          title: 'Fulton County Qualifying Form',
          reason: 'foreign_county',
          detectedYear: 2020,
          nextElectionYear: 2027,
          listPageUrl: null,
        },
      ],
    });

    expect(report.boardPageAlarms).toHaveLength(2);
    expect(report.staleOrWrongScopeForms).toHaveLength(2);
    const md = renderDailyExceptionReportMarkdown(report).join('\n');
    expect(md).toContain('#### Board-page alarms');
    expect(md).toContain('stale_after_45_days');
    expect(md).toContain('half_names_gone');
    expect(md).toContain('#### Stale or wrong-scope filing forms');
    expect(md).toContain(
      '| WI | wi-el-169 | 2026 Nonpartisan Nomination Paper | stale_edition | 2026 | 2027 |',
    );
    expect(containsContactPii(md)).toBe(false);
    expect(containsContactPii(JSON.stringify(report))).toBe(false);
  });
});
