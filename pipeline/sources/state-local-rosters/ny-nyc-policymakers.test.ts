import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NYC_POLICYMAKERS,
  nycPolicymakersOfficeTitle,
  nycPolicymakersPeriodsUrl,
  nycPolicymakersSnapshotUrl,
  parseNycPolicymakers,
  readNycPolicymakers,
  selectLatestSnapshot,
} from './ny-nyc-policymakers.ts';

const DAY = '2026-12-22';

describe('NYC Policymakers List adapter', () => {
  it('selects the most recent snapshot within 12 months and ignores future or stale periods', () => {
    const period = selectLatestSnapshot(
      [
        { calendar_year: '2024', month: 'August' },
        { calendar_year: '2026', month: 'February' },
        { calendar_year: '2026', month: 'August' },
        { calendar_year: '2027', month: 'February' },
      ],
      DAY,
    );
    expect(period).toEqual({ year: '2026', month: 'August', asOf: '2026-08' });
    expect(selectLatestSnapshot([{ calendar_year: '2024', month: 'August' }], DAY)).toBeNull();
  });

  it('extracts sitting citywide and borough elected officials while ignoring appointed staff', () => {
    const period = { year: '2026', month: 'August', asOf: '2026-08' };
    const result = parseNycPolicymakers(
      [
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: "Mayor's Office",
          title: 'Mayor',
          first_name: 'Alex',
          last_name: 'Rivera',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: "Mayor's Office",
          title:
            'Commissioner of an Interagency Commission With a Very Long Descriptive Title Exceeding Two Hundred Characters Covering Multiple Boards, Advisory Committees, Task Forces, Working Groups, Equity Cabinets, and Special Initiatives Across City Government',
          first_name: 'Jordan',
          last_name: 'Kim',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Public Advocate',
          title: 'Public Advocate',
          first_name: 'Morgan',
          last_name: 'Patel',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Comptroller',
          title: 'NYC Comptroller',
          first_name: 'Taylor',
          last_name: 'Brooks',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Management and Budget (Office of)',
          title: 'Comptroller',
          first_name: 'Casey',
          last_name: 'Morgan',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Borough President - Bronx',
          title: 'Borough President',
          first_name: 'Elena',
          last_name: 'Vargas',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Borough President - Staten Island',
          title: 'Staten Island Borough President',
          first_name: 'Samuel',
          last_name: 'Bennett',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'District Attorney - Kings Co',
          title: 'District Attorney',
          first_name: 'Nadia',
          last_name: 'Chen',
        },
      ],
      period,
      DAY,
    );
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(6);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        kind: r.unit.kind,
        office: r.officeTitle,
        holder: r.holder?.full,
        asOf: r.asOf,
        exact: nycPolicymakersOfficeTitle(r.unit.name, r.officeTitle ?? ''),
      })),
    ).toEqual([
      {
        unit: 'New York city',
        kind: 'city',
        office: 'Mayor',
        holder: 'Alex Rivera',
        asOf: '2026-08',
        exact: 'New York city Mayor',
      },
      {
        unit: 'New York city',
        kind: 'city',
        office: 'Public Advocate',
        holder: 'Morgan Patel',
        asOf: '2026-08',
        exact: 'New York city Public Advocate',
      },
      {
        unit: 'New York city',
        kind: 'city',
        office: 'Comptroller',
        holder: 'Taylor Brooks',
        asOf: '2026-08',
        exact: 'New York city Comptroller',
      },
      {
        unit: 'Bronx County',
        kind: 'county',
        office: 'Borough President',
        holder: 'Elena Vargas',
        asOf: '2026-08',
        exact: 'Bronx Borough President',
      },
      {
        unit: 'Richmond County',
        kind: 'county',
        office: 'Borough President',
        holder: 'Samuel Bennett',
        asOf: '2026-08',
        exact: 'Richmond Borough President',
      },
      {
        unit: 'Kings County',
        kind: 'county',
        office: 'District Attorney',
        holder: 'Nadia Chen',
        asOf: '2026-08',
        exact: 'Kings County District Attorney',
      },
    ]);
  });

  it('drops conflicting claims on a single-seat office', () => {
    const period = { year: '2026', month: 'August', asOf: '2026-08' };
    const result = parseNycPolicymakers(
      [
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: "Mayor's Office",
          title: 'Mayor',
          first_name: 'Alex',
          last_name: 'Rivera',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: "Mayor's Office",
          title: 'Mayor',
          first_name: 'Jamie',
          last_name: 'Foster',
        },
        {
          calendar_year: '2026',
          month: 'August',
          agency_name: 'Public Advocate',
          title: 'Public Advocate',
          first_name: 'Morgan',
          last_name: 'Patel',
        },
      ],
      period,
      DAY,
    );
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows.map((r) => r.officeTitle)).toEqual(['Public Advocate']);
  });

  it('fetches period list then snapshot via fetcher', async () => {
    const period = { year: '2026', month: 'August', asOf: '2026-08' };
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [nycPolicymakersPeriodsUrl()]: {
        body: JSON.stringify([{ calendar_year: '2026', month: 'August' }]),
        contentType: 'application/json',
      },
      [nycPolicymakersSnapshotUrl(period)]: {
        body: JSON.stringify([
          {
            calendar_year: '2026',
            month: 'August',
            agency_name: "Mayor's Office",
            title: 'Mayor',
            first_name: 'Alex',
            last_name: 'Rivera',
          },
        ]),
        contentType: 'application/json',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readNycPolicymakers(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(NYC_POLICYMAKERS.key);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.holder?.full).toBe('Alex Rivera');
  });
});
