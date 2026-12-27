import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { placeDirectoryRows, directoryHolderOf } from '../../stages/s09-local.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  AZ_MARICOPA_NEWLY_ELECTED_BOARDS,
  AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL,
  AZ_MARICOPA_TERM_START,
  SOURCE_IDS,
  formatMaricopaDistrictName,
  maricopaNewlyElected2026SeedRows,
  parseAzMaricopaSchoolBoardsHtml,
  readAzMaricopaNewlyElectedBoards,
} from './az-maricopa-newly-elected-boards.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <main>
    <h3>Contact Us</h3>
    <p>Send us a message at info@example.org or 602-555-0100.</p>
    <h1>Newly Elected Governing Board Members</h1>
    <p>Meet the 121 community members elected in November 2026 to serve on school district governing boards across Maricopa County.</p>
    <h2>Board Members by District</h2>
    <div>
      <h3>Agua Fria Union</h3>
      <p>High School District No. 216</p>
      <ul>
        <li><span class="m-name">Eric Cultum</span></li>
        <li><span class="m-name">Vickie Landis</span></li>
      </ul>
    </div>
    <div>
      <h3>Phoenix Union</h3>
      <p>High School District No. 210</p>
      <ul>
        <li><span class="m-name">Isaac Young, Jr.</span><span class="m-seat">Ward 1</span></li>
        <li><span class="m-name">Signa Oliver</span><span class="m-seat">Ward 2</span></li>
      </ul>
    </div>
    <div>
      <h3>Western Maricopa Education Center (West-MEC)</h3>
      <p>Career &amp; Technical Education District No. 402</p>
      <ul>
        <li><span class="m-name">Jezreel Ramirez</span><span class="m-seat">District 1</span></li>
        <li><span class="m-name">Linda Busam</span><span class="m-seat">District 2</span></li>
      </ul>
    </div>
    <div>
      <h3>Wickenburg</h3>
      <p>Unified School District No. 9</p>
      <ul>
        <li><span class="m-name">Stephen "Doug" Roberts</span></li>
        <li><span class="m-name">Vacant</span></li>
      </ul>
    </div>
  </main>
</body>
</html>`;

function schoolUnit(sourceKey: string, name: string): BJurisdiction {
  return {
    source_key: sourceKey,
    kind: 'school_district',
    name,
    state: 'AZ',
    census_id: sourceKey.replace('census:', ''),
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/Phoenix',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

describe('az-maricopa-newly-elected-boards', () => {
  it('exports source metadata and formats K-12 and CTED district names cleanly', () => {
    expect(SOURCE_IDS).toEqual(['az-maricopa-newly-elected-boards']);
    expect(AZ_MARICOPA_NEWLY_ELECTED_BOARDS.key).toBe('az-maricopa-newly-elected-boards');
    expect(formatMaricopaDistrictName('Agua Fria Union', 'High School District No. 216')).toBe(
      'Agua Fria Union High School District No. 216',
    );
    expect(
      formatMaricopaDistrictName(
        'Western Maricopa Education Center (West-MEC)',
        'Career & Technical Education District No. 402',
      ),
    ).toBe('Western Maricopa Education Center');
    expect(
      formatMaricopaDistrictName(
        'East Valley Institute of Technology',
        'Career & Technical Education District No. 401',
      ),
    ).toBe('East Valley Institute of Technology');
  });

  it('parses newly elected districts, seats, nicknames, and suffixes with termStart 2027-01-01', () => {
    const parsed = parseAzMaricopaSchoolBoardsHtml(SAMPLE_HTML, {
      sourceUrl: AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(7);
    expect(parsed?.unread).toEqual(['Wickenburg Unified School District No. 9 | non_sitting']);

    for (const row of parsed?.rows ?? []) {
      expect(row.directory).toBe(AZ_MARICOPA_NEWLY_ELECTED_BOARDS.key);
      expect(row.unit.state).toBe('AZ');
      expect(row.unit.kind).toBe('school_district');
      expect(row.unit.county).toBe('Maricopa');
      expect(row.termStart).toBe(AZ_MARICOPA_TERM_START);
      expect(row.termEnd).toBeNull();
      expect(row.selection).toBe('elected');
      expect(rowCarriesContact(row)).toBe(false);
    }

    const phoenixWard1 = parsed?.rows.find(
      (r) => r.unit.name === 'Phoenix Union High School District No. 210' && r.seat === 'Ward 1',
    );
    expect(phoenixWard1?.holder?.full).toBe('Isaac Young, Jr.');
    expect(phoenixWard1?.holder?.suffix).toBe('jr');

    const westMec = parsed?.rows.find(
      (r) => r.unit.name === 'Western Maricopa Education Center' && r.seat === 'District 1',
    );
    expect(westMec?.holder?.full).toBe('Jezreel Ramirez');

    const wickenburg = parsed?.rows.find(
      (r) => r.unit.name === 'Wickenburg Unified School District No. 9',
    );
    expect(wickenburg?.holder?.full).toBe('Stephen "Doug" Roberts');
  });

  it('carries the verified 2026-12-26 seed of 121 members across 54 districts with zero contact data', () => {
    const seed = maricopaNewlyElected2026SeedRows();
    const districts = new Set(seed.map((r) => r.unit.name));
    expect(seed).toHaveLength(121);
    expect(districts.size).toBe(54);
    for (const row of seed) {
      expect(row.termStart).toBe('2027-01-01');
      expect(row.selection).toBe('elected');
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('falls back to the verified seed when the live page returns 404 after year-end', async () => {
    const run = scriptedRun(() => undefined);
    const result = await readAzMaricopaNewlyElectedBoards({
      ...run.ctx,
      today: '2027-01-02',
    });
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.rows).toHaveLength(121);
      expect(new Set(result.rows.map((r) => r.unit.name)).size).toBe(54);
      expect(result.failed).toEqual([AZ_MARICOPA_NEWLY_ELECTED_BOARDS_URL]);
    }
  });

  it('does not seat newly elected Maricopa members before 2027-01-01 and seats them on 2027-01-01', () => {
    const seed = maricopaNewlyElected2026SeedRows();
    const mesaRows = seed
      .filter((r) => r.unit.name === 'Mesa Unified School District No. 4')
      .map((r) => directoryHolderOf(r))
      .filter((r) => r !== null);
    expect(mesaRows).toHaveLength(2);

    const baseInput = {
      rows: mesaRows,
      units: [schoolUnit('census:177952', 'Mesa Unified School District')],
      offices: [
        {
          slug: 'az/mesa-usd/governing-board',
          jurisdictionKey: 'census:177952',
          officeTypeId: 'school-board',
          seats: 5,
          label: null,
        },
      ],
      checkedAt: '2026-12-26T12:00:00.000Z',
    };

    const beforeHandover = placeDirectoryRows({ ...baseInput, today: '2026-12-31' });
    expect(beforeHandover.holdings).toHaveLength(0);

    const onHandover = placeDirectoryRows({ ...baseInput, today: '2027-01-01' });
    expect(onHandover.holdings).toHaveLength(2);
    expect(onHandover.holdings.map((h) => h.name)).toEqual(['Jennifer Echols', 'Rachel Walden']);
    expect(onHandover.holdings.every((h) => h.since === '2027-01-01')).toBe(true);
  });
});
