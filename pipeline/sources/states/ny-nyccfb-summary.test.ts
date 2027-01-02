import { describe, expect, it } from 'vitest';
import {
  NYC_OPEN_SPECIAL_SUMMARY_URL,
  NYC_OPEN_SUMMARY_URL,
  matchNycSummariesToHolders,
  parseNycOpenSummaryRows,
} from './ny-nyccfb-summary.ts';

const TODAY = '2026-12-31';

describe('ny-nyccfb-summary', () => {
  it('reads net private gifts separately from public funds, leaves cash null (never subtracts), and matches by name+office+district', () => {
    expect(NYC_OPEN_SUMMARY_URL).toBe('https://data.cityofnewyork.us/resource/m3tj-a2pb.json');
    expect(NYC_OPEN_SPECIAL_SUMMARY_URL).toBe(
      'https://data.cityofnewyork.us/resource/ups9-zwkm.json',
    );

    const parsed = parseNycOpenSummaryRows({
      asOfDate: TODAY,
      rows: [
        {
          el_cycle: '2025',
          cand_id: 'C101',
          cand_name: 'Harbor, Morgan (ID:C101-P)',
          office: '1',
          boro_dist: '()',
          net_cntns: '1200000.00',
          pubfnd_pmt: '3500000.00',
          net_expnd: '4100000.00',
          outstanding_bills: '45000.00',
          from_stmt: '1',
          to_stmt: '15',
        },
        {
          el_cycle: '2025',
          cand_id: 'C202',
          cand_name: 'Bridge, Casey (ID:C202-P)',
          office: '5',
          boro_dist: '(04)',
          net_cntns: '85000.50',
          pubfnd_pmt: '160000.00',
          net_expnd: '210000.25',
          outstanding_bills: '1200.00',
          from_stmt: '1',
          to_stmt: '15',
        },
        {
          el_cycle: '2025',
          cand_id: 'C303',
          cand_name: 'Park, Jordan',
          office: '2',
          boro_dist: '()',
          net_cntns: '300000.00',
          pubfnd_pmt: '0.00',
          net_expnd: '250000.00',
          outstanding_bills: '0.00',
          from_stmt: '1',
          to_stmt: '15',
        },
        {
          el_cycle: '2025',
          cand_id: 'C404',
          cand_name: 'River, Alex',
          office: '3',
          boro_dist: '()',
          net_cntns: '420000.00',
          pubfnd_pmt: '900000.00',
          net_expnd: '1100000.00',
          outstanding_bills: '0.00',
          from_stmt: '1',
          to_stmt: '15',
        },
        {
          el_cycle: '2025',
          cand_id: 'C505',
          cand_name: 'Queensway, Taylor',
          office: '4',
          boro_dist: '(Q)',
          net_cntns: '250000.00',
          pubfnd_pmt: '500000.00',
          net_expnd: '680000.00',
          outstanding_bills: '5000.00',
          from_stmt: '1',
          to_stmt: '15',
        },
        // Undeclared office code 6 -> dropped
        {
          el_cycle: '2025',
          cand_id: 'C999',
          cand_name: 'Undeclared, Sam',
          office: '6',
          boro_dist: '()',
          net_cntns: '1000.00',
          pubfnd_pmt: '0.00',
          net_expnd: '500.00',
          outstanding_bills: '0.00',
          from_stmt: '1',
          to_stmt: '10',
        },
      ],
    });

    expect(parsed.dropped['office_not_covered']).toBe(1);
    expect(parsed.summaries).toHaveLength(5);

    const mayor = parsed.summaries.find((s) => s.candId === 'C101');
    expect(mayor).toMatchObject({
      candidateName: 'Harbor, Morgan',
      officeKey: 'mayor',
      district: null,
      // Private net gifts ONLY — public funds kept strictly separate!
      raisedCents: 120000000,
      publicFundsCents: 350000000,
      spentCents: 410000000,
      outstandingBillsCents: 4500000,
      // Cash MUST ALWAYS be null (never 120M + 350M - 410M)!
      openingCashCents: null,
      closingCashCents: null,
      toStatement: 15,
    });

    const council = parsed.summaries.find((s) => s.candId === 'C202');
    expect(council).toMatchObject({
      candidateName: 'Bridge, Casey',
      officeKey: 'city-council',
      district: '4',
      raisedCents: 8500050,
      publicFundsCents: 16000000,
      spentCents: 21000025,
      closingCashCents: null,
    });

    // Public Advocate (2) vs Comptroller (3) stay disambiguated!
    expect(parsed.summaries.find((s) => s.candId === 'C303')?.officeKey).toBe('public-advocate');
    expect(parsed.summaries.find((s) => s.candId === 'C404')?.officeKey).toBe('comptroller');
    expect(parsed.summaries.find((s) => s.candId === 'C505')).toMatchObject({
      officeKey: 'borough-president',
      district: 'Q',
    });

    // Every generated StateFiledReport also keeps openingCashCents & closingCashCents null.
    for (const report of parsed.reports) {
      expect(report.openingCashCents).toBeNull();
      expect(report.closingCashCents).toBeNull();
    }

    // Match by name + office + district/borough
    const matched = matchNycSummariesToHolders(parsed.summaries, [
      {
        sourceKey: 'nyc:mayor',
        firstName: 'Morgan',
        lastName: 'Harbor',
        officeKey: 'mayor',
        district: null,
        current: true,
      },
      {
        sourceKey: 'nyc:council:4',
        firstName: 'Casey',
        lastName: 'Bridge',
        officeKey: 'city-council',
        district: '4',
        current: true,
      },
      // Same name in wrong district -> must NOT match!
      {
        sourceKey: 'nyc:council:9',
        firstName: 'Casey',
        lastName: 'Bridge',
        officeKey: 'city-council',
        district: '9',
        current: true,
      },
      {
        sourceKey: 'nyc:bp:Q',
        firstName: 'Taylor',
        lastName: 'Queensway',
        officeKey: 'borough-president',
        district: 'Q',
        current: true,
      },
    ]);
    expect(matched.matched.map((m) => [m.summary.candId, m.holder.sourceKey])).toEqual([
      ['C101', 'nyc:mayor'],
      ['C202', 'nyc:council:4'],
      ['C505', 'nyc:bp:Q'],
    ]);
  });
});
