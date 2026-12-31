import { describe, expect, it } from 'vitest';
import {
  KS_SALINE_ARCGIS_OFFICIALS,
  KS_SALINE_ARCGIS_OUT_FIELDS,
  KS_SALINE_ARCGIS_QUERY_URL,
  KS_SALINE_CLERK_TURNOVER_DATE,
  SOURCE_IDS,
  parseKsSalineArcgisOfficials,
  parseSalineArcgisEditDate,
  parseSalineRepPost,
} from './ks-saline-arcgis-officials.ts';
import { rowCarriesContact } from './types.ts';

describe('ks-saline-arcgis-officials (Saline County KS ArcGIS table)', () => {
  it('requests strictly allowed outFields with returnGeometry=false and zero contact columns', () => {
    expect(SOURCE_IDS).toEqual(['ks-saline-arcgis-officials']);
    expect(KS_SALINE_ARCGIS_OFFICIALS.state).toBe('KS');
    expect(KS_SALINE_ARCGIS_OFFICIALS.hosts).toEqual(['services2.arcgis.com']);

    const url = new URL(KS_SALINE_ARCGIS_QUERY_URL);
    expect(url.searchParams.get('returnGeometry')).toBe('false');
    const outFields = (url.searchParams.get('outFields') ?? '').split(',');
    expect(outFields).toEqual([...KS_SALINE_ARCGIS_OUT_FIELDS]);
    expect(outFields).toEqual([
      'electedoffice',
      'name',
      'districtid',
      'repname1',
      'repname2',
      'repname3',
      'repname4',
      'repname5',
      'repname6',
      'repname7',
      'repname8',
    ]);
  });

  it('parses post-after-name entries cleanly across dash, comma, parenthetical, and space forms', () => {
    expect(parseSalineRepPost('Avery Hollow - Trustee')).toEqual({
      name: 'Avery Hollow',
      post: 'Trustee',
    });
    expect(parseSalineRepPost('Jordan Brook, Clerk')).toEqual({
      name: 'Jordan Brook',
      post: 'Clerk',
    });
    expect(parseSalineRepPost('Casey Vale (Treasurer)')).toEqual({
      name: 'Casey Vale',
      post: 'Treasurer',
    });
    expect(parseSalineRepPost('Morgan Pine, Jr. - Mayor')).toEqual({
      name: 'Morgan Pine, Jr.',
      post: 'Mayor',
    });
    expect(parseSalineRepPost('Taylor Reed Trustee')).toEqual({
      name: 'Taylor Reed',
      post: 'Trustee',
    });
  });

  it('handles township, small city, city commission, school district, Dayton/Greeley no-board notes, and 2027-01-11 clerk turnover', () => {
    const editDate = parseSalineArcgisEditDate({
      editingInfo: { lastEditDate: Date.UTC(2026, 5, 16, 14, 0, 0) },
    });
    expect(editDate).toBe('2026-06-16');

    const payload = {
      features: [
        {
          attributes: {
            electedoffice: 'Township Officers',
            name: 'Smolan Township',
            districtid: 'TWP-01',
            repname1: 'Avery Hollow - Trustee',
            repname2: 'Jordan Brook, Clerk',
            repname3: 'Casey Vale (Treasurer)',
          },
        },
        {
          attributes: {
            electedoffice: 'Township Officers',
            name: 'Dayton Township',
            districtid: 'TWP-02',
            repname1: 'Dayton and Greeley no longer have a board',
          },
        },
        {
          attributes: {
            electedoffice: 'Township Officers',
            name: 'Greeley Township',
            districtid: 'TWP-03',
            repname1: 'No longer have a board',
          },
        },
        {
          attributes: {
            electedoffice: 'City Commission',
            name: 'City of Salina',
            districtid: 'CITY-01',
            repname1: 'Morgan Pine - Mayor',
            repname2: 'Taylor Reed (Commissioner)',
          },
        },
        {
          attributes: {
            electedoffice: 'City Officials',
            name: 'City of Assaria',
            districtid: 'CITY-02',
            repname1: 'Quinn Cedar - Mayor',
            repname2: 'Rowan Frost, Council Member',
          },
        },
        {
          attributes: {
            electedoffice: 'School District',
            name: 'USD 305 Salina',
            districtid: 'USD-305',
            repname1: 'Sage Meadow - President',
            repname2: 'Skyler Birch (Board Member)',
            repname3: 'Devon Glen - Clerk',
          },
        },
        {
          // Federal/state rows must be ignored.
          attributes: {
            electedoffice: 'State Senate',
            name: 'District 24',
            districtid: 'SD-24',
            repname1: 'Ellis Harbor',
          },
        },
      ],
    };

    // Before 2027-01-11: township clerk is kept with termEnd = '2027-01-11'.
    const preTurnover = parseKsSalineArcgisOfficials(payload, {
      readOn: '2026-12-30',
      editDate,
    });
    expect(preTurnover.skippedNoBoard).toBe(2);
    expect(preTurnover.droppedPreTurnoverClerks).toBe(0);
    expect(preTurnover.rows.some((r) => r.unit.name === 'Dayton')).toBe(false);
    expect(preTurnover.rows.some((r) => r.unit.name === 'Greeley')).toBe(false);
    expect(preTurnover.rows.some((r) => r.holder?.full === 'Devon Glen')).toBe(false);
    expect(preTurnover.rows.some((r) => r.holder?.full === 'Ellis Harbor')).toBe(false);

    const smolanClerk = preTurnover.rows.find(
      (r) => r.unit.name === 'Smolan' && r.officeTitle === 'Clerk',
    );
    expect(smolanClerk).toMatchObject({
      unit: { state: 'KS', name: 'Smolan', kind: 'township', county: 'Saline County' },
      holder: { full: 'Jordan Brook' },
      termEnd: KS_SALINE_CLERK_TURNOVER_DATE,
      asOf: '2026-06-16',
    });

    const smolanTrustee = preTurnover.rows.find(
      (r) => r.unit.name === 'Smolan' && r.officeTitle === 'Trustee',
    );
    expect(smolanTrustee?.termEnd).toBeNull();

    const salinaMayor = preTurnover.rows.find(
      (r) => r.unit.name === 'Salina' && r.role === 'Mayor',
    );
    expect(salinaMayor).toMatchObject({
      unit: { state: 'KS', name: 'Salina', kind: 'city', county: 'Saline County' },
      officeTitle: 'Commissioner',
      bodyName: 'City Commission',
    });

    const assariaMayor = preTurnover.rows.find(
      (r) => r.unit.name === 'Assaria' && r.officeTitle === 'Mayor',
    );
    expect(assariaMayor).toMatchObject({
      unit: { state: 'KS', name: 'Assaria', kind: 'city', county: 'Saline County' },
      holder: { full: 'Quinn Cedar' },
    });

    const usd305 = preTurnover.rows.filter((r) => r.unit.kind === 'school_district');
    expect(usd305).toHaveLength(2);
    expect(usd305.every((r) => r.unit.county === 'Saline County')).toBe(true);
    expect(preTurnover.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // On/after 2027-01-11 with pre-2027-01-11 edit date: outgoing township clerk is dropped!
    const postTurnoverStale = parseKsSalineArcgisOfficials(payload, {
      readOn: '2027-01-11',
      editDate: '2026-06-16',
    });
    expect(postTurnoverStale.droppedPreTurnoverClerks).toBe(1);
    expect(
      postTurnoverStale.rows.some((r) => r.unit.name === 'Smolan' && r.officeTitle === 'Clerk'),
    ).toBe(false);
    // Trustee and Treasurer remain active.
    expect(
      postTurnoverStale.rows.some((r) => r.unit.name === 'Smolan' && r.officeTitle === 'Trustee'),
    ).toBe(true);

    // On/after 2027-01-11 with refreshed edit date >= 2027-01-11: updated clerk is kept!
    const postTurnoverFresh = parseKsSalineArcgisOfficials(payload, {
      readOn: '2027-01-12',
      editDate: '2027-01-11',
    });
    expect(postTurnoverFresh.droppedPreTurnoverClerks).toBe(0);
    const refreshedClerk = postTurnoverFresh.rows.find(
      (r) => r.unit.name === 'Smolan' && r.officeTitle === 'Clerk',
    );
    expect(refreshedClerk?.holder?.full).toBe('Jordan Brook');
    expect(refreshedClerk?.termEnd).toBeNull();
  });
});
