import { describe, expect, it } from 'vitest';
import {
  PA_ERIE_ARCGIS_OUT_FIELDS,
  PA_ERIE_ARCGIS_QUERY_URL,
  canonicalErieSchoolDistrictName,
  parseErieArcgisEditDate,
  parseErieArcgisSchoolDirectors,
} from './pa-erie-school-directors.ts';

describe('pa-erie-school-directors (Erie County ArcGIS table)', () => {
  it('requests strictly name, district, and election-year fields with no email, phone, or geometry', () => {
    const url = new URL(PA_ERIE_ARCGIS_QUERY_URL);
    expect(url.searchParams.get('returnGeometry')).toBe('false');
    const outFields = (url.searchParams.get('outFields') ?? '').split(',');
    expect(outFields).toEqual([...PA_ERIE_ARCGIS_OUT_FIELDS]);
    for (const field of outFields) {
      expect(field.toLowerCase()).not.toMatch(/mail|phone|addr|street|zip|fax|contact/u);
    }
    expect(outFields).toContain('repname1');
    expect(outFields).toContain('repname9');
    expect(outFields).toContain('electyr1');
    expect(outFields).toContain('electyr9');
  });

  it('parses all 9 school directors with election-year term ends, strips roles/honorifics, and drops expired or municipal labels', () => {
    const editDate = parseErieArcgisEditDate({
      editingInfo: { lastEditDate: Date.UTC(2026, 11, 22, 12, 0, 0) },
    });
    expect(editDate).toBe('2026-12-22');

    const payload = {
      features: [
        {
          attributes: {
            electedoffice: 'School Director',
            name: 'Millcreek Township School District',
            districtid: 'SD-09',
            repname1: 'Dr. Alice Mercer - President',
            electyr1: 2027,
            repname2: 'Brian Patel',
            electyr2: 2027,
            repname3: 'Carla Gomez',
            electyr3: 2027,
            repname4: 'Devon Brooks',
            electyr4: 2027,
            repname5: 'Elena Sato',
            electyr5: 2027,
            repname6: 'Frank Lin',
            electyr6: 2029,
            repname7: 'Grace Okafor',
            electyr7: 2029,
            repname8: 'Henry Alvarez',
            electyr8: 2029,
            repname9: 'Iris Chen',
            electyr9: 2029,
          },
        },
        {
          attributes: {
            electedoffice: 'School Board',
            name: 'General McLane',
            districtid: 'SD-05',
            repname1: 'Jordan Kim',
            electyr1: 2029,
            repname2: 'Expired Holder',
            electyr2: 2025,
            repname3: 'Millcreek Township',
            electyr3: 2029,
            repname4: 'Vacant',
            electyr4: 2029,
          },
        },
        {
          // Non-school county row must be ignored by the school directors parser.
          attributes: {
            electedoffice: 'County Council',
            name: 'Erie County District 1',
            districtid: 'CC-01',
            repname1: 'Morgan Reed',
            electyr1: 2029,
          },
        },
      ],
    };

    const parsed = parseErieArcgisSchoolDirectors(payload, {
      readOn: '2026-12-30',
      editDate,
    });
    expect(parsed.districtsCovered).toBe(2);
    expect(parsed.rows).toHaveLength(10);

    const millcreek = parsed.rows.filter(
      (r) => r.unit.name === 'Millcreek Township School District',
    );
    expect(millcreek).toHaveLength(9);
    expect(millcreek[0]).toMatchObject({
      directory: 'pa-erie-school-directors',
      unit: {
        state: 'PA',
        name: 'Millcreek Township School District',
        kind: 'school_district',
        county: 'Erie County',
      },
      officeTitle: 'School Director',
      bodyName: 'Board of School Directors',
      bodySize: 9,
      asOf: '2026-12-22',
    });
    const alice = millcreek.find((r) => r.holder?.full === 'Alice Mercer');
    expect(alice?.termStart).toBe('2023');
    expect(alice?.termEnd).toBe('2027');
    const frank = millcreek.find((r) => r.holder?.full === 'Frank Lin');
    expect(frank?.termStart).toBe('2025');
    expect(frank?.termEnd).toBe('2029');

    const generalMcLane = parsed.rows.filter(
      (r) => r.unit.name === 'General Mc Lane School District',
    );
    expect(generalMcLane).toHaveLength(1);
    expect(generalMcLane[0]?.holder?.full).toBe('Jordan Kim');
  });

  it('normalizes all 13 Erie County school district names cleanly', () => {
    const samples = [
      ['Corry Area SD', 'Corry Area School District'],
      ['Erie City School District', 'Erie City School District'],
      ['Fairview', 'Fairview School District'],
      ['Fort LeBoeuf SD', 'Fort Leboeuf School District'],
      ['General McLane', 'General Mc Lane School District'],
      ['Girard SD', 'Girard School District'],
      ['Harborcreek School District', 'Harbor Creek School District'],
      ['Iroquois', 'Iroquois School District'],
      ['Millcreek Twp SD', 'Millcreek Township School District'],
      ['North East SD', 'North East School District'],
      ['Northwestern', 'Northwestern School District'],
      ['Union City Area', 'Union City Area School District'],
      ['Wattsburg Area SD', 'Wattsburg Area School District'],
    ] as const;
    for (const [raw, expected] of samples) {
      expect(canonicalErieSchoolDistrictName(raw), raw).toBe(expected);
    }
  });
});
