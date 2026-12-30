import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_ETHICS_DISTRICTS,
  flEthicsFilersUrl,
  mergeFlNoticeCycles,
  normalizeFlDistrictName,
  parseFlEthicsSpecialDistrictFilers,
  parseFlGeneralElectionNotice,
  readFlEthicsSpecialDistricts,
} from './fl-ethics-districts.ts';

describe('Florida general-election notice voter-seat parser', () => {
  it('parses multi-county notices and merges 2024 and 2026 cycles to identify all-voter 5-seat boards', () => {
    const notice2024 = [
      'NOTICE OF GENERAL ELECTION',
      'Aberdeen Community Development District - Seats 2 and 4',
      'Almarante Fire District - Seats 1, 2, 4, and 5',
      'Abbott Square Community Development District - Seat 1',
    ].join('\n');

    const notice2026 = [
      'NOTICE OF GENERAL ELECTION',
      'Aberdeen Community Development District - Seats 1, 3, and 5',
      'Abbott Square Community Development District - Seats 2 and 5',
    ].join('\n');

    const parsed = [
      ...parseFlGeneralElectionNotice(notice2024, 'St. Johns', 2024),
      ...parseFlGeneralElectionNotice(notice2026, 'St. Johns', 2026),
    ];
    const merged = mergeFlNoticeCycles(parsed);

    const aberdeen = merged.find(
      (d) => d.normalizedName === normalizeFlDistrictName('Aberdeen CDD'),
    );
    expect(aberdeen).toBeDefined();
    expect(aberdeen?.allFiveVoterSeats).toBe(true);
    expect(aberdeen?.voterSeats).toEqual([1, 2, 3, 4, 5]);
    expect(aberdeen?.seatsByYear).toEqual({ '2024': [2, 4], '2026': [1, 3, 5] });

    const abbott = merged.find((d) => d.district.startsWith('Abbott Square'));
    expect(abbott?.allFiveVoterSeats).toBe(false);
    expect(abbott?.voterSeats).toEqual([1, 2, 5]);
  });
});

