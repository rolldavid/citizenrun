import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import {
  ME_LIMINGTON_2027_SOURCE_ID,
  ME_LIMINGTON_2027_URL,
  ME_PENOBSCOT_2027_SOURCE_ID,
  ME_PENOBSCOT_2027_URL,
  discoverMeTownCandidateListUrl,
  extractMeTownElectionDate,
  meLimington2027,
  mePenobscot2027,
  parseMeTown2027Snapshot,
  parseMeTownCandidatesHtml,
} from './adapter.ts';

describe('me-town-filings-2027 adapters', () => {
  it('registers Penobscot and Limington with Maine local coverage metadata', () => {
    expect(mePenobscot2027.id).toBe(ME_PENOBSCOT_2027_SOURCE_ID);
    expect(mePenobscot2027.state).toBe('ME');
    expect(mePenobscot2027.coversLocalOffices).toBe(true);
    expect(meLimington2027.id).toBe(ME_LIMINGTON_2027_SOURCE_ID);
    expect(meLimington2027.state).toBe('ME');
    expect(meLimington2027.coversLocalOffices).toBe(true);
  });

  it('returns zero candidates cleanly on initial nomination-papers notices without inventing a vote date', () => {
    const penobscotNotice = `
      <main>
        <h1>Town of Penobscot Nomination Papers Available</h1>
        <p>Nomination Papers are available at the Town Office for:</p>
        <p>1 Select person, Assessor, and Overseer Term: (3) Three years</p>
        <p>1 School Committee Member Terms: (3) Three years</p>
        <p>2 Finance Committee (3) Three years</p>
        <p>Call 207-555-0100 for more information.</p>
      </main>
    `;
    const parsed = parseMeTownCandidatesHtml(penobscotNotice);
    expect(parsed.electionDate).toBeNull();
    expect(parsed.candidates).toEqual([]);

    const result = parseMeTown2027Snapshot(new TextEncoder().encode(penobscotNotice), {
      sourceId: ME_PENOBSCOT_2027_SOURCE_ID,
      townName: 'Penobscot',
      sourceUrl: ME_PENOBSCOT_2027_URL,
    });
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(0);
  });

  it('extracts published town meeting dates, linked warrants, and filed candidates while preserving combined offices and term lengths', () => {
    const html = `
      <main>
        <p>Annual Town Meeting will be held on March 6, 2027.</p>
        <a href="/files/2027-town-meeting-warrant.pdf">2027 Annual Town Meeting Warrant</a>
          <p>Contact: jordan@example.test, 42 Pine Rd, 207-555-0199</p>
        <table>
          <tr><th>Office</th><th>Term</th><th>Candidate</th></tr>
          <tr><td>Selectperson/Assessor/Board of Overseers</td><td>3-year term</td><td>Jordan Sample</td></tr>
          <tr><td>Planning Board Member</td><td>3-year term</td><td>Morgan Example</td></tr>
          <tr><td>Davis Memorial Library Trustee</td><td>5-year term</td><td>Casey Fiction</td></tr>
        </table>
      </main>
    `;
    expect(extractMeTownElectionDate('Annual Town Meeting will be held on March 6, 2027.')).toBe(
      '2027-03-06',
    );
    expect(discoverMeTownCandidateListUrl(html, ME_LIMINGTON_2027_URL)).toBe(
      'https://limingtonmaine.gov/files/2027-town-meeting-warrant.pdf',
    );

    const result = parseMeTown2027Snapshot(new TextEncoder().encode(html), {
      sourceId: ME_LIMINGTON_2027_SOURCE_ID,
      townName: 'Limington',
      sourceUrl: ME_LIMINGTON_2027_URL,
    });
    expect(result.errors).toBe(0);
    expect(
      result.rows.map((r) => [
        r.row.name,
        r.row.office_text,
        r.row.jurisdiction_text,
        r.row.election_date,
      ]),
    ).toEqual([
      [
        'Jordan Sample',
        'Selectperson/Assessor/Board of Overseers (3-Year Term)',
        'Limington',
        '2027-03-06',
      ],
      ['Morgan Example', 'Planning Board (3-Year Term)', 'Limington', '2027-03-06'],
      ['Casey Fiction', 'Davis Memorial Library Trustee (5-Year Term)', 'Limington', '2027-03-06'],
    ]);
    expectNoPersonalData(result.rows, ['jordan@example.test', '42 Pine Rd', '207-555-0199']);
  });
});
