import { describe, expect, it } from 'vitest';
import {
  DISSOLUTION_REGISTER_STATES,
  MIN_GHOST_GROUP_PLACES,
  classifyCountyUncontestedBehavior,
  detectEndedPlaces,
  detectGhostOffices,
  detectMissingOffices,
  formatGhostOfficeAuditReport,
  runGhostOfficeAudit,
} from './ghost-offices.ts';
import type {
  AuditOffice,
  AuditUnit,
  CertifiedBallotContest,
  StateRegisterRecord,
} from './ghost-offices.ts';

function buildFullBallotTownships(
  state: string,
  county: string,
  count: number,
  options?: {
    readonly includeUncontested?: boolean;
    readonly omitAssessorFromBallot?: boolean;
    readonly assessorHasSecondaryProof?: boolean;
  },
): {
  readonly units: AuditUnit[];
  readonly offices: AuditOffice[];
  readonly contests: CertifiedBallotContest[];
} {
  const units: AuditUnit[] = [];
  const offices: AuditOffice[] = [];
  const contests: CertifiedBallotContest[] = [];
  const includeUncontested = options?.includeUncontested ?? true;

  for (let i = 1; i <= count; i += 1) {
    const unitKey = `census:${state.toLowerCase()}-${String(i).padStart(3, '0')}`;
    const name = `Sample Township ${String(i)}`;
    units.push({
      key: unitKey,
      state,
      kind: 'township',
      name,
      county,
      stateId: `${state}-${String(i).padStart(4, '0')}`,
      active: true,
      fullBallotRead: true,
    });

    const supSlug = `${state.toLowerCase()}-sample-${String(i)}-supervisor`;
    const assessorSlug = `${state.toLowerCase()}-sample-${String(i)}-assessor`;

    offices.push(
      {
        slug: supSlug,
        unitKey,
        state,
        officeTypeId: 'township-board',
        title: `${name} Supervisor`,
        active: true,
        selectionMethod: 'elected',
      },
      {
        slug: assessorSlug,
        unitKey,
        state,
        officeTypeId: 'township-officer',
        title: `${name} Assessor`,
        active: true,
        selectionMethod: 'elected',
        ...(options?.assessorHasSecondaryProof
          ? {
              secondaryProof: {
                kind: 'statute' as const,
                citation: '35 ILCS 200/2-5 (multi-township assessor district under 1,000)',
                sourceUrl: 'https://example.invalid/statutes/assessor',
                statewide: true,
              },
            }
          : {}),
      },
    );

    for (const electionDate of ['2023-04-04', '2025-04-01']) {
      contests.push({
        state,
        county,
        unitKey,
        electionDate,
        contestName: `${name} Supervisor`,
        officeSlug: supSlug,
        officeTypeId: 'township-board',
        candidateCount: includeUncontested && i % 3 === 0 ? 1 : 2,
        certified: true,
        isBallotMeasure: false,
      });

      if (!options?.omitAssessorFromBallot) {
        contests.push({
          state,
          county,
          unitKey,
          electionDate,
          contestName: `${name} Assessor`,
          officeSlug: assessorSlug,
          officeTypeId: 'township-officer',
          candidateCount: includeUncontested ? 1 : 2,
          certified: true,
          isBallotMeasure: false,
        });
      }
    }
  }

  return { units, offices, contests };
}

