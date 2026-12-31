import { describe, expect, it } from 'vitest';
import {
  MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS,
  MA_CR94_CITY_SPLIT_SPECS,
  MA_DIRECT_MAYOR_ROUTES,
  MA_EXISTING_MAYOR_TEMPLATES,
  auditWalthamContestTotals,
  diffMaCandidateEditions,
  evaluateMaMayorRoute,
  normalizeMaClerkPaperRow,
  partitionMaMunicipalOfficials,
  planMaCouncilSplitMigration,
  reconcileMaOcpfCouncilRoles,
} from './ma-city-office-routing.ts';
import type { MaOcpfRoleEntry } from './ma-city-office-routing.ts';

describe('MA direct mayoral routing (CR-93) and split city offices / Framingham trustees (CR-94)', () => {
  it('validates 42 direct mayoral routes, 3 existing templates, 2 council-chosen exclusions, and Gardner purpose divergence', () => {
    expect(Object.keys(MA_DIRECT_MAYOR_ROUTES)).toHaveLength(42);
    expect(MA_EXISTING_MAYOR_TEMPLATES.size).toBe(3);
    expect(MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS.size).toBe(2);

    // Zero overlap between the three mutually exclusive groups
    for (const key of Object.keys(MA_DIRECT_MAYOR_ROUTES)) {
      expect(MA_EXISTING_MAYOR_TEMPLATES.has(key)).toBe(false);
      expect(MA_COUNCIL_CHOSEN_MAYOR_EXCLUSIONS.has(key)).toBe(false);
    }

    // Cambridge & Lowell excluded as council-chosen mayors
    const cambridge = evaluateMaMayorRoute({
      unitKey: 'census:166448',
      city: 'Cambridge',
      cityCode: 49,
      heldCode: 4049,
      hasDirectElectionStudyProof: false,
      hasOfficeHeldRecord: true,
      activeFinanceRole: 'City Councilor',
      activeFinanceDistrict: 'Cambridge',
    });
    expect(cambridge.disposition).toBe('council_chosen_exclude');

    const lowell = evaluateMaMayorRoute({
      unitKey: 'census:166449',
      city: 'Lowell',
      cityCode: 160,
      heldCode: 4160,
      hasDirectElectionStudyProof: false,
      hasOfficeHeldRecord: true,
      activeFinanceRole: 'City Councilor',
      activeFinanceDistrict: 'Lowell',
    });
    expect(lowell.disposition).toBe('council_chosen_exclude');

    // Gardner mayor changed finance purpose to House 2nd Worcester -> preserve municipal mayor
    const gardner = evaluateMaMayorRoute({
      unitKey: 'census:166456',
      city: 'Gardner',
      cityCode: 103,
      heldCode: 4103,
      hasDirectElectionStudyProof: true,
      hasOfficeHeldRecord: true,
      activeFinanceRole: 'House',
      activeFinanceDistrict: '2nd Worcester',
      nameMatchKind: 'exact',
    });
    expect(gardner.disposition).toBe('add_route');
    expect(gardner.heldCodeConsistent).toBe(true);
    expect(gardner.purposeDivergesFromHeldMayor).toBe(true);
    expect(gardner.preserveSittingMayor).toBe(true);
    expect(gardner.promotesSeatedMayorFromFinanceAccount).toBe(false);

    // Trap guard: finance account alone without election study NEVER creates a route or seated mayor
    const financeOnly = evaluateMaMayorRoute({
      unitKey: 'census:106075',
      city: 'Chelsea',
      cityCode: 57,
      heldCode: null,
      hasDirectElectionStudyProof: false,
      hasOfficeHeldRecord: false,
      activeFinanceRole: 'Mayoral',
      activeFinanceDistrict: 'Chelsea',
    });
    expect(financeOnly.disposition).toBe('hold_insufficient_proof');
    expect(financeOnly.promotesSeatedMayorFromFinanceAccount).toBe(false);
  });

  it('separates all 14 conflicting council finance destinations without creating 3 extra seats for linked mayors', () => {
    const entries: MaOcpfRoleEntry[] = [
      // 183 aligned direct councilors
      ...Array.from({ length: 183 }, (_, idx) => ({
        cpfId: `CPF-A-${String(idx)}`,
        city: 'Framingham',
        unitKey: 'census:106133',
        heldOffice: 'City Councilor' as const,
        activeCampaignOffice: 'City Councilor',
        activeCampaignDistrict: 'Framingham',
      })),
      // 14 conflicting destinations: 8 House, 4 Senate, 1 Mayoral, 1 Governor's Council
      ...Array.from({ length: 8 }, (_, idx) => ({
        cpfId: `CPF-H-${String(idx)}`,
        city: 'Boston',
        unitKey: 'census:128108',
        heldOffice: 'City Councilor' as const,
        activeCampaignOffice: 'House',
        activeCampaignDistrict: `District ${String(idx + 1)}`,
      })),
      ...Array.from({ length: 4 }, (_, idx) => ({
        cpfId: `CPF-S-${String(idx)}`,
        city: 'Springfield',
        unitKey: 'census:106061',
        heldOffice: 'City Councilor' as const,
        activeCampaignOffice: 'Senate',
        activeCampaignDistrict: `Senate ${String(idx + 1)}`,
      })),
      {
        cpfId: 'CPF-M-1',
        city: 'Lawrence',
        unitKey: 'census:128103',
        heldOffice: 'City Councilor',
        activeCampaignOffice: 'Mayoral',
        activeCampaignDistrict: 'Lawrence',
      },
      {
        cpfId: 'CPF-G-1',
        city: 'Malden',
        unitKey: 'census:166450',
        heldOffice: 'City Councilor',
        activeCampaignOffice: "Governor's Council",
        activeCampaignDistrict: 'District 6',
      },
      // 3 linked mayors (Cambridge, Lowell, Worcester) reusing council seats
      {
        cpfId: 'CPF-LINK-1',
        city: 'Cambridge',
        unitKey: 'census:166448',
        heldOffice: 'Mayoral',
        linkedCouncilMayor: true,
        activeCampaignOffice: 'City Councilor',
        activeCampaignDistrict: 'Cambridge',
      },
      {
        cpfId: 'CPF-LINK-2',
        city: 'Lowell',
        unitKey: 'census:166449',
        heldOffice: 'Mayoral',
        linkedCouncilMayor: true,
        activeCampaignOffice: 'City Councilor',
        activeCampaignDistrict: 'Lowell',
      },
      {
        cpfId: 'CPF-LINK-3',
        city: 'Worcester',
        unitKey: 'census:106079',
        heldOffice: 'Mayoral',
        linkedCouncilMayor: true,
        activeCampaignOffice: 'Mayoral',
        activeCampaignDistrict: 'Worcester',
      },
    ];

    const reconciled = reconcileMaOcpfCouncilRoles(entries);
    expect(reconciled.totalCouncilIdentities).toBe(200);
    expect(reconciled.directCouncilorCount).toBe(197);
    expect(reconciled.linkedMayorCount).toBe(3);
    expect(reconciled.extraCouncilSeatsCreated).toBe(0);
    expect(reconciled.conflictingDestinations).toHaveLength(14);
    expect(new Set(reconciled.conflictingDestinations.map((c) => c.preserveSittingRole))).toEqual(
      new Set([true]),
    );
    expect(
      reconciled.conflictingDestinations.filter((c) => c.destinationCategory === 'House'),
    ).toHaveLength(8);
    expect(
      reconciled.conflictingDestinations.filter((c) => c.destinationCategory === 'Senate'),
    ).toHaveLength(4);
    expect(
      reconciled.conflictingDestinations.filter((c) => c.destinationCategory === 'Mayoral'),
    ).toHaveLength(1);
    expect(
      reconciled.conflictingDestinations.filter(
        (c) => c.destinationCategory === 'Governors Council',
      ),
    ).toHaveLength(1);
  });

  it('plans atomic council splits for all 5 CR-94 cities plus 17 Framingham trustee positions without double counting', () => {
    const plans = MA_CR94_CITY_SPLIT_SPECS.map(planMaCouncilSplitMigration);
    expect(plans).toHaveLength(5);
    expect(plans.every((p) => p.matchesExpectedTotal)).toBe(true);
    expect(new Set(plans.map((p) => p.legacyParentRetainedForReview))).toEqual(new Set([true]));
    expect(new Set(plans.map((p) => p.preventsDoubleCounting))).toEqual(new Set([true]));

    // Haverhill 11 + Lawrence 9 + Malden 11 + Waltham 15 = 46 (matching midsize-cities.yaml)
    const midsizeTotal = plans
      .filter((p) => p.city !== 'Framingham')
      .reduce((sum, p) => sum + p.splitTotalSeats, 0);
    expect(midsizeTotal).toBe(46);

    const framingham = plans.find((p) => p.city === 'Framingham');
    expect(framingham?.splitTotalSeats).toBe(11);
    expect(framingham?.addedTrusteeSeats).toBe(17);
  });

  it('enforces Fitchburg/Framingham/Haverhill paper-stage guards, Lawrence diff, Weymouth ex-officio deduplication, and Waltham 2025 school quarantine', () => {
    // Framingham malformed return year "205" rejected without discarding certification
    const framinghamPaper = normalizeMaClerkPaperRow({
      candidateName: 'Morgan Reid',
      office: 'Mayor',
      issuedDate: '2025-05-01',
      returnedDateRaw: '205-07-15',
      certified: true,
      withdrawn: false,
      failedRequirements: false,
    });
    expect(framinghamPaper.stage).toBe('certified');
    expect(framinghamPaper.malformedReturnDateRejected).toBe(true);
    expect(framinghamPaper.returnedDateIso).toBeNull();

    // Fitchburg failed requirements kept separate from certified
    const fitchburgFailed = normalizeMaClerkPaperRow({
      candidateName: 'Avery Stone',
      office: 'Mayor',
      issuedDate: '2025-02-04',
      returnedDateRaw: '2025-07-22',
      certified: false,
      withdrawn: false,
      failedRequirements: true,
    });
    expect(fitchburgFailed.stage).toBe('failed_requirements');

    // Haverhill final-only recovered without fabricating a paper date
    const haverhillFinal = normalizeMaClerkPaperRow({
      candidateName: 'Riley Quinn',
      office: 'City Council, Ward 3',
      issuedDate: null,
      returnedDateRaw: null,
      certified: false,
      withdrawn: false,
      failedRequirements: false,
      appearsInFinalOnly: true,
    });
    expect(haverhillFinal.stage).toBe('final_only_recovered');
    expect(haverhillFinal.fabricatedPaperDate).toBe(false);

    // Lawrence Aug 13 (31) -> Sep 22 (27) holds 4 disappearing rows without guessing withdrawal vs preliminary
    const aug13 = Array.from({ length: 31 }, (_, i) => ({
      city: 'Lawrence',
      role: i < 3 ? 'City Council' : 'City Council',
      seat: i < 3 ? 'District A' : i === 3 ? 'At Large' : `Seat ${String(i)}`,
      candidateName: `Candidate ${String(i + 1)}`,
    }));
    const sep22 = aug13.slice(4);
    const diff = diffMaCandidateEditions(aug13, sep22);
    expect(diff.retained).toHaveLength(27);
    expect(diff.absentHeld).toHaveLength(4);
    expect(new Set(diff.absentHeld.map((a) => a.reason))).toEqual(
      new Set(['unconfirmed_absence_hold']),
    );

    // Weymouth ex-officio mayor on school committee: 18 distinct elected people, zero extra school seat
    const weymouth = partitionMaMunicipalOfficials([
      { personName: 'Morgan Reid', body: 'mayor', selection: 'elected' },
      { personName: 'Morgan Reid', body: 'school', selection: 'ex_officio' },
      ...Array.from({ length: 11 }, (_, i) => ({
        personName: `Council Person ${String(i + 1)}`,
        body: 'council' as const,
        selection: 'elected' as const,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        personName: `School Person ${String(i + 1)}`,
        body: 'school' as const,
        selection: 'elected' as const,
      })),
    ]);
    expect(weymouth.distinctElectedPeopleCount).toBe(18);
    expect(weymouth.exOfficioLinks).toHaveLength(1);
    expect(weymouth.electedMunicipal.filter((r) => r.body === 'school')).toHaveLength(6);

    // Lawrence school override: 3 elected at-large observed, 3 appointed + mayoral chair excluded, regional separate
    const lawrenceSchool = partitionMaMunicipalOfficials([
      { personName: 'Morgan Reid', body: 'school', selection: 'elected' },
      { personName: 'Avery Stone', body: 'school', selection: 'elected' },
      { personName: 'Riley Quinn', body: 'school', selection: 'elected' },
      { personName: 'Jordan Pike', body: 'school', selection: 'appointed' },
      { personName: 'Casey Brooks', body: 'school', selection: 'appointed' },
      { personName: 'Taylor Shaw', body: 'school', selection: 'appointed' },
      { personName: 'Devon Park', body: 'school', selection: 'ex_officio' },
      { personName: 'Sawyer Bell', body: 'regional_school', selection: 'elected' },
    ]);
    expect(lawrenceSchool.electedMunicipal).toHaveLength(3);
    expect(lawrenceSchool.excludedAppointed).toHaveLength(3);
    expect(lawrenceSchool.exOfficioLinks).toHaveLength(1);
    expect(lawrenceSchool.separateRegionalSchool).toHaveLength(1);

    // Waltham 2025 school arithmetic quarantine (15,814 + 42 + 6,671 = 22,527 != 7,513 * 3 = 22,539)
    const walthamSchool = auditWalthamContestTotals({
      year: 2025,
      contestTitle: 'School Committee',
      openings: 3,
      totalBallots: 7513,
      namedVoteTotal: 15814,
      printedWriteIns: 42,
      printedBlanks: 6671,
      precinctWriteInsSum: 30,
      precinctBlanksSum: 6695,
    });
    expect(walthamSchool.reconciled).toBe(false);
    expect(walthamSchool.quarantined).toBe(true);
    expect(walthamSchool.silentlyRepaired).toBe(false);
    expect(walthamSchool.printedSum).toBe(22527);
    expect(walthamSchool.expectedTotal).toBe(22539);
    expect(walthamSchool.discrepancies).toHaveLength(3);

    // Clean Waltham council contest reconciles cleanly
    const walthamCouncil = auditWalthamContestTotals({
      year: 2025,
      contestTitle: 'City Council, Ward 1',
      openings: 1,
      totalBallots: 900,
      namedVoteTotal: 850,
      printedWriteIns: 5,
      printedBlanks: 45,
      precinctWriteInsSum: 5,
      precinctBlanksSum: 45,
    });
    expect(walthamCouncil.reconciled).toBe(true);
    expect(walthamCouncil.quarantined).toBe(false);
  });
});
