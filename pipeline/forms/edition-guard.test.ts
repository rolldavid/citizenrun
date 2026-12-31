import { describe, expect, it } from 'vitest';
import type { FormEntry } from './collect.ts';
import {
  evaluateFormEditionGuard,
  extractEditionYearsFromText,
  extractEditionYearsFromUrl,
  stripNonEditionYearNoise,
} from './edition-guard.ts';

function makeEntry(overrides: Partial<FormEntry> = {}): FormEntry {
  return {
    id: 'mt-sample-declaration',
    kind: 'declaration',
    title: 'Declaration for Nomination',
    office_types: ['city-council', 'mayor'],
    jurisdiction_key: null,
    ballot_line: null,
    source_url: 'https://sos.example.gov/forms/declaration-for-nomination.pdf',
    list_page_url: 'https://sos.example.gov/elections/candidate-forms',
    field_map: null,
    ...overrides,
  };
}

describe('stripNonEditionYearNoise & year extraction', () => {
  it('never reads Sample PO Box 202801 or 5+ digit ZIPs/numbers as election year 2028', () => {
    const montanaHeader = [
      'Sample Montana Secretary of State Elections Division',
      'Sample PO Box 202801, Helena, MT 59620-2801',
      'Box 202711, Form ID 2026991',
      'Phone: (406) 555-2026',
    ].join('\n');
    expect(extractEditionYearsFromText(montanaHeader)).toEqual([]);
    expect(
      extractEditionYearsFromUrl('https://sos.example.gov/forms/doc-202801-declaration.pdf'),
    ).toEqual([]);
  });

  it('strips statutory, law, session, and bill citations before reading edition years', () => {
    const legalFooter = [
      'Pursuant to Act of 1937 and P.L. 2025, as amended by 2026 General Session HB1256.',
      'See RSMo 115.327 (2024), C.G.S. § 9-453 (2025), M.G.L. c. 53, § 6 (2024), A.R.S. § 16-314 (2025), Sec. 12-34, 2024.',
      'Copyright 2025 State Elections Office.',
    ].join('\n');
    expect(stripNonEditionYearNoise(legalFooter)).not.toContain('2026');
    expect(extractEditionYearsFromText(legalFooter)).toEqual([]);
  });

  it('extracts genuine election/edition years from PDF text, URL, and list-page text', () => {
    expect(
      extractEditionYearsFromText(
        '2026 Municipal Election Nominating Petition — File by July 2026',
      ),
    ).toEqual([2026]);
    expect(
      extractEditionYearsFromUrl(
        'https://elections.example.gov/forms/snellville-2020-qualifying.pdf',
      ),
    ).toEqual([2020]);
  });
});

