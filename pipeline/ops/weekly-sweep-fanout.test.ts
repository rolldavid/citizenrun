import { describe, expect, it, vi } from 'vitest';
import {
  executeWeeklySweepFanOut,
  inferSweepOfficeFamily,
  ingestSweepAddressRows,
  normalizeSweepFetchUrl,
  parseKnownSweepAddressesCsv,
  parseNewSweepAddressesCsv,
  parseSweepStateCell,
  planWeeklySweepShard,
  recoverSweepScopeLeads,
  shardIndexForFetchUrl,
} from './weekly-sweep-fanout.ts';
import type { SweepFetchResponse, SweepScopeLink } from './weekly-sweep-fanout.ts';

describe('weekly sweep address recovery and shared-URL fan-out', () => {
  it('normalizes fetch URLs by lowercasing scheme/host, supplying root slash, and preserving path case and query', () => {
    expect(normalizeSweepFetchUrl('HTTPS://Example.Invalid')).toBe('https://example.invalid/');
    expect(normalizeSweepFetchUrl('HTTP://Town.Example.Invalid:80')).toBe(
      'http://town.example.invalid/',
    );
    expect(
      normalizeSweepFetchUrl(
        'HTTPS://District.Example.Invalid:443/Board/Members?Ward=2A&Term=2027#roster',
      ),
    ).toBe('https://district.example.invalid/Board/Members?Ward=2A&Term=2027');
    // Distinct path case and query parameters produce distinct normalized fetch URLs.
    expect(normalizeSweepFetchUrl('https://example.invalid/Board/Roster?id=1')).not.toBe(
      normalizeSweepFetchUrl('https://example.invalid/board/roster?id=1'),
    );
    expect(normalizeSweepFetchUrl('https://example.invalid/Roster?board=North')).not.toBe(
      normalizeSweepFetchUrl('https://example.invalid/Roster?board=South'),
    );
    expect(normalizeSweepFetchUrl('ftp://example.invalid/file')).toBeNull();
    expect(normalizeSweepFetchUrl('')).toBeNull();
  });

  it('routes blank-state rows to needsStateIdentification and splits multi-state scopes onto one deduplicated fetch', () => {
    const csv = [
      'turn,address,class,unit_key,state,open_seats,host_in_code,publisher',
      '1,https://unknown.example.invalid/Officials,,census:900001,,4,no,Unknown Issuer',
      '1,https://bistate.example.invalid/Board/Directory?Region=East,list,,KS;OK,12,no,BiState Portal',
      '2,https://tristate.example.invalid/Councils,vendor,,ID;NC;OR,6,host,Regional Vendor',
      '1,https://static.example.invalid/election-results/2026-canvass.pdf,other,census:900002,VT,3,no,State Canvass',
      '1,https://indiana-town.example.invalid/town-board,own,census:900003,IN,5,no,Sample Town',
    ].join('\n');

    const ingested = parseKnownSweepAddressesCsv(csv, { day: '2026-12-29' });
    expect(ingested.totalInputRows).toBe(5);

    // Blank-state row is preserved with explicit reason and next action (never silently discarded).
    expect(ingested.needsStateIdentification).toHaveLength(1);
    expect(ingested.needsStateIdentification[0]).toMatchObject({
      normalizedFetchUrl: 'https://unknown.example.invalid/Officials',
      publisher: 'Unknown Issuer',
      reason: 'blank_state',
      nextAction: 'identify_state_and_unit',
    });
    expect(ingested.needsStateIdentification[0]?.rawRow['address']).toBe(
      'https://unknown.example.invalid/Officials',
    );

    // Static results URL and early-January turnover deferrals (OK from KS;OK, plus IN) keep explicit exclusion records.
    expect(ingested.excluded.map((e) => ({ stateRaw: e.stateRaw, reason: e.reason }))).toEqual([
      { stateRaw: 'OK', reason: 'early_january_turnover_deferral' },
      { stateRaw: 'VT', reason: 'static_non_roster_url' },
      { stateRaw: 'IN', reason: 'early_january_turnover_deferral' },
    ]);
    expect(ingested.excluded[2]).toMatchObject({
      stateRaw: 'IN',
      deferredUntil: '2027-01-08',
      nextAction: 'recheck_after_handover',
    });

    // Multi-state KS;OK (with OK deferred on Dec 29, KS active) and ID;NC;OR split into child links.
    expect(ingested.splitMultiStateInputCount).toBe(2);
    const triStateLinks = ingested.scopeLinks.filter(
      (link) => link.normalizedFetchUrl === 'https://tristate.example.invalid/Councils',
    );
    expect(triStateLinks.map((l) => l.state)).toEqual(['ID', 'NC', 'OR']);
    expect(triStateLinks.every((l) => l.sourceOrigin === 'split_multi_state')).toBe(true);

    // All three split multi-state child links share ONE deduplicated fetch job in their shard.
    const shard = shardIndexForFetchUrl('https://tristate.example.invalid/Councils');
    const plan = planWeeklySweepShard({
      day: '2026-12-29',
      shard,
      scopeLinks: triStateLinks,
    });
    expect(plan.uniqueFetchUrlsInShard).toBe(1);
    expect(plan.jobs[0]?.scopeLinks.map((l) => l.state)).toEqual(['ID', 'NC', 'OR']);
  });

  it('parses newly discovered addresses CSV while preserving blank states and raw metadata', () => {
    const csv = [
      'turn,address,kind,unit_key,state,office_role',
      '1,https://new-blank.example.invalid/Members,roster page of one body,,,City Council',
      '2,https://new-vt.example.invalid/Selectboard,board or meeting page,census:500010,VT,Selectboard',
    ].join('\n');

    const ingested = parseNewSweepAddressesCsv(csv);
    expect(ingested.needsStateIdentification).toHaveLength(1);
    expect(ingested.needsStateIdentification[0]?.reason).toBe('blank_state');
    expect(ingested.scopeLinks).toHaveLength(1);
    expect(ingested.scopeLinks[0]).toMatchObject({
      state: 'VT',
      unitKey: 'census:500010',
      officeFamily: 'municipal_board',
      requiresSiteCheck: true,
    });
  });

  it('recovers unique exact normalized URL leads and strictly refuses hostname-only attachment across states', () => {
    const referenceIndex = [
      {
        url: 'HTTPS://Portal.Example.Invalid/Units/NorthTown?Tab=Board',
        state: 'VT',
        unitKey: 'census:500101',
        officeFamily: 'municipal_board' as const,
        publisher: 'Vermont Town Portal',
      },
      {
        url: 'https://shared-vendor.example.invalid/Directory/Alpha',
        state: 'OH',
        unitKey: 'census:390001',
        officeFamily: 'township_board' as const,
      },
      {
        url: 'https://multi-unit.example.invalid/JointBoard',
        state: 'VT',
        unitKey: 'census:500201',
        officeFamily: 'school_board' as const,
      },
      {
        url: 'https://multi-unit.example.invalid/JointBoard',
        state: 'VT',
        unitKey: 'census:500202',
        officeFamily: 'school_board' as const,
      },
    ];

    const result = recoverSweepScopeLeads({
      candidates: [
        // Exact normalized URL match (case-insensitive host, case-sensitive path+query preserved).
        {
          candidateId: 'cand-exact',
          rawAddress: 'https://portal.example.invalid/Units/NorthTown?Tab=Board',
          state: null,
          unitKey: null,
        },
        // Same host as OH reference, different path, candidate in MI -> strict anti-hostname-only guard!
        {
          candidateId: 'cand-cross-state-host',
          rawAddress: 'https://shared-vendor.example.invalid/Directory/Beta',
          state: 'MI',
          unitKey: null,
        },
        // Same host and different case path -> must NOT attach by hostname or case-folded path!
        {
          candidateId: 'cand-wrong-case',
          rawAddress: 'https://portal.example.invalid/units/northtown?tab=board',
          state: 'VT',
          unitKey: null,
        },
        // Exact URL mapping to two distinct units -> ambiguous, never silently collapses to first.
        {
          candidateId: 'cand-ambiguous',
          rawAddress: 'https://multi-unit.example.invalid/JointBoard',
          state: 'VT',
          unitKey: null,
        },
      ],
      referenceIndex,
    });

    expect(result.recoveredUniqueLeads).toEqual([
      {
        candidateId: 'cand-exact',
        normalizedFetchUrl: 'https://portal.example.invalid/Units/NorthTown?Tab=Board',
        state: 'VT',
        unitKey: 'census:500101',
        officeFamily: 'municipal_board',
        publisher: 'Vermont Town Portal',
        reviewRequired: true,
        nextAction: 'verify_issuer_page_body_and_date',
      },
    ]);
    expect(result.ambiguousExactUrlIds).toEqual(['cand-ambiguous']);
    expect(result.hostnameOnlyRejections).toHaveLength(2);
    expect(result.hostnameOnlyRejections[0]).toMatchObject({
      candidateId: 'cand-cross-state-host',
      candidateState: 'MI',
      referenceStates: ['OH'],
      crossStateConflict: true,
      reason: 'hostname_only_match_forbidden',
    });
    expect(result.hostnameOnlyRejections[1]).toMatchObject({
      candidateId: 'cand-wrong-case',
      candidateState: 'VT',
      crossStateConflict: false,
      reason: 'hostname_only_match_forbidden',
    });
  });

  it('populates officeFamily before applying the county/court priority rule', () => {
    const officeFamilyByUnitKey = new Map([
      ['census:500301', 'court' as const],
      ['census:500302', 'county_office' as const],
      ['census:500303', 'municipal_board' as const],
    ]);

    const ingested = ingestSweepAddressRows(
      [
        {
          rowId: 'court-row',
          address: 'https://court.example.invalid/Probate',
          state: 'VT',
          unitKey: 'census:500301',
          turn: 1,
          openSeats: 50,
        },
        {
          rowId: 'county-office-row',
          address: 'https://sheriff.example.invalid/Officials',
          state: 'VT',
          unitKey: 'census:500302',
          turn: 1,
          openSeats: 40,
        },
        {
          rowId: 'town-row',
          address: 'https://town.example.invalid/Selectboard',
          state: 'VT',
          unitKey: 'census:500303',
          turn: 2,
          openSeats: 3,
        },
      ],
      { officeFamilyByUnitKey },
    );

    expect(ingested.scopeLinks.map((l) => l.officeFamily)).toEqual([
      'court',
      'county_office',
      'municipal_board',
    ]);

    // Single shard forces all three into the same shard so ordering is verified directly.
    const plan = planWeeklySweepShard({
      day: '2026-12-29',
      shard: 0,
      shardCount: 1,
      scopeLinks: ingested.scopeLinks,
    });

    expect(plan.jobs.map((j) => j.normalizedFetchUrl)).toEqual([
      'https://town.example.invalid/Selectboard',
      'https://court.example.invalid/Probate',
      'https://sheriff.example.invalid/Officials',
    ]);
    expect(plan.jobs[0]?.countyOrCourtLast).toBe(false);
    expect(plan.jobs[1]?.countyOrCourtLast).toBe(true);
    expect(plan.jobs[2]?.countyOrCourtLast).toBe(true);

    expect(inferSweepOfficeFamily({ url: 'https://example.invalid/county-clerk' })).toBe(
      'county_office',
    );
    expect(inferSweepOfficeFamily({ officeRole: 'Probate Judge' })).toBe('court');
  });

  it('fans ONE authorized HTTP fetch out to two distinct Vermont bodies and three independent checks, with 0 retries on refused hosts', async () => {
    const sharedUrl = 'https://vt-supervisory.example.invalid/Boards/JointDirectory?Year=2027';
    const refusedUrl = 'https://refused-host.example.invalid/Town/Officials';

    const scopeLinks: SweepScopeLink[] = [
      {
        scopeId: 'vt-body-north',
        normalizedFetchUrl: sharedUrl,
        rawAddress: sharedUrl,
        publisher: 'Sample Supervisory Union',
        state: 'VT',
        unitKey: 'census:500901',
        officeFamily: 'school_board',
        bodyKind: 'school_district',
        placeName: 'Northfield Valley',
        officeRole: 'School Board',
        district: 'District 1',
        reportingPeriod: '2026-2027',
        addressClass: 'own',
        turn: 1,
        openSeats: 5,
        hostInCode: true,
        requiresSiteCheck: false,
        sourceOrigin: 'direct',
        checks: [
          {
            checkId: 'check-north-members',
            field: 'officeholders',
            expectedHeading: 'Northfield Valley School Board',
            expectedPlaceName: 'Northfield Valley',
            expectedState: 'VT',
            expectedOfficeRole: 'School Board',
            expectedDistrict: 'District 1',
            expectedReportingPeriod: '2026-2027',
          },
          {
            checkId: 'check-north-clerk',
            field: 'officeholders',
            expectedHeading: 'Northfield Valley School Board',
            expectedPlaceName: 'Northfield Valley',
            expectedState: 'VT',
            expectedOfficeRole: 'Board Clerk',
            expectedDistrict: 'District 1',
            expectedReportingPeriod: '2026-2027',
          },
        ],
        rawRow: { address: sharedUrl, state: 'VT', unit_key: 'census:500901' },
      },
      {
        scopeId: 'vt-body-south',
        normalizedFetchUrl: sharedUrl,
        rawAddress: sharedUrl,
        publisher: 'Sample Supervisory Union',
        state: 'VT',
        unitKey: 'census:500902',
        officeFamily: 'school_board',
        bodyKind: 'school_district',
        placeName: 'Southbrook Unified',
        officeRole: 'School Board',
        district: 'District 2',
        reportingPeriod: '2026-2027',
        addressClass: 'own',
        turn: 1,
        openSeats: 3,
        hostInCode: true,
        requiresSiteCheck: false,
        sourceOrigin: 'direct',
        checks: [
          {
            checkId: 'check-south-members',
            field: 'officeholders',
            expectedHeading: 'Southbrook Unified School Board',
            expectedPlaceName: 'Southbrook Unified',
            expectedState: 'VT',
            expectedOfficeRole: 'School Board',
            expectedDistrict: 'District 2',
            expectedReportingPeriod: '2026-2027',
          },
        ],
        rawRow: { address: sharedUrl, state: 'VT', unit_key: 'census:500902' },
      },
      {
        scopeId: 'vt-refused-body',
        normalizedFetchUrl: refusedUrl,
        rawAddress: refusedUrl,
        publisher: 'Refused Host Town',
        state: 'VT',
        unitKey: 'census:500903',
        officeFamily: 'municipal_board',
        bodyKind: 'town',
        placeName: 'Cedarville',
        officeRole: 'Selectboard',
        district: null,
        reportingPeriod: '2026-2027',
        addressClass: 'own',
        turn: 1,
        openSeats: 3,
        hostInCode: false,
        requiresSiteCheck: true,
        sourceOrigin: 'direct',
        checks: [
          {
            checkId: 'check-refused-selectboard',
            field: 'officeholders',
            expectedHeading: 'Cedarville Selectboard',
            expectedPlaceName: 'Cedarville',
            expectedState: 'VT',
            expectedOfficeRole: 'Selectboard',
          },
        ],
        rawRow: { address: refusedUrl, state: 'VT', unit_key: 'census:500903' },
      },
    ];

    const plan = planWeeklySweepShard({
      day: '2026-12-29',
      shard: 0,
      shardCount: 1,
      scopeLinks,
      refusedHosts: ['refused-host.example.invalid'],
    });

    // Two distinct Vermont bodies on sharedUrl collapse to ONE deduplicated fetch job.
    expect(plan.uniqueFetchUrlsInShard).toBe(2);
    expect(plan.refusedFetchJobsInShard).toBe(1);
    const sharedJob = plan.jobs.find((j) => j.normalizedFetchUrl === sharedUrl);
    expect(sharedJob?.scopeLinks).toHaveLength(2);
    expect(sharedJob?.totalChecks).toBe(3);

    // Mock fetcher tracks exact HTTP requests made (zero real network traffic).
    const fetcher = vi.fn((url: string): Promise<SweepFetchResponse> => {
      if (url === sharedUrl) {
        return Promise.resolve({
          status: 200,
          html: `
            <html>
              <head><title>Vermont Supervisory Union School District Official Directory</title></head>
              <body>
                <h1>Northfield Valley School Board</h1>
                <p>Northfield Valley, VT · District 1 · Reporting period 2026-2027 · School Board members: Jordan River, Casey Brook.</p>
                <h2>Southbrook Unified School Board</h2>
                <p>Southbrook Unified, VT · District 2 · Reporting period 2026-2027 · School Board members: Morgan Hill, Taylor Reed.</p>
              </body>
            </html>
          `,
        });
      }
      throw new Error(`Unexpected fetch for refused or unknown URL: ${url}`);
    });

    const execution = await executeWeeklySweepFanOut({
      jobs: plan.jobs,
      fetcher,
      checkedAt: '2026-12-29T18:00:00.000Z',
      refusedHosts: ['refused-host.example.invalid'],
    });

    // Exactly 1 authorized HTTP fetch, 0 retries, and 1 skipped refused host!
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(sharedUrl);
    expect(execution.fetchesExecuted).toBe(1);
    expect(execution.retriesExecuted).toBe(0);
    expect(execution.skippedRefusedHosts).toBe(1);

    // The 3 checks on the shared URL produced 3 independent outcomes:
    // - Northfield Valley School Board -> verified_match
    // - Northfield Valley Board Clerk -> role_mismatch (independent failure on same body/URL!)
    // - Southbrook Unified School Board -> verified_match (second distinct VT body preserved!)
    const sharedOutcomes = execution.outcomes.filter((o) => o.normalizedFetchUrl === sharedUrl);
    expect(sharedOutcomes).toHaveLength(3);
    expect(
      sharedOutcomes.map((o) => ({
        checkId: o.checkId,
        unitKey: o.unitKey,
        status: o.status,
        matched: o.matched,
      })),
    ).toEqual([
      {
        checkId: 'check-north-members',
        unitKey: 'census:500901',
        status: 'verified_match',
        matched: true,
      },
      {
        checkId: 'check-north-clerk',
        unitKey: 'census:500901',
        status: 'role_mismatch',
        matched: false,
      },
      {
        checkId: 'check-south-members',
        unitKey: 'census:500902',
        status: 'verified_match',
        matched: true,
      },
    ]);

    // Refused host received 0 fetches and 0 retries, and emitted an explicit access_refused outcome.
    const refusedOutcomes = execution.outcomes.filter((o) => o.normalizedFetchUrl === refusedUrl);
    expect(refusedOutcomes).toHaveLength(1);
    expect(refusedOutcomes[0]).toMatchObject({
      checkId: 'check-refused-selectboard',
      status: 'access_refused',
      matched: false,
    });
    const refusedReceipt = execution.receipts.find((r) => r.normalizedFetchUrl === refusedUrl);
    expect(refusedReceipt).toMatchObject({
      fetched: false,
      retries: 0,
      skippedReason: 'access_refused_host',
    });
  });

  it('parses blank, single, multi, and partially invalid state cells explicitly', () => {
    expect(parseSweepStateCell('')).toEqual({ kind: 'blank' });
    expect(parseSweepStateCell('vt')).toEqual({ kind: 'single', state: 'VT' });
    expect(parseSweepStateCell('KS;OK')).toEqual({
      kind: 'multi',
      states: ['KS', 'OK'],
      invalidTokens: [],
    });
    expect(parseSweepStateCell('ID;XX;OR')).toEqual({
      kind: 'multi',
      states: ['ID', 'OR'],
      invalidTokens: ['XX'],
    });
    expect(parseSweepStateCell('ZZ')).toEqual({
      kind: 'invalid',
      invalidTokens: ['ZZ'],
    });
  });
});
