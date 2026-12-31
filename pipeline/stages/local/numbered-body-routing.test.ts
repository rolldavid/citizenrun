import { describe, expect, it } from 'vitest';
import {
  detectDuplicateAttachmentConflict,
  evaluateDualOfficeClocks,
  groupNumberedBodyFamilies,
  parseNumberedBodyIdentity,
  selectFallbackCustodian,
} from './numbered-body-routing.ts';

describe('nationwide numbered-body routing, fallback custodian ladder, and dual-clock scheduler', () => {
  it('groups numbered districts by state/county/stem across states without inventing offices across gaps', () => {
    expect(parseNumberedBodyIdentity('Sample Creek Irrigation District No. 4')).toEqual({
      stem: 'sample creek irrigation district',
      districtNumber: 4,
    });

    const families = groupNumberedBodyFamilies([
      {
        unitKey: 'census:100001',
        state: 'CA',
        countyFips: '06095',
        legalName: 'Sample Reclamation District No. 1',
        active: true,
        hasModeledOffice: true,
      },
      {
        unitKey: 'census:100003',
        state: 'CA',
        countyFips: '06095',
        legalName: 'Sample Reclamation District No. 3',
        active: true,
        hasModeledOffice: false,
      },
      {
        unitKey: 'census:100004',
        state: 'CA',
        countyFips: '06095',
        legalName: 'Sample Reclamation District No. 4',
        active: false,
        hasModeledOffice: false,
      },
      {
        unitKey: 'census:200001',
        state: 'WA',
        countyFips: '53041',
        legalName: 'Sample Flood Control Zone District No. 1',
        active: true,
        hasModeledOffice: false,
      },
    ]);

    expect(families).toHaveLength(2);
    const caFamily = families.find((f) => f.state === 'CA');
    expect(caFamily?.activeUnmodeledCount).toBe(1);
    expect(caFamily?.inactiveWithActiveSiblingCount).toBe(1);
    expect(caFamily?.missingNumbersNotAutoCreated).toEqual([2]);
  });

  it('escalates through the custodian ladder while strictly honoring stopped hosts and publisher groups', () => {
    const picked = selectFallbackCustodian({
      candidates: [
        {
          tier: 'election_administrator',
          host: 'stopped-county.example.invalid',
          url: 'https://stopped-county.example.invalid/elections',
          publisherGroup: 'stopped-county',
        },
        {
          tier: 'governing_body',
          host: 'alt-alias.example.invalid',
          url: 'https://alt-alias.example.invalid/board',
          publisherGroup: 'stopped-county',
        },
        {
          tier: 'state_filing_or_auditor',
          host: 'state-auditor.example.invalid',
          url: 'https://state-auditor.example.invalid/filings',
        },
      ],
      stoppedHosts: new Set(['stopped-county.example.invalid']),
      stoppedPublisherGroups: new Set(['stopped-county']),
      failedUrls: new Set(),
    });

    expect(picked.kind).toBe('select');
    if (picked.kind === 'select') {
      expect(picked.candidate.tier).toBe('state_filing_or_auditor');
      expect(picked.candidate.host).toBe('state-auditor.example.invalid');
    }

    const registry = new Map<string, string>();
    const payload = new TextEncoder().encode('identical-pdf-bytes');
    expect(
      detectDuplicateAttachmentConflict({ unitKey: 'census:111111', bytes: payload, registry })
        .conflictWithUnitKey,
    ).toBeNull();
    expect(
      detectDuplicateAttachmentConflict({ unitKey: 'census:222222', bytes: payload, registry })
        .conflictWithUnitKey,
    ).toBe('census:111111');
  });

  it('keeps winter turnover, open regular filing, and post-close write-in clocks independent', () => {
    // Indiana town council: Dec 31 term turnover + Jan 6 filing open on 2027-01-06.
    const indiana = evaluateDualOfficeClocks({
      officeSlug: 'in-edinburgh-town-council',
      today: '2027-01-06',
      termEndsOn: '2026-12-31',
      filingOpensOn: '2027-01-06',
      filingClosesOn: '2027-02-05',
    });
    expect(indiana.runWinterTurnoverCheck).toBe(true);
    expect(indiana.runFilingListCheck).toBe(true);
    expect(indiana.simultaneousClocksActive).toBe(true);

    // Illinois school board: regular close passed, same-cycle write-in still open on 2027-01-15.
    const illinois = evaluateDualOfficeClocks({
      officeSlug: 'il-sample-school-board',
      today: '2027-01-15',
      termEndsOn: '2027-05-01',
      filingOpensOn: '2026-11-16',
      filingClosesOn: '2026-11-23',
      writeInClosesOn: '2027-02-04',
    });
    expect(illinois.runFilingListCheck).toBe(false);
    expect(illinois.runWriteInMonitor).toBe(true);

    // Missouri 2028 independent petition route: open 2026-11-04 through 2028-07-31.
    const missouri = evaluateDualOfficeClocks({
      officeSlug: 'mo-sample-state-rep',
      today: '2026-12-29',
      termEndsOn: '2029-01-03',
      filingOpensOn: '2026-11-04',
      filingClosesOn: '2028-07-31',
    });
    expect(missouri.runFilingListCheck).toBe(true);
    expect(missouri.runWinterTurnoverCheck).toBe(false);
  });
});