describe('monthly ghost, ended-place, and missing-office audit', () => {
  it('detects ghost offices only in groups >= 30 places across 2 consecutive missed votes, validates county uncontested printing, and never ends on missing race alone', () => {
    // 1. Group below 30 full-ballot places is skipped.
    const small = buildFullBallotTownships('OH', 'Small County', MIN_GHOST_GROUP_PLACES - 1, {
      includeUncontested: true,
      omitAssessorFromBallot: true,
      assessorHasSecondaryProof: true,
    });
    expect(detectGhostOffices(small.units, small.offices, small.contests).findings).toHaveLength(0);

    // 2. County that prints uncontested races: 2 consecutive missed votes WITHOUT secondary proof -> HOLD (never propose_end).
    const holdGroup = buildFullBallotTownships('IL', 'Cedar County', 30, {
      includeUncontested: true,
      omitAssessorFromBallot: true,
      assessorHasSecondaryProof: false,
    });
    const holdRes = detectGhostOffices(holdGroup.units, holdGroup.offices, holdGroup.contests);
    expect(holdRes.findings).toHaveLength(30);
    expect(holdRes.findings.every((f) => f.decision === 'hold')).toBe(true);
    expect(holdRes.findings.every((f) => f.reason === 'missing_race_alone_hold')).toBe(true);
    expect(holdRes.findings.every((f) => f.countyBehavior === 'prints_uncontested')).toBe(true);

    // 3. County that prints uncontested races + secondary statutory proof -> PROPOSE_END.
    const proveGroup = buildFullBallotTownships('IL', 'Prairie County', 30, {
      includeUncontested: true,
      omitAssessorFromBallot: true,
      assessorHasSecondaryProof: true,
    });
    const proveRes = detectGhostOffices(proveGroup.units, proveGroup.offices, proveGroup.contests);
    expect(proveRes.findings).toHaveLength(30);
    expect(proveRes.findings.every((f) => f.decision === 'propose_end')).toBe(true);
    expect(
      proveRes.findings.every((f) => f.reason === 'two_missed_votes_with_secondary_proof'),
    ).toBe(true);

    // 4. County that OMITS uncontested / zero-candidate races (like Ohio counties that omit races nobody entered):
    //    even with local non-statewide proof, held as county_omits_uncontested_hold!
    const ohOmits = buildFullBallotTownships('OH', 'Silent Ballot County', 30, {
      includeUncontested: false,
      omitAssessorFromBallot: true,
      assessorHasSecondaryProof: false,
    });
    const ohWithLocalProof: AuditOffice[] = ohOmits.offices.map((o) =>
      o.title.includes('Assessor')
        ? {
            ...o,
            secondaryProof: {
              kind: 'official_notice',
              citation: 'County board summary',
              statewide: false,
            },
          }
        : o,
    );
    const profiles = classifyCountyUncontestedBehavior(ohOmits.contests);
    expect(profiles[0]?.behavior).toBe('omits_uncontested');
    const ohRes = detectGhostOffices(ohOmits.units, ohWithLocalProof, ohOmits.contests);
    expect(ohRes.findings).toHaveLength(30);
    expect(ohRes.findings.every((f) => f.decision === 'hold')).toBe(true);
    expect(ohRes.findings.every((f) => f.reason === 'county_omits_uncontested_hold')).toBe(true);
  });

  it('never flags council-chosen mayors as ghost offices or missing elected offices', () => {
    const base = buildFullBallotTownships('WI', 'Oak County', 30, {
      includeUncontested: true,
      omitAssessorFromBallot: false,
    });
    const cityUnit: AuditUnit = {
      key: 'census:wi-city-001',
      state: 'WI',
      kind: 'township',
      name: 'Council Mayor Town',
      county: 'Oak County',
      active: true,
      fullBallotRead: true,
    };
    const appointedMayor: AuditOffice = {
      slug: 'wi-council-mayor-town-mayor',
      unitKey: cityUnit.key,
      state: 'WI',
      officeTypeId: 'mayor',
      title: 'Council Mayor Town Mayor',
      active: true,
      selectionMethod: 'council_appointed',
    };
    const siblingContests: CertifiedBallotContest[] = [
      {
        state: 'WI',
        county: 'Oak County',
        unitKey: cityUnit.key,
        electionDate: '2024-04-02',
        contestName: 'Council Mayor Town Council',
        officeSlug: null,
        officeTypeId: 'city-council',
        candidateCount: 2,
        certified: true,
        isBallotMeasure: false,
      },
      {
        state: 'WI',
        county: 'Oak County',
        unitKey: cityUnit.key,
        electionDate: '2026-04-07',
        contestName: 'Council Mayor Town Council',
        officeSlug: null,
        officeTypeId: 'city-council',
        candidateCount: 2,
        certified: true,
        isBallotMeasure: false,
      },
      // Even if a ceremonial/council-chosen mayor title appears, it is never flagged as a missing elected mayor.
      {
        state: 'WI',
        county: 'Oak County',
        unitKey: cityUnit.key,
        electionDate: '2026-04-07',
        contestName: 'Council Mayor Town Mayor',
        officeSlug: null,
        officeTypeId: 'mayor',
        candidateCount: 1,
        certified: true,
        isBallotMeasure: false,
      },
    ];

    const ghosts = detectGhostOffices(
      [...base.units, cityUnit],
      [...base.offices, appointedMayor],
      [...base.contests, ...siblingContests],
    );
    expect(ghosts.findings.some((f) => f.officeSlug === appointedMayor.slug)).toBe(false);

    const missing = detectMissingOffices([cityUnit], [appointedMayor], siblingContests);
    expect(missing.findings.some((f) => f.titleClass === 'mayor')).toBe(false);
    expect(missing.findings.some((f) => f.titleClass === 'board-or-council')).toBe(true);
  });

  it('compares active units against the 8 state dissolution registers by state ID then name+county, routing missing/inactive units to human review', () => {
    expect([...DISSOLUTION_REGISTER_STATES]).toEqual([
      'CO',
      'IL',
      'KS',
      'MO',
      'NY',
      'ND',
      'SD',
      'WY',
    ]);

    const units: AuditUnit[] = [
      // Matched by state ID, dissolved with explicit date -> propose_end
      {
        key: 'census:100001',
        state: 'CO',
        kind: 'special_district',
        name: 'Meadow Creek Water District',
        county: 'Boulder County',
        stateId: 'CO-LG-4410',
        active: true,
        fullBallotRead: false,
      },
      // Matched by name + county, dissolved WITHOUT a date -> human_review
      {
        key: 'census:100002',
        state: 'NY',
        kind: 'village',
        name: 'Pine Hollow village',
        county: 'Otsego County',
        stateId: null,
        active: true,
        fullBallotRead: false,
      },
      // Matched as inactive/asleep -> human_review (never auto-propose end)
      {
        key: 'census:100003',
        state: 'KS',
        kind: 'special_district',
        name: 'Sunflower Cemetery District 4',
        county: 'Reno County',
        stateId: 'KS-991',
        active: true,
        fullBallotRead: false,
      },
      // Missing from one register (like a zero-levy Missouri road district that still files reports) -> human_review, NEVER propose_end!
      {
        key: 'census:100004',
        state: 'MO',
        kind: 'special_district',
        name: 'Lakeview Special Road District',
        county: 'Camden County',
        stateId: null,
        active: true,
        fullBallotRead: false,
      },
      // Active in register -> alive (excluded from endedPlaces)
      {
        key: 'census:100005',
        state: 'WY',
        kind: 'special_district',
        name: 'High Plains Fire District',
        county: 'Laramie County',
        stateId: 'WY-201',
        active: true,
        fullBallotRead: false,
      },
    ];

    const registers: StateRegisterRecord[] = [
      {
        state: 'CO',
        stateId: 'CO-LG-4410',
        name: 'Meadow Creek Water Dist',
        county: 'Boulder',
        status: 'dissolved',
        dissolvedOn: '2025-07-01',
        registerSource: 'Colorado DOLA Active/Inactive Local Governments',
        evidenceUrl: 'https://example.invalid/co/dissolved/4410',
      },
      {
        state: 'NY',
        stateId: null,
        name: 'Village of Pine Hollow',
        county: 'Otsego',
        status: 'dissolved',
        dissolvedOn: null,
        registerSource: 'NY DOS Dissolution Register',
      },
      {
        state: 'KS',
        stateId: 'KS-991',
        name: 'Sunflower Cemetery District 4',
        county: 'Reno',
        status: 'inactive',
        registerSource: 'Kansas Municipal Directory',
      },
      {
        state: 'MO',
        stateId: 'MO-001',
        name: 'Other Road District',
        county: 'Camden',
        status: 'active',
        registerSource: 'Missouri State Tax Commission Levy Register',
      },
      {
        state: 'WY',
        stateId: 'WY-201',
        name: 'High Plains Fire District',
        county: 'Laramie',
        status: 'active',
        registerSource: 'Wyoming Department of Revenue Special Districts',
      },
    ];

    const ended = detectEndedPlaces(units, registers);
    expect(ended).toHaveLength(4);

    const co = ended.find((e) => e.unitKey === 'census:100001');
    expect(co).toMatchObject({
      matchMethod: 'state_id',
      registerStatus: 'dissolved',
      dissolvedOn: '2025-07-01',
      decision: 'propose_end',
      reason: 'register_dissolved_with_date',
    });

    const ny = ended.find((e) => e.unitKey === 'census:100002');
    expect(ny).toMatchObject({
      matchMethod: 'name_and_county',
      registerStatus: 'dissolved',
      dissolvedOn: null,
      decision: 'human_review',
      reason: 'register_dissolved_without_date',
    });

    const ks = ended.find((e) => e.unitKey === 'census:100003');
    expect(ks).toMatchObject({
      matchMethod: 'state_id',
      registerStatus: 'inactive',
      decision: 'human_review',
      reason: 'register_inactive_or_asleep',
    });

    const mo = ended.find((e) => e.unitKey === 'census:100004');
    expect(mo).toMatchObject({
      matchMethod: 'unmatched',
      registerStatus: 'missing',
      decision: 'human_review',
      reason: 'missing_from_register',
    });
  });

  it('surfaces high-frequency missing office classes (such as Illinois township assessors) automatically and formats a read-only report', () => {
    const units: AuditUnit[] = [];
    const offices: AuditOffice[] = [];
    const contests: CertifiedBallotContest[] = [];

    for (let i = 1; i <= 12; i += 1) {
      const unitKey = `census:il-twp-${String(i).padStart(3, '0')}`;
      const name = `Prairie Township ${String(i)}`;
      units.push({
        key: unitKey,
        state: 'IL',
        kind: 'township',
        name,
        county: 'Sangamon County',
        active: true,
        fullBallotRead: true,
      });
      // Only Supervisor exists in our model; Assessor is missing!
      offices.push({
        slug: `il-prairie-${String(i)}-supervisor`,
        unitKey,
        state: 'IL',
        officeTypeId: 'township-board',
        title: `${name} Supervisor`,
        active: true,
        selectionMethod: 'elected',
      });
      contests.push(
        {
          state: 'IL',
          county: 'Sangamon County',
          unitKey,
          electionDate: '2025-04-01',
          contestName: `${name} Supervisor`,
          officeSlug: `il-prairie-${String(i)}-supervisor`,
          officeTypeId: 'township-board',
          candidateCount: 2,
          certified: true,
          isBallotMeasure: false,
        },
        {
          state: 'IL',
          county: 'Sangamon County',
          unitKey,
          electionDate: '2025-04-01',
          contestName: `${name} Township Assessor`,
          officeSlug: null,
          officeTypeId: null,
          candidateCount: 1,
          certified: true,
          isBallotMeasure: false,
        },
        // Ballot measure must be ignored.
        {
          state: 'IL',
          county: 'Sangamon County',
          unitKey,
          electionDate: '2025-04-01',
          contestName: 'Proposition to Increase Road Tax Levy',
          officeSlug: null,
          officeTypeId: null,
          candidateCount: 0,
          certified: true,
          isBallotMeasure: false,
        },
      );
    }

    const report = runGhostOfficeAudit({
      auditedOn: '2026-12-29',
      units,
      offices,
      contests,
      registerRecords: [],
    });

    expect(report.automaticChangesApplied).toBe(0);
    expect(report.summary.missingOffices).toBe(12);
    expect(report.missingByClass[0]).toMatchObject({
      state: 'IL',
      officeTypeId: 'township-officer',
      titleClass: 'assessor',
      unitCount: 12,
    });

    const formatted = formatGhostOfficeAuditReport(report).join('\n');
    expect(formatted).toContain('read-only (automatic changes applied: 0)');
    expect(formatted).toContain('1. Ghost Offices:');
    expect(formatted).toContain('2. Ended Places:');
    expect(formatted).toContain('3. Missing Offices (Top Classes):');
    expect(formatted).toContain('IL township-officer/assessor: 12 places');
  });
});
