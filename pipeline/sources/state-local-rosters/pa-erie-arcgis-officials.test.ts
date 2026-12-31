import { describe, expect, it } from 'vitest';
import {
  PA_ERIE_ARCGIS_OFFICIALS,
  PA_ERIE_ARCGIS_OFFICIALS_OUT_FIELDS,
  PA_ERIE_ARCGIS_OFFICIALS_QUERY_URL,
  SOURCE_IDS,
  parsePaErieArcgisOfficials,
  parsePaErieOfficialsEditDate,
} from './pa-erie-arcgis-officials.ts';
import { rowCarriesContact } from './types.ts';

describe('pa-erie-arcgis-officials (Erie County PA municipal & constable ArcGIS table)', () => {
  it('requests strictly district, repname1..9, and electyr1..9 fields with zero contact fields', () => {
    expect(SOURCE_IDS).toEqual(['pa-erie-arcgis-officials']);
    expect(PA_ERIE_ARCGIS_OFFICIALS.state).toBe('PA');
    expect(PA_ERIE_ARCGIS_OFFICIALS.hosts).toEqual(['services8.arcgis.com']);

    const url = new URL(PA_ERIE_ARCGIS_OFFICIALS_QUERY_URL);
    expect(url.searchParams.get('returnGeometry')).toBe('false');
    const outFields = (url.searchParams.get('outFields') ?? '').split(',');
    expect(outFields).toEqual([...PA_ERIE_ARCGIS_OFFICIALS_OUT_FIELDS]);
    for (const field of outFields) {
      expect(field.toLowerCase()).not.toMatch(/mail|phone|addr|street|zip|fax|contact/u);
    }
    expect(outFields).toContain('repname1');
    expect(outFields).toContain('repname9');
    expect(outFields).toContain('electyr1');
    expect(outFields).toContain('electyr9');
  });

  it('skips school boards, parses municipal/township/borough officials and constables, drops expired terms, and attaches Erie County', () => {
    const editDate = parsePaErieOfficialsEditDate({
      editingInfo: { dataLastEditDate: Date.UTC(2026, 11, 20, 12, 0, 0) },
    });
    expect(editDate).toBe('2026-12-20');

    const payload = {
      features: [
        {
          // School board rows MUST be skipped (handled by pa-erie-school-directors.ts).
          attributes: {
            electedoffice: 'School Director',
            name: 'Millcreek Township School District',
            districtid: 'SD-09',
            repname1: 'Avery Hollow',
            electyr1: 2029,
          },
        },
        {
          attributes: {
            electedoffice: 'Township Supervisors',
            name: 'Millcreek Township',
            districtid: 'TWP-14',
            repname1: 'Jordan Brook - Chairman',
            electyr1: 2027,
            repname2: 'Casey Vale',
            electyr2: 2029,
            repname3: 'Morgan Pine',
            electyr3: 2025,
          },
        },
        {
          attributes: {
            electedoffice: 'Borough Council',
            name: 'Girard Borough',
            districtid: 'BORO-05',
            repname1: 'Taylor Reed - President',
            electyr1: 2029,
            repname2: 'Vacant',
            electyr2: 2027,
          },
        },
        {
          attributes: {
            electedoffice: 'Mayor',
            name: 'City of Erie',
            districtid: 'CITY-01',
            repname1: 'Quinn Cedar',
            electyr1: 2029,
          },
        },
        {
          attributes: {
            electedoffice: 'Tax Collector',
            name: 'Girard Township',
            districtid: 'TWP-07',
            repname1: 'Rowan Frost',
            electyr1: 2029,
          },
        },
        {
          attributes: {
            electedoffice: 'Township Auditor',
            name: 'Harborcreek Township',
            districtid: 'TWP-10',
            repname1: 'Sage Meadow',
            electyr1: 2027,
          },
        },
        {
          attributes: {
            electedoffice: 'Constable',
            name: 'Erie City Ward 2',
            districtid: 'CON-02',
            repname1: 'Skyler Birch',
            electyr1: 2027,
          },
        },
        {
          // County/state rows must be ignored.
          attributes: {
            electedoffice: 'County Council',
            name: 'Erie County District 1',
            districtid: 'CC-01',
            repname1: 'Devon Glen',
            electyr1: 2029,
          },
        },
      ],
    };

    const parsed = parsePaErieArcgisOfficials(payload, {
      readOn: '2026-12-30',
      editDate,
    });

    expect(parsed.skippedSchoolRows).toBe(1);
    expect(parsed.droppedExpired).toBe(1);
    expect(parsed.rows.some((r) => r.unit.kind === 'school_district')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Avery Hollow')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Morgan Pine')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Devon Glen')).toBe(false);

    expect(parsed.rows).toHaveLength(7);
    for (const row of parsed.rows) {
      expect(row.unit.state).toBe('PA');
      expect(row.unit.county).toBe('Erie County');
      expect(row.asOf).toBe('2026-12-20');
      expect(rowCarriesContact(row)).toBe(false);
    }

    // Distinguishes Girard Borough vs Girard Township cleanly.
    const girardBorough = parsed.rows.find(
      (r) => r.unit.name === 'Girard' && r.unit.kind === 'borough',
    );
    expect(girardBorough).toMatchObject({
      officeTitle: 'Councilmember',
      bodyName: 'Borough Council',
      role: 'President',
      holder: { full: 'Taylor Reed' },
      termEnd: '2029',
    });

    const girardTwp = parsed.rows.find(
      (r) => r.unit.name === 'Girard' && r.unit.kind === 'township',
    );
    expect(girardTwp).toMatchObject({
      officeTitle: 'Tax Collector',
      holder: { full: 'Rowan Frost' },
      termEnd: '2029',
    });

    const constable = parsed.rows.find((r) => r.officeTitle === 'Constable');
    expect(constable).toMatchObject({
      unit: { state: 'PA', name: 'Erie', kind: 'city', county: 'Erie County' },
      seat: 'Ward 2',
      holder: { full: 'Skyler Birch' },
      termEnd: '2027',
    });
  });
});
