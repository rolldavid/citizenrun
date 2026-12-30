import { describe, expect, it } from 'vitest';
import { snapshotStatus } from '../filings/run.ts';
import type { Fact } from '../lib/facts.ts';
import { assignSlugs } from '../lib/slug.ts';
import {
  applySessionHandover,
  buildIncomingRoster,
} from '../records/daily/parsers/incoming-members.ts';
import type { InventoryRow } from '../stages/contests/inventory.ts';
import { inventoryOffices } from '../stages/expand/inventory-offices.ts';
import type { ExpandUnit } from '../stages/expand/units.ts';
import { DirectoryTelemetryCollector } from '../stages/local/directory-match.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows, OriginIndex } from './assemble.ts';
import { mergeFacts } from './merge.ts';
import { jurisdiction, office } from './testing/rows.ts';

const CHECKED = '2026-12-25T12:00:00.000Z';
const NOW = new Date(CHECKED);

describe('recurring fault CI guards', () => {
  it('directory drop telemetry counts unknown-title drops by title without leaking names', () => {
    const telemetry = new DirectoryTelemetryCollector();
    const rows = [
      {
        unit_name: 'Fixture City',
        office_title: 'Selectperson',
        seat: null,
        name: 'Alice Confidential',
      },
      {
        unit_name: 'Fixture City',
        office_title: 'Selectperson',
        seat: null,
        name: 'Bob Confidential',
      },
      {
        unit_name: 'Fixture City',
        office_title: 'Borough Reeve',
        seat: null,
        name: 'Carol Confidential',
      },
    ];
    for (const row of rows) {
      telemetry.noteRow('zz-dir');
      telemetry.noteHolder('zz-dir');
      telemetry.noteDrop('zz-dir', 'no_office', row);
    }

    const [entry] = telemetry.snapshot();
    expect(entry).toBeDefined();
    expect(entry?.dropReasons.no_office).toBe(3);
    expect(entry?.topUnmatchedTitles).toEqual([
      { value: 'Selectperson', count: 2 },
      { value: 'Borough Reeve', count: 1 },
    ]);
    const serialized = JSON.stringify(entry);
    expect(serialized).not.toContain('Alice');
    expect(serialized).not.toContain('Bob');
    expect(serialized).not.toContain('Carol');
    expect(serialized).not.toContain('Confidential');
  });

  it('vote_for and contest magnitude never set seats on unsized offices', () => {
    // 1. Filings-derived seats (e.g. vote-for count) must never raise seats on an unsized office.
    const unsized = office('zz-fixture-city-council', {
      seats: 1,
      body_size: null,
      field_meta: {},
    });
    const filingSeatFact: Fact = {
      table: 'offices',
      key: unsized.source_key,
      field: 'seats',
      value: 3,
      origin: 's08-filings',
      evidence: {
        kind: 'dataset',
        value: 3,
        source_url: 'https://example.test/zz/filings.csv',
        quote: 'Vote for 3',
        rule_citation: null,
        checked_at: CHECKED,
      },
    };
    const rows: AssembledRows = {
      ...emptyRows(),
      jurisdictions: [jurisdiction(unsized.jurisdiction_key)],
      offices: [unsized],
    };
    const origins: OriginIndex = new Map([
      [
        `offices|${unsized.source_key}`,
        { origin: 's04-expand', finishedAt: '2026-12-24T00:00:00.000Z' },
      ],
    ]);
    const merged = mergeFacts(rows, [filingSeatFact], origins, NOW);
    expect(merged.rows.offices[0]?.seats).toBe(1);
    expect(merged.rows.offices[0]?.field_meta['seats']).toBeUndefined();

    // 2. Election-contest magnitude alone must never set seats or body_size without legalSizes.
    const city: ExpandUnit = {
      key: 'census:990002',
      kind: 'city',
      name: 'Fixture City',
      population: 1000,
      censusActive: true,
      timezone: null,
      unitTypeCode: null,
      functionName: null,
      schoolLevel: null,
      countyGeoid: '99001',
      placeGeoid: '9900100',
      ownDistrictKey: 'tiger:place:9900100',
      exactViaKeys: ['tiger:place:9900100'],
    };
    const inventoryRow: InventoryRow = {
      key: 'ZZ|census:990002|city-council|all',
      state: 'ZZ',
      jurisdiction_key: city.key,
      office_type_id: 'city-council',
      label: null,
      title: 'Fixture City Council',
      body_text: 'FIXTURE CITY COUNCIL',
      magnitudes: [3, 4],
      special_only: false,
      contests: [
        {
          source: 'medsl',
          election_date: '2024-11-05',
          kind: 'general',
          office_text: 'FIXTURE CITY COUNCIL',
          district_text: null,
          source_url: 'https://example.test/zz/results-2024.csv',
        },
      ],
      first_seen: '2024-11-05',
      last_seen: '2024-11-05',
    };
    const out = inventoryOffices({
      state: 'ZZ',
      rows: [inventoryRow],
      units: new Map([[city.key, city]]),
      unitOffices: new Map([
        [
          city.key,
          [
            {
              officeTypeId: 'city-council',
              placeholder: true,
              fromPlaceholderEntry: false,
              slug: 'zz-fixture-city',
            },
          ],
        ],
      ]),
      checkedAt: CHECKED,
      wards: new Set(),
      assignSlugs: (requests) => assignSlugs(new Map(), requests).assigned,
    });
    expect(out.offices).toHaveLength(1);
    expect(out.offices[0]?.seats).toBe(1);
    expect(out.offices[0]?.body_size).toBeNull();
  });

  it('empty or short list drops refuse replacement and never delete prior rows', () => {
    // 1. Filings snapshot guard rejects empty or high-error drops when prior rows exist.
    expect(snapshotStatus({ rows: 0, errors: 0, previousRows: 120 })).toEqual({
      snapshot: 'none',
      reason: 'empty',
    });
    expect(snapshotStatus({ rows: 10, errors: 2, previousRows: 120 })).toEqual({
      snapshot: 'none',
      reason: 'parse_errors',
    });
    expect(snapshotStatus({ rows: 0, errors: 0, previousRows: 0 })).toEqual({
      snapshot: 'full',
    });

    // 2. Empty/null incoming legislator roster never drops prior roster rows or memberships.
    const existingRoster = [
      {
        orgId: 'ocd-organization/wa-house',
        personId: 'ocd-person/existing-1',
        name: 'Jordan Existing',
        district: '1',
        start: '2025-01-13',
        end: null,
      },
    ];
    expect(
      buildIncomingRoster({
        existingRoster,
        knownPeople: [],
        incoming: null,
        chamberOrgIds: { lower: 'ocd-organization/wa-house' },
      }),
    ).toEqual({ roster: existingRoster, added: 0, replaced: 0, unmatchedIncoming: 0 });
    expect(
      buildIncomingRoster({
        existingRoster,
        knownPeople: [],
        incoming: [],
        chamberOrgIds: { lower: 'ocd-organization/wa-house' },
      }),
    ).toEqual({ roster: existingRoster, added: 0, replaced: 0, unmatchedIncoming: 0 });

    const existingMemberships = new Map([
      [
        'ocd-person/existing-1',
        [
          {
            orgId: 'ocd-organization/wa-house',
            district: '1',
            start: '2025-01-13',
            end: null,
          },
        ],
      ],
    ]);
    const unchanged = applySessionHandover({
      memberships: existingMemberships,
      dumpRoster: existingRoster,
      incomingRoster: [],
    });
    expect(unchanged.memberships).toEqual(existingMemberships);
    expect(unchanged.roster).toEqual(existingRoster);
    expect(unchanged.handedOver).toBe(0);
    expect(unchanged.cappedDeparted).toBe(0);
  });
});