describe('Florida Commission on Ethics special-district filers parser', () => {
  it('publishes all-voter boards, holds mixed landowner boards, caps at 5, and drops personal contact fields', () => {
    const verified = mergeFlNoticeCycles([
      ...parseFlGeneralElectionNotice(
        'Aberdeen Community Development District - Seats 2 and 4\nAbbott Square Community Development District - Seats 1 and 2',
        'St. Johns',
        2024,
      ),
      ...parseFlGeneralElectionNotice(
        'Aberdeen Community Development District - Seats 1, 3, and 5',
        'St. Johns',
        2026,
      ),
    ]);

    const payload = {
      data: [
        {
          fullName: 'Rivera, Elena',
          organizationName: 'Aberdeen Community Development District',
          positionName: 'Board of Supervisors',
          countyName: 'St. Johns',
          address: '440 Private Lane, Saint Johns, FL 32259',
          email: 'private@example.com',
          phone: '904-555-0199',
        },
        {
          firstName: 'Marcus',
          lastName: 'Chen',
          organizationName: 'Aberdeen CDD',
          positionName: 'Board of Supervisors',
          countyName: 'St. Johns',
        },
        {
          // Staff filer (not a board member) must be skipped.
          fullName: 'Taylor, Jordan',
          organizationName: 'Aberdeen Community Development District',
          positionName: 'District Manager',
          countyName: 'St. Johns',
        },
        {
          // Mixed landowner/voter board must be held.
          fullName: 'Patel, Priya',
          organizationName: 'Abbott Square Community Development District',
          positionName: 'Board of Supervisors',
          countyName: 'Pasco',
        },
      ],
    };

    const url = flEthicsFilersUrl(2025, 1);
    const result = parseFlEthicsSpecialDistrictFilers(payload, verified, {
      formYear: 2025,
      sourceUrl: url,
      readOn: '2026-12-25',
    });

    expect(result.rows).toHaveLength(2);
    expect(result.heldMixedBoards).toBe(1);
    expect(result.skippedNonBoard).toBe(1);
    expect(result.rows.map((r) => r.holder?.full)).toEqual(['Elena Rivera', 'Marcus Chen']);
    expect(result.rows[0]?.asOf).toBe('2025-12-31');
    expect(result.rows[0]?.bodySize).toBe(5);
    expect(result.rows[0]?.quote).not.toContain('440 Private Lane');
    expect(result.rows[0]?.quote).not.toContain('private@example.com');
  });

  it('holds boards with more than 5 filers to avoid publishing superseded seat lists', () => {
    const verified = mergeFlNoticeCycles([
      ...parseFlGeneralElectionNotice(
        'Aberdeen Community Development District - Seats 1, 2, 3, 4, and 5',
        'St. Johns',
        2026,
      ),
    ]);
    const filers = ['Ada One', 'Ben Two', 'Cora Three', 'Dan Four', 'Eva Five', 'Gus Six'].map(
      (fullName) => ({
        fullName,
        organizationName: 'Aberdeen Community Development District',
        positionName: 'Board of Supervisors',
      }),
    );

    const result = parseFlEthicsSpecialDistrictFilers(filers, verified, {
      formYear: 2025,
      sourceUrl: flEthicsFilersUrl(2025, 1),
      readOn: '2026-12-25',
    });

    expect(result.rows).toHaveLength(0);
    expect(result.heldOverSeatCap).toBe(1);
  });

  it('live orchestrator paginates Ethics API, strips personal contact fields, and reports failure cleanly', async () => {
    const verified = mergeFlNoticeCycles([
      ...parseFlGeneralElectionNotice(
        'Aberdeen Community Development District - Seats 1, 2, 3, 4, and 5',
        'St. Johns',
        2026,
      ),
    ]);
    const page1Url = flEthicsFilersUrl(2025, 1, 1);
    const page2Url = flEthicsFilersUrl(2025, 2, 1);
    const page3Url = flEthicsFilersUrl(2025, 3, 1);
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [page1Url]: {
          body: JSON.stringify({
            data: [
              {
                fullName: 'Rivera, Elena',
                organizationName: 'Aberdeen Community Development District',
                positionName: 'Board of Supervisors',
                countyName: 'St. Johns',
                email: 'private@example.com',
                phone: '904-555-0199',
              },
            ],
          }),
          contentType: 'application/json',
        },
        [page2Url]: {
          body: JSON.stringify({
            data: [
              {
                firstName: 'Marcus',
                lastName: 'Chen',
                organizationName: 'Aberdeen CDD',
                positionName: 'Board of Supervisors',
                countyName: 'St. Johns',
              },
            ],
          }),
          contentType: 'application/json',
        },
        [page3Url]: {
          body: JSON.stringify({ data: [] }),
          contentType: 'application/json',
        },
      }),
      now: new Date('2026-12-25T12:00:00Z'),
    });

    const read = await readFlEthicsSpecialDistricts(ctx, {
      formYear: 2025,
      pageSize: 1,
      verifiedDistricts: verified,
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(FL_ETHICS_DISTRICTS.key);
    expect(read.rows.map((r) => r.holder?.full)).toEqual(['Elena Rivera', 'Marcus Chen']);
    expect(read.rows.every((r) => !r.quote.includes('private@example.com'))).toBe(true);

    // First-page error propagates a clean failure so stage 9 retains last-good rows.
    const failedCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: fakeFetcher(createMemoryBucket(), {}),
      now: new Date('2026-12-25T12:00:00Z'),
    });
    const failed = await readFlEthicsSpecialDistricts(failedCtx, {
      formYear: 2025,
      verifiedDistricts: verified,
    });
    expect(failed.kind).toBe('fetch_error');
  });

  it('keeps form year 2025 on January 31 until 2026 reaches at least 80% of the prior count', async () => {
    const verified = mergeFlNoticeCycles([
      ...parseFlGeneralElectionNotice(
        'Aberdeen Community Development District - Seats 1, 2, 3, 4, and 5',
        'St. Johns',
        2026,
      ),
    ]);
    const filers2025 = [
      'Rivera, Elena',
      'Chen, Marcus',
      'Patel, Priya',
      'Foster, Quinn',
      'Alder, Morgan',
    ].map((fullName) => ({
      fullName,
      organizationName: 'Aberdeen Community Development District',
      positionName: 'Board of Supervisors',
      countyName: 'St. Johns',
    }));

    const runOnJan31 = async (filers2026: readonly unknown[]) => {
      const bucket = createMemoryBucket();
      const ctx = fixtureContext({
        bucket,
        fetcher: fakeFetcher(bucket, {
          [flEthicsFilersUrl(2026, 1)]: {
            body: JSON.stringify({ data: filers2026 }),
            contentType: 'application/json',
          },
          [flEthicsFilersUrl(2025, 1)]: {
            body: JSON.stringify({ data: filers2025 }),
            contentType: 'application/json',
          },
        }),
        now: new Date('2027-01-31T12:00:00Z'),
      });
      return readFlEthicsSpecialDistricts(ctx, { verifiedDistricts: verified });
    };

    // 0 filers in 2026 vs 5 in 2025 (0% < 80%) -> keeps 2025 with asOf 2025-12-31.
    const zeroNew = await runOnJan31([]);
    expect(zeroNew.kind).toBe('ok');
    if (zeroNew.kind !== 'ok') return;
    expect(zeroNew.rows).toHaveLength(5);
    expect(zeroNew.rows.every((r) => r.asOf === '2025-12-31')).toBe(true);

    // 3 filers in 2026 vs 5 in 2025 (60% < 80%) -> keeps 2025.
    const belowThreshold = await runOnJan31(filers2025.slice(0, 3));
    expect(belowThreshold.kind).toBe('ok');
    if (belowThreshold.kind !== 'ok') return;
    expect(belowThreshold.rows).toHaveLength(5);
    expect(belowThreshold.rows.every((r) => r.asOf === '2025-12-31')).toBe(true);

    // 4 filers in 2026 vs 5 in 2025 (80% >= 80%) -> switches to 2026.
    const atThreshold = await runOnJan31(filers2025.slice(0, 4));
    expect(atThreshold.kind).toBe('ok');
    if (atThreshold.kind !== 'ok') return;
    expect(atThreshold.rows).toHaveLength(4);
    expect(atThreshold.rows.every((r) => r.asOf === '2026-12-31')).toBe(true);
  });
});