describe('evaluateFormEditionGuard', () => {
  it('holds stale editions (e.g. 2026 petition for 2027 vote, or 2020 local form)', () => {
    const petition2026 = evaluateFormEditionGuard({
      state: 'WI',
      entry: makeEntry({
        id: 'wi-nomination-paper',
        title: 'Nomination Paper for Nonpartisan Office',
        source_url: 'https://elections.example.gov/forms/el-169-2026.pdf',
      }),
      nextElectionYear: 2027,
      pdfText: 'Spring Election April 2026 Nomination Paper',
    });
    expect(petition2026.hold).toBe(true);
    expect(petition2026.detectedYear).toBe(2026);
    expect(petition2026.alarms).toEqual([
      {
        state: 'WI',
        formId: 'wi-nomination-paper',
        title: 'Nomination Paper for Nonpartisan Office',
        reason: 'stale_edition',
        detectedYear: 2026,
        nextElectionYear: 2027,
        listPageUrl: 'https://sos.example.gov/elections/candidate-forms',
      },
    ]);

    const form2020 = evaluateFormEditionGuard({
      state: 'GA',
      entry: makeEntry({
        id: 'ga-sample-city-qualifying',
        title: 'City Qualifying Packet',
        jurisdiction_key: 'census:130001',
        source_url: 'https://city.example.gov/docs/qualifying-2020.pdf',
      }),
      nextElectionYear: 2027,
      listPageText: '2020 Municipal Qualifying Notice of Candidacy',
    });
    expect(form2020.hold).toBe(true);
    expect(form2020.alarms.map((a) => a.reason)).toContain('stale_edition');
    expect(form2020.detectedYear).toBe(2020);
  });

  it('does NOT hold a timeless evergreen blank or a current 2027 edition', () => {
    const evergreen = evaluateFormEditionGuard({
      state: 'MT',
      entry: makeEntry({
        id: 'mt-declaration',
        title: 'Declaration for Nomination',
        source_url: 'https://sos.example.gov/forms/declaration.pdf',
      }),
      nextElectionYear: 2027,
      pdfText:
        'Declaration for Nomination\nSample return to PO Box 202801, Helena, MT 59620.\nAdopted under 2026 General Session HB1256.',
    });
    expect(evergreen.hold).toBe(false);
    expect(evergreen.alarms).toEqual([]);
    expect(evergreen.detectedYear).toBeNull();

    const current2027 = evaluateFormEditionGuard({
      state: 'WI',
      entry: makeEntry({
        id: 'wi-2027-paper',
        title: '2027 Spring Election Nomination Paper',
        source_url: 'https://elections.example.gov/forms/el-169-2027.pdf',
      }),
      nextElectionYear: 2027,
      pdfText: 'Available December 2026 for the April 2027 Spring Election.',
    });
    expect(current2027.hold).toBe(false);
    expect(current2027.detectedYear).toBe(2027);
  });

  it('holds party-committee papers when the entry serves non-party public offices', () => {
    const leaked = evaluateFormEditionGuard({
      state: 'OH',
      entry: makeEntry({
        id: 'oh-petition',
        title: 'Declaration of Candidacy for Precinct Committeeperson',
        office_types: ['city-council', 'county-commission'],
      }),
      nextElectionYear: 2027,
      pdfText: 'Petition for County Party Committee / Ward Committee Member',
    });
    expect(leaked.hold).toBe(true);
    expect(leaked.alarms.map((a) => a.reason)).toEqual(['party_committee_scope']);

    // Allowed when the entry exclusively serves party committee offices.
    const partyOnly = evaluateFormEditionGuard({
      state: 'OH',
      entry: makeEntry({
        id: 'oh-party-petition',
        title: 'Declaration of Candidacy for Precinct Committeeperson',
        office_types: ['party-precinct-committee'],
      }),
      nextElectionYear: 2027,
      pdfText: 'Petition for Precinct Committeeman / Precinct Committeewoman',
    });
    expect(partyOnly.hold).toBe(false);
    expect(partyOnly.alarms).toEqual([]);
  });

  it('holds foreign-county forms on statewide entries or mismatched county entries', () => {
    const statewideForeign = evaluateFormEditionGuard({
      state: 'GA',
      entry: makeEntry({
        id: 'ga-statewide-declaration',
        title: 'Fulton County Board of Elections Candidate Declaration',
        jurisdiction_key: null,
      }),
      nextElectionYear: 2027,
      pdfText: 'File with Fulton County Board of Elections.',
    });
    expect(statewideForeign.hold).toBe(true);
    expect(statewideForeign.alarms[0]?.reason).toBe('foreign_county');
    expect(statewideForeign.alarms[0]?.detectedCounty).toBe('Fulton County');

    const mismatchedCounty = evaluateFormEditionGuard({
      state: 'GA',
      entry: makeEntry({
        id: 'ga-dekalb-declaration',
        title: 'County Qualifying Affidavit',
        jurisdiction_key: 'census:130089',
      }),
      expectedCountyName: 'DeKalb',
      nextElectionYear: 2027,
      pdfText: 'Return completed affidavit to Gwinnett County Election Board.',
    });
    expect(mismatchedCounty.hold).toBe(true);
    expect(mismatchedCounty.alarms[0]?.reason).toBe('foreign_county');

    // Same county matches cleanly.
    const matchingCounty = evaluateFormEditionGuard({
      state: 'GA',
      entry: makeEntry({
        id: 'ga-dekalb-ok',
        title: 'DeKalb County Candidate Declaration',
        jurisdiction_key: 'census:130089',
      }),
      expectedCountyName: 'DeKalb County',
      nextElectionYear: 2027,
      pdfText: 'Return to DeKalb County Board of Elections.',
    });
    expect(matchingCounty.hold).toBe(false);
  });
});
