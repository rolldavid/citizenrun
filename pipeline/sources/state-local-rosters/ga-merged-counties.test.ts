// The county officers of Georgia's merged governments sit on the city unit.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { loadPilotUnits } from '../../stages/pilots/harness.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import { gaClerk } from './ga-clerks.ts';
import { gaMerged, gaSheriff } from './ga-sheriffs.ts';
import { gaTaxFact } from './ga-tax.ts';

const today = '2026-12-26';
const checkedAt = today + 'T12:00:00.000Z';
const merged = [
  ['Bibb', '13021'],
  ['Clarke', '13059'],
  ['Muscogee', '13215'],
  ['Richmond', '13245'],
] as const;
const readers = [
  {
    role: 'Sheriff',
    template: 'consolidated-sheriff',
    type: 'sheriff',
    fact: (county: string) =>
      gaSheriff(
        [
          'Sheriffs by County',
          '2026-08-26T12:42:14+00:00',
          county.toUpperCase(),
          'Sheriff Taylor Sample',
        ],
        today,
      ),
  },
  {
    role: 'Clerk of Superior Court',
    template: 'consolidated-clerk-of-superior-court',
    type: 'county-row-other',
    fact: (county: string) =>
      gaClerk(
        ['Wed, 09 Dec 2026 19:40:10 GMT', county, 'Taylor Sample', 'Superior, State', '2018'],
        today,
      ),
  },
  {
    role: 'Tax Commissioner',
    template: 'consolidated-tax-commissioner',
    type: 'county-treasurer',
    fact: (county: string) =>
      gaTaxFact(
        [
          'Wed, 23 Dec 2026 19:54:40 GMT',
          'Search for County Tag Offices - 2025',
          county,
          'Taylor Sample, County Tax Commissioner',
        ],
        today,
      ),
  },
];

function fixture(county: string, fips: string, reader: (typeof readers)[number]) {
  const entry = gaMerged.get(county.toUpperCase());
  const fact = reader.fact(county);
  const row = fact && directoryHolderOf(fact.row);
  if (!entry || !row) throw Error('No row');
  const u = jurisdiction(entry.unit, {
    state: 'GA',
    kind: 'city',
    name: entry.name,
    census_active: true,
  });
  const o = office('ga-sample', {
    title: `${entry.name} ${reader.role}`,
    jurisdiction_key: u.source_key,
    district_key: entry.district,
    office_type_id: reader.type,
    seats: 1,
  });
  const ref = officeRef(o.slug, {
    county_geoid: fips,
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'city',
    office_type_id: reader.type,
    template_key: reader.template,
    district_key: o.district_key,
    seats: 1,
  });
  const input = {
    today,
    checkedAt,
    rows: [row],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
    outcomes: { [row.directory]: 'ok' } as const,
  };
  return { input, u, o, ref };
}

describe('Georgia merged counties', () => {
  it('names the captured units, their keys and their boundaries', async () => {
    const captured = await loadPilotUnits(
      join(repoRoot(), 'pipeline/stages/pilots/__fixtures__/ga/counties/consolidated'),
    );
    for (const county of ['BIBB', 'CLARKE']) {
      const entry = gaMerged.get(county);
      expect(captured.jurisdictions.find((u) => u.source_key === entry?.unit)).toMatchObject({
        name: entry?.name,
        kind: 'city',
      });
      expect(captured.districts.find((d) => d.source_key === entry?.district)).toMatchObject({
        jurisdiction_key: entry?.unit,
      });
    }
    expect([...gaMerged.keys()]).toEqual(merged.map(([county]) => county.toUpperCase()));
  });

  it('places each officer on the merged unit and nowhere else', () => {
    for (const [county, fips] of merged) {
      for (const reader of readers) {
        const { input, u, o, ref } = fixture(county, fips, reader);
        const label = `${county} ${reader.role}`;
        expect(placeDirectoryRows(input).holdings, label).toMatchObject([
          { officeKey: o.slug, name: 'Taylor Sample', since: null, termEnd: null },
        ]);
        for (const override of [
          { units: [{ ...u, source_key: 'census:999001' }] },
          { units: [{ ...u, kind: 'county' as const }] },
          { refs: [{ ...ref, template_key: reader.template.replace('consolidated-', '') }] },
          { refs: [{ ...ref, county_geoid: '13001' }] },
          { refs: [{ ...ref, district_key: 'tiger:county:' + fips }] },
        ])
          expect(placeDirectoryRows({ ...input, ...override }).holdings, label).toEqual([]);
      }
    }
  });

  it('still leaves out the counties held for review and the small merged governments', () => {
    for (const county of ['Chattahoochee', 'Quitman', 'Webster'])
      for (const reader of readers) expect(reader.fact(county), county).toBeNull();
    for (const county of ['Towns', 'Hall', 'Burke', 'Bleckley', 'Madison', 'Dougherty'])
      expect(readers[0]?.fact(county), county).toBeNull();
  });
});
