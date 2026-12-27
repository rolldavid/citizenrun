import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { repoRoot } from '../../stages/shared/repo.ts';
import {
  MS_LEVEE_BOARDS,
  MS_LEVEE_URL,
  YMD_LEVEE_URL,
  parseMississippiLeveeHtml,
  parseYazooDeltaLeveeHtml,
} from './ms-levee-boards.ts';

const TODAY = '2026-12-27';
const CHECKED_AT = `${TODAY}T10:00:00.000Z`;
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'sources',
  '__fixtures__',
  'state-local-rosters',
  'ms',
);

const msLeveeHtml = readFileSync(join(FIXTURES, 'mslevee-commissioners.html'), 'utf8');
const ymdLeveeHtml = readFileSync(join(FIXTURES, 'ymdlevee-commissioners.html'), 'utf8');

describe('Mississippi levee board commissioners', () => {
  it('parses all 7 elected Mississippi Levee District commissioners and skips staff', () => {
    const parsed = parseMississippiLeveeHtml(msLeveeHtml, {
      sourceUrl: MS_LEVEE_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(7);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['Humphreys County', 'Kenny Rodgers', 'President'],
      ['Bolivar County', 'Nott Wheeler', 'Vice-President'],
      ['Bolivar County', 'Katherine Crump', null],
      ['Issaquena County', 'Roy Nichols', null],
      ['Washington County', 'David Cochran', null],
      ['Sharkey County', 'Paul Hollis', null],
      ['Washington County', 'Hank Burdine', null],
    ]);
    expect(JSON.stringify(parsed?.rows)).not.toMatch(/Nimrod|Thompson|Tindall|McIntire|Morlino/i);
  });

  it('parses the 10 elected Yazoo-Mississippi Delta Levee commissioners and leaves out appointed members and staff', () => {
    const parsed = parseYazooDeltaLeveeHtml(ymdLeveeHtml, {
      sourceUrl: YMD_LEVEE_URL,
      readOn: TODAY,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(10);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['Quitman County', 'Jimmy Scott', 'President'],
      ['DeSoto County', 'Robert Sayle', 'Vice President'],
      ['Coahoma County', 'Janean Winters', null],
      ['Leflore County', 'Larry Johnson', null],
      ['Holmes County', 'Alberta Jefferson', null],
      ['Yazoo County', 'William Dodd', null],
      ['Humphreys County', 'Ralph Sewell', null],
      ['Tallahatchie County', 'Sykes Sturdivant', null],
      ['Tunica County', 'Joe Eddie Hawkins', null],
      ['Tunica County', 'Derrick Crawford', null],
    ]);
    // Appointed commissioners (Richard Noble, Sunflower County; Birley Gipson, Coahoma County)
    // and staff members are never emitted.
    expect(JSON.stringify(parsed?.rows)).not.toMatch(
      /Noble|Gipson|Appointed|Sheppard|Loris Johnson|Williamson|Henson/i,
    );
  });

  it('places all 17 elected commissioners onto their county-specific levee district offices', () => {
    const msParsed = parseMississippiLeveeHtml(msLeveeHtml, {
      sourceUrl: MS_LEVEE_URL,
      readOn: TODAY,
    });
    const ymdParsed = parseYazooDeltaLeveeHtml(ymdLeveeHtml, {
      sourceUrl: YMD_LEVEE_URL,
      readOn: TODAY,
    });
    const rows = [...(msParsed?.rows ?? []), ...(ymdParsed?.rows ?? [])]
      .map(directoryHolderOf)
      .filter((r) => r !== null);

    const msUnit = jurisdiction('census:150223', {
      kind: 'special_district',
      name: 'Mississippi River Levee District',
      state: 'MS',
      census_active: true,
    });
    const ymdUnit = jurisdiction('census:150061', {
      kind: 'special_district',
      name: 'Yazoo-mississippi Delta Levee District',
      state: 'MS',
      census_active: true,
    });

    const msSpecs: readonly [string, string, number][] = [
      ['bolivar', 'Bolivar County', 2],
      ['humphreys', 'Humphreys County', 1],
      ['issaquena', 'Issaquena County', 1],
      ['sharkey', 'Sharkey County', 1],
      ['washington', 'Washington County', 2],
    ];
    const ymdSpecs: readonly [string, string, number][] = [
      ['coahoma', 'Coahoma County', 2],
      ['desoto', 'DeSoto County', 1],
      ['holmes', 'Holmes County', 1],
      ['humphreys', 'Humphreys County', 1],
      ['leflore', 'Leflore County', 1],
      ['quitman', 'Quitman County', 1],
      ['sunflower', 'Sunflower County', 1],
      ['tallahatchie', 'Tallahatchie County', 1],
      ['tunica', 'Tunica County', 2],
      ['yazoo', 'Yazoo County', 1],
    ];

    const offices = [
      ...msSpecs.map(([k, county, seats]) =>
        office(`ms-mississippi-river-levee-district-commissioner-${k}`, {
          jurisdiction_key: msUnit.source_key,
          title: `Mississippi River Levee District Commissioner, ${county}`,
          office_type_id: 'water-district-board',
          district_key: `county_approx:${msUnit.source_key}`,
          seats,
          body_size: seats,
        }),
      ),
      ...ymdSpecs.map(([k, county, seats]) =>
        office(`ms-yazoo-mississippi-delta-levee-district-commissioner-${k}`, {
          jurisdiction_key: ymdUnit.source_key,
          title: `Yazoo-mississippi Delta Levee District Commissioner, ${county}`,
          office_type_id: 'water-district-board',
          district_key: `county_approx:${ymdUnit.source_key}`,
          seats,
          body_size: seats,
        }),
      ),
    ];
    const refs = offices.map((o) =>
      officeRef(o.slug, {
        jurisdiction_key: o.jurisdiction_key,
        jurisdiction_kind: 'special_district',
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        seats: o.seats,
      }),
    );

    const placed = placeDirectoryRows({
      rows,
      refs,
      offices: offices.map(bodyOfficeOf),
      units: [msUnit, ymdUnit],
      records: new Map(offices.map((o) => [o.slug, o])),
      today: TODAY,
      checkedAt: CHECKED_AT,
    });

    expect(placed.holdings).toHaveLength(17);
    expect(placed.holdings.every((h) => h.directory === MS_LEVEE_BOARDS.key)).toBe(true);
    expect(
      placed.holdings.filter(
        (h) => h.officeKey === 'ms-mississippi-river-levee-district-commissioner-bolivar',
      ),
    ).toHaveLength(2);
    expect(
      placed.holdings.filter(
        (h) => h.officeKey === 'ms-yazoo-mississippi-delta-levee-district-commissioner-sunflower',
      ),
    ).toHaveLength(0);
    expect(
      placed.holdings.filter(
        (h) => h.officeKey === 'ms-yazoo-mississippi-delta-levee-district-commissioner-coahoma',
      ),
    ).toHaveLength(1);
    expect(
      placed.holdings.filter(
        (h) => h.officeKey === 'ms-yazoo-mississippi-delta-levee-district-commissioner-tunica',
      ),
    ).toHaveLength(2);
  });
});
