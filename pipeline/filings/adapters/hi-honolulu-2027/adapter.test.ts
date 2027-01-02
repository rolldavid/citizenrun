import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import {
  HI_HONOLULU_2027_ELECTION_DATE,
  HI_HONOLULU_2027_RUN_URL,
  HI_HONOLULU_2027_SOURCE_ID,
  discoverHonoluluCandidateListUrl,
  hiHonolulu2027,
  parseHiHonolulu2027,
  parseHonoluluCandidateHtml,
  parseHonoluluCandidateLines,
} from './adapter.ts';

describe('hi-honolulu-2027 filing adapter', () => {
  it('registers with expected Honolulu metadata', () => {
    expect(hiHonolulu2027.id).toBe(HI_HONOLULU_2027_SOURCE_ID);
    expect(hiHonolulu2027.state).toBe('HI');
    expect(hiHonolulu2027.coversLocalOffices).toBe(true);
  });

  it('discovers official 2027 candidate list links on honolulu.gov while rejecting web5.hnl.info, forms, stories, and pre-2027 files', () => {
    const prePublishHtml = `
      <main>
        <a href="https://web5.hnl.info/nbe/starter">Go to the election site</a>
        <a href="https://web5.hnl.info/nbe/candidate-profiles">Official Candidate List</a>
        <a href="https://www.honolulu.gov/nco/2025-candidate-registration-form/">2025 Candidate Registration Form</a>
        <a href="https://www.honolulu.gov/nco/wp-content/uploads/sites/53/2026/08/Sample-Featured-Story.pdf">Featured Story</a>
        <a href="https://www4.honolulu.gov/docushare/dsweb/Get/Document-350785/2025%20Candidate%20List.pdf">2025 Official Candidate List</a>
      </main>
    `;
    expect(discoverHonoluluCandidateListUrl(prePublishHtml, HI_HONOLULU_2027_RUN_URL)).toBeNull();

    const publishedHtml = `
      <main>
        <a href="https://web5.hnl.info/nbe/starter">Go to the election site</a>
        <a href="https://www4.honolulu.gov/docushare/dsweb/Get/Document-401234/2027-Official-Candidate-List.pdf">2027 Official Candidate List</a>
      </main>
    `;
    expect(discoverHonoluluCandidateListUrl(publishedHtml, HI_HONOLULU_2027_RUN_URL)).toBe(
      'https://www4.honolulu.gov/docushare/dsweb/Get/Document-401234/2027-Official-Candidate-List.pdf',
    );
  });

  it('parses Neighborhood Board PDF lines across boards and subdistricts while stripping contact PII and handling withdrawals', () => {
    const lines = [
      'City and County of Honolulu',
      '2027 Official Candidate List',
      'Neighborhood Board No. 1 - Hawaiʻi Kai',
      'Subdistrict A',
      'Jordan Sample',
      'Casey Example (Withdrawn)',
      'bad@example.org 808-555-0100',
      '123 Kalakaua Ave',
      'Neighborhood Board No. 31 - Kailua',
      'At-Large',
      'Morgan Fixture',
      'Neighborhood Board No. 33 - Mokulēʻia | Subdistrict 2 | Taylor Mock',
    ];
    const parsed = parseHonoluluCandidateLines(lines);
    expect(parsed).toEqual([
      {
        boardNumber: 1,
        boardLabel: 'Neighborhood Board No. 1 (Hawaiʻi Kai)',
        subdistrict: 'Subdistrict A',
        candidateName: 'Jordan Sample',
        status: 'filed',
      },
      {
        boardNumber: 1,
        boardLabel: 'Neighborhood Board No. 1 (Hawaiʻi Kai)',
        subdistrict: 'Subdistrict A',
        candidateName: 'Casey Example',
        status: 'withdrawn',
      },
      {
        boardNumber: 31,
        boardLabel: 'Neighborhood Board No. 31 (Kailua)',
        subdistrict: 'At-Large',
        candidateName: 'Morgan Fixture',
        status: 'filed',
      },
      {
        boardNumber: 33,
        boardLabel: 'Neighborhood Board No. 33 (Mokulēʻia)',
        subdistrict: 'Subdistrict 2',
        candidateName: 'Taylor Mock',
        status: 'filed',
      },
    ]);

    const envelope = {
      version: 1,
      sourceUrl: HI_HONOLULU_2027_RUN_URL,
      listUrl:
        'https://www4.honolulu.gov/docushare/dsweb/Get/Document-401234/2027-Official-Candidate-List.pdf',
      candidates: parsed,
    };
    const result = parseHiHonolulu2027(new TextEncoder().encode(JSON.stringify(envelope)));
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(4);
    expect(
      result.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.district_text,
        r.row.jurisdiction_text,
        r.row.election_date,
        r.row.status,
      ]),
    ).toEqual([
      [
        'Jordan Sample',
        'Neighborhood Board No. 1',
        'Subdistrict A',
        'Honolulu',
        HI_HONOLULU_2027_ELECTION_DATE,
        'filed',
      ],
      [
        'Casey Example',
        'Neighborhood Board No. 1',
        'Subdistrict A',
        'Honolulu',
        HI_HONOLULU_2027_ELECTION_DATE,
        'withdrawn',
      ],
      [
        'Morgan Fixture',
        'Neighborhood Board No. 31',
        'At-Large',
        'Honolulu',
        HI_HONOLULU_2027_ELECTION_DATE,
        'filed',
      ],
      [
        'Taylor Mock',
        'Neighborhood Board No. 33',
        'Subdistrict 2',
        'Honolulu',
        HI_HONOLULU_2027_ELECTION_DATE,
        'filed',
      ],
    ]);
    expectNoPersonalData(result.rows, ['bad@example.org', '808-555-0100', '123 Kalakaua Ave']);
  });

  it('returns zero rows cleanly on the pre-publication run page and parses HTML tables when posted', () => {
    const infoHtml = `
      <main>
        <h1>Run for Your Neighborhood Board</h1>
        <p>Candidate registration is open through February 19, 2027. Official candidate list posted March 8.</p>
      </main>
    `;
    expect(parseHonoluluCandidateHtml(infoHtml)).toEqual([]);
    const emptyResult = parseHiHonolulu2027(new TextEncoder().encode(infoHtml));
    expect(emptyResult.rows).toEqual([]);
    expect(emptyResult.errors).toBe(0);

    const tableHtml = `
      <main>
        <table>
          <tr><th>Board</th><th>Subdistrict</th><th>Candidate</th></tr>
          <tr><td>Neighborhood Board No. 15</td><td>Subdistrict B</td><td>Avery Sample</td></tr>
        </table>
      </main>
    `;
    const tableResult = parseHiHonolulu2027(new TextEncoder().encode(tableHtml));
    expect(tableResult.rows).toHaveLength(1);
    expect(tableResult.rows[0]?.row).toMatchObject({
      name: 'Avery Sample',
      office_text: 'Neighborhood Board No. 15',
      district_text: 'Subdistrict B',
      jurisdiction_text: 'Honolulu',
      election_date: HI_HONOLULU_2027_ELECTION_DATE,
    });
  });
});
