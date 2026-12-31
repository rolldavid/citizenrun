import { describe, expect, it } from 'vitest';
import { FilingFormatError } from '../../types.ts';
import {
  mergeLaSalleFilingTracks,
  parseKankakeeSchoolFilings,
  parseLaSalleFilingTrack,
  parseOgleRotatedSchoolFilings,
  parsePeoriaSchoolFilings,
  parsePikePlatinumVrmsHtml,
} from './parse.ts';

describe('Illinois 2027 county filing parsers and guards', () => {
  it('Kankakee: joins split-line names, preserves unknown term lengths, and tracks explicit no-filer districts', () => {
    const result = parseKankakeeSchoolFilings(
      [
        { district: 'Momence CUSD #1', candidate: 'Avery Morales', filedOn: '11/18/2026' },
        { district: 'St. Anne CCSD #24', candidate: 'Jordan', filedOn: '' },
        { district: '', candidate: 'Hargrove (4 yr term)', filedOn: '11/23/2026' },
        { district: '', candidate: 'Sonia Patel', filedOn: '11/23/2026' },
        { district: 'St. George CCSD #258', candidate: 'No Candidates Filed', filedOn: '' },
      ],
      {
        officeSlugByDistrictNumber: new Map([
          ['1', 'il-momence-community-unit-school-district-1-board-of-education'],
          ['24', 'il-st-anne-community-consolidated-school-district-24-board-of-education'],
        ]),
      },
    );

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(result.noCandidateDistricts).toEqual(['St. George CCSD #258']);
    expect(result.rows.map((r) => [r.row.name, r.row.filed_on, r.officeHint])).toEqual([
      [
        'Avery Morales',
        '2026-11-18',
        'il-momence-community-unit-school-district-1-board-of-education',
      ],
      [
        'Jordan Hargrove',
        '2026-11-23',
        'il-st-anne-community-consolidated-school-district-24-board-of-education',
      ],
      [
        'Sonia Patel',
        '2026-11-23',
        'il-st-anne-community-consolidated-school-district-24-board-of-education',
      ],
    ]);

    // Only Jordan Hargrove had "(4 yr term)" printed; Sonia Patel keeps null (unknown term length).
    const printedTerms = [...result.termPrintedByKey.values()];
    expect(printedTerms).toEqual([null, 4, null]);
  });

  it('Peoria: marks withdrawn candidates explicitly without erasing the race and preserves cross-county Fulton/Farmington District 265', () => {
    const result = parsePeoriaSchoolFilings(
      [
        {
          districtHeading: 'Peoria Public Schools #150',
          districtNumber: '150',
          termLabel: 'Full 5 Year Term',
          geographyNote: 'Central',
          candidateName: 'Elena Vance',
          filedOn: '18-Nov',
        },
        {
          districtHeading: 'Brimfield CUSD #309',
          districtNumber: '309',
          termLabel: 'Full 4 Year Term',
          candidateName: 'Gavin Ortiz - WITHDRAWN',
          filedOn: '18-Nov',
        },
        {
          districtHeading: 'Brimfield CUSD #309',
          districtNumber: '309',
          termLabel: 'Full 4 Year Term',
          candidateName: 'Harper Kim',
          filedOn: '20-Nov',
        },
        {
          districtHeading: 'Brimfield CUSD #309',
          districtNumber: '309',
          termLabel: 'Unexpired 2 Year Term',
          candidateName: 'Isaac Chen',
          filedOn: '23-Nov',
        },
        {
          districtHeading: 'Farmington Central CUSD #265',
          districtNumber: '265',
          termLabel: 'Full 4 Year Term',
          candidateName: 'Lydia Alvarez',
          filedOn: '23-Nov',
        },
      ],
      {
        districtMappings: new Map([
          [
            '150',
            {
              officeSlug: 'il-peoria-school-district-150-board-of-education',
              ownerCountyGeoid: '17143',
            },
          ],
          [
            '309',
            {
              officeSlug: 'il-brimfield-community-unit-school-district-309-board-of-education',
              ownerCountyGeoid: '17143',
            },
          ],
        ]),
      },
    );

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(5);
    expect(result.withdrawnCount).toBe(1);

    // Withdrawn candidate is marked withdrawn without erasing Brimfield's active candidate or unexpired race.
    const brimfieldRows = result.rows.filter(
      (r) => r.row.jurisdiction_text === 'Brimfield CUSD #309',
    );
    expect(brimfieldRows).toHaveLength(3);
    expect(brimfieldRows.map((r) => [r.row.name, r.row.status, r.electionKind])).toEqual([
      ['Gavin Ortiz', 'withdrawn', 'general'],
      ['Harper Kim', 'filed', 'general'],
      ['Isaac Chen', 'filed', 'special'],
    ]);

    // Cross-county Farmington Central District 265 resolves cleanly to Fulton County (17057).
    const farmington = result.rows.find((r) => r.row.name === 'Lydia Alvarez');
    expect(farmington?.officeHint).toBe(
      'il-farmington-central-community-unit-school-district-265-board-of-education',
    );
    expect(result.crossCountyDistricts).toEqual([
      {
        districtNumber: '265',
        officeSlug: 'il-farmington-central-community-unit-school-district-265-board-of-education',
        ownerCountyGeoid: '17057',
      },
    ]);
  });

  it('Pike Platinum VRMS: preserves ordinary vs unexpired ward filings, holds Water District 1 placeholder, and refuses single-token labels', () => {
    const html = `
      <html><body>
        <h1>PIKE COUNTY, IL — April 6, 2027 CONSOLIDATED ELECTION</h1>
        <table>
          <tr>
            <td><span>Nora Bennett</span><span>Filed: Nov 18, 2026</span></td>
            <td><span>ALDERMAN WARD #2</span><span>CITY OF GRIGGSVILLE WARD 2</span></td>
            <td>Nonpartisan</td><td>Active</td><td>1</td>
          </tr>
          <tr>
            <td><span>Omar Reyes</span><span>Filed: Dec 01, 2026</span></td>
            <td><span>ALDERMAN WARD #2 UNEXPIRED 2 YR</span><span>CITY OF GRIGGSVILLE WARD 2</span></td>
            <td>Nonpartisan</td><td>Active</td><td>2</td>
          </tr>
          <tr>
            <td><span>Paula Grant</span><span>Filed: Nov 20, 2026</span></td>
            <td><span>TRUSTEE</span><span>PIKE COUNTY WATER DISTRICT 1</span></td>
            <td>Nonpartisan</td><td>Active</td><td>3</td>
          </tr>
          <tr>
            <td><span>Singleton</span><span>Filed: Nov 21, 2026</span></td>
            <td><span>TRUSTEE</span><span>VILLAGE OF HULL</span></td>
            <td>Nonpartisan</td><td>Active</td><td>4</td>
          </tr>
        </table>
      </body></html>
    `;

    const result = parsePikePlatinumVrmsHtml(html, {
      officeSlugFor: (title, area) => {
        if (area === 'CITY OF GRIGGSVILLE WARD 2') {
          return { slug: 'il-griggsville-city-alderperson-ward-2' };
        }
        return { slug: null };
      },
    });

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((r) => [r.row.name, r.row.filed_on, r.electionKind])).toEqual([
      ['Nora Bennett', '2026-11-18', 'general'],
      ['Omar Reyes', '2026-12-01', 'special'],
    ]);

    // Placeholder Water District 1 and single-token-only surname are held, never silently published.
    expect(result.withheld).toBe(2);
    expect(result.held.map((h) => [h.rawName, h.reason])).toEqual([
      ['Paula Grant', 'placeholder_office'],
      ['Singleton', 'single_token_name'],
    ]);
  });

  it('LaSalle: keeps regular and write-in filing tracks separate so an empty independent route never suppresses write-ins', () => {
    const regular = parseLaSalleFilingTrack(
      [
        {
          officeScope: 'Village of Somonauk President',
          officeSlug: 'il-somonauk-village-president',
          termLabel: '4 Year Term',
          candidateName: 'NO CANDIDATE FILED',
        },
        {
          officeScope: 'Village of Somonauk Trustee (Unexpired 2 Year)',
          officeSlug: 'il-somonauk-village-board-of-trustees',
          termLabel: 'Unexpired 2 Year Term',
          candidateName: 'NO CANDIDATE FILED',
        },
      ],
      'regular',
    );

    const writeIns = parseLaSalleFilingTrack(
      [
        {
          officeScope: 'Village of Somonauk President',
          officeSlug: 'il-somonauk-village-president',
          termLabel: '4 Year Term',
          candidateName: 'Quentin Morales',
          filedOn: '12-23-26',
        },
        {
          officeScope: 'Village of Somonauk Trustee (Unexpired 2 Year)',
          officeSlug: 'il-somonauk-village-board-of-trustees',
          termLabel: 'Unexpired 2 Year Term',
          candidateName: 'Robin Delgado',
          filedOn: '12-23-26',
        },
      ],
      'write_in',
    );

    expect(regular.rows).toHaveLength(0);
    expect(regular.explicitNoCandidateScopes).toHaveLength(2);
    expect(writeIns.rows).toHaveLength(2);
    expect(writeIns.rows[0]?.row.filed_on).toBe('2026-12-23');
    expect(writeIns.rows[1]?.electionKind).toBe('special');

    const merged = mergeLaSalleFilingTracks(regular.records, writeIns.records);
    expect(merged).toHaveLength(2);
    for (const contest of merged) {
      expect(contest.regularExplicitNoCandidate).toBe(true);
      expect(contest.regularFilings).toHaveLength(0);
      expect(contest.writeInFilings).toHaveLength(1);
      expect(contest.hasActiveWriteInRoute).toBe(true);
    }
  });

  it('Ogle: joins rotated PDF columns by x-coordinate, preserves unknown term splits, and throws on grid misalignment', () => {
    const result = parseOgleRotatedSchoolFilings(
      [
        {
          page: 1,
          memberHeadersByX: { 120: 'Board Member', 239: 'Board Member', 310: 'Board Member' },
          districtsByX: {
            120: 'Oregon CUSD #220',
            239: 'Creston CCSD #161',
            310: 'Creston CCSD #161',
          },
          namesByX: {
            120: 'Samuel Lind',
            239: 'Tessa Nguyen',
            310: 'Uriel Brooks',
          },
        },
      ],
      {
        officeSlugByDistrictNumber: new Map([
          ['161', 'il-creston-community-consolidated-school-district-161-board-of-education'],
          ['220', 'il-oregon-community-unit-school-district-220-board-of-education'],
        ]),
      },
    );

    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map((r) => [r.row.name, r.officeHint])).toEqual([
      ['Samuel Lind', 'il-oregon-community-unit-school-district-220-board-of-education'],
      ['Tessa Nguyen', 'il-creston-community-consolidated-school-district-161-board-of-education'],
      ['Uriel Brooks', 'il-creston-community-consolidated-school-district-161-board-of-education'],
    ]);
    // Unknown term split preserved explicitly for Creston #161.
    expect(result.termSplitUnknownDistricts).toContain('Creston CCSD #161');

    // Rotated column misalignment throws FilingFormatError instead of emitting garbled rows.
    expect(() =>
      parseOgleRotatedSchoolFilings([
        {
          page: 1,
          memberHeadersByX: { 120: 'Wrong Header' },
          districtsByX: { 120: 'Creston CCSD #161' },
          namesByX: { 120: 'Tessa Nguyen' },
        },
      ]),
    ).toThrow(FilingFormatError);
  });
});
