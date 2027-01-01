import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData, filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import {
  OH_CNM_SOURCES,
  OH_CNM_SOURCE_ID,
  combineOhCnmRecords,
  discoverOhCountyLinks,
  discoverOhWpMediaLinks,
  extractOhElectionDate,
  fetchOhCnm,
  ohCnm,
  parseOhCandidatePdfText,
  parseOhCnm,
  parseOhCnmHtml,
  parseStarkOfficesTable,
  stripOhPersonalData,
} from './adapter.ts';
import type { OhCnmRawRecord } from './adapter.ts';

function stubFetcher(responses: Readonly<Record<string, string | Uint8Array>>): Fetcher {
  return {
    fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
    async stream(req, consumer) {
      const hit = responses[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = typeof hit === 'string' ? Buffer.from(hit, 'utf8') : Buffer.from(hit);
      const outcome = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: outcome === 'abort',
      };
    },
    download: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
  };
}

describe('oh-cnm adapter', () => {
  it('exposes the expected FilingAdapter metadata', () => {
    expect(ohCnm.id).toBe(OH_CNM_SOURCE_ID);
    expect(ohCnm.state).toBe('OH');
    expect(ohCnm.coversLocalOffices).toBe(true);
    expect(OH_CNM_SOURCES.map((s) => s.key)).toEqual([
      'hancock',
      'trumbull',
      'wayne',
      'mahoning',
      'guernsey',
      'lorain',
      'stark',
    ]);
  });

  it('extracts election dates from document text and filenames so 2025 lists are never misfiled as 2027', () => {
    expect(
      extractOhElectionDate(
        'Hancock County Board of Elections Candidate List',
        'https://hancockcountyohioelections.gov/wp-content/uploads/2025/08/CAND25G.pdf',
      ),
    ).toEqual({ date: '2025-11-04', year: 2025, kind: 'general' });

    expect(
      extractOhElectionDate(
        'Trumbull County Certified Candidates',
        'https://boe.co.trumbull.oh.gov/pdfs/CAND%20NOV%2027.pdf',
      ),
    ).toEqual({ date: '2027-11-02', year: 2027, kind: 'general' });

    expect(
      extractOhElectionDate(
        'Ohio Form 120 100-Day Notice',
        'https://www.waynecountyoh.gov/wp-content/uploads/2025/02/Pri-25-100-Day-Form-120-FWAB-with-Candidates-02132025.pdf',
      ),
    ).toEqual({ date: '2025-05-06', year: 2025, kind: 'primary' });

    expect(
      extractOhElectionDate(
        'Board of Elections Certified Candidates for May 4, 2027 Primary Election',
        'https://www.voteloraincountyohio.gov/_files/ugd/abc123.pdf',
      ),
    ).toEqual({ date: '2027-05-04', year: 2027, kind: 'primary' });
  });

  it('strips home addresses, PO boxes, phones, and emails from candidate lines', () => {
    expect(
      stripOhPersonalData(
        'Alex Mercer   412 Maple Street, Findlay, OH 45840   (419) 555-0192   amercer@example.invalid',
      ),
    ).toBe('Alex Mercer');
    expect(stripOhPersonalData('Jordan Vance, PO Box 88, Example, OH 44691')).toBe('Jordan Vance');
  });

  it('discovers links dynamically on county pages (including Lorain Wix PDFs) and WP media JSON', () => {
    const lorainHtml = `
      <html><body>
        <a href="/_files/ugd/99a8b7c6_random_candidate_list.pdf">2027 Certified Candidates List</a>
        <a href="/_files/ugd/112233_campaign_finance_guide.pdf">Campaign Finance Guide</a>
        <a href="https://offsite.example.invalid/candidates.pdf">External Link</a>
      </body></html>
    `;
    expect(
      discoverOhCountyLinks(lorainHtml, 'https://www.voteloraincountyohio.gov/', [
        'www.voteloraincountyohio.gov',
      ]),
    ).toEqual([
      'https://www.voteloraincountyohio.gov/_files/ugd/99a8b7c6_random_candidate_list.pdf',
    ]);

    const hancockJson = JSON.stringify([
      {
        source_url: 'https://hancockcountyohioelections.gov/wp-content/uploads/2025/08/CAND25G.pdf',
      },
      {
        source_url: 'https://hancockcountyohioelections.gov/wp-content/uploads/2027/08/CAND27G.pdf',
      },
      { source_url: 'https://hancockcountyohioelections.gov/wp-content/uploads/2027/01/map.png' },
    ]);
    expect(discoverOhWpMediaLinks(hancockJson, ['hancockcountyohioelections.gov'])).toEqual([
      'https://hancockcountyohioelections.gov/wp-content/uploads/2025/08/CAND25G.pdf',
      'https://hancockcountyohioelections.gov/wp-content/uploads/2027/08/CAND27G.pdf',
    ]);
  });

  it('parses Form 120 and county PDF text, preserving No Valid Candidate Filed and stripping PII', () => {
    const form120Text = [
      'Wayne County Board of Elections',
      'Form 120 Notice for November 2, 2027 General Election',
      'City of Wooster Mayor',
      'Alex Mercer - Republican   742 Oak Ridge Rd, Wooster, OH 44691   330-555-0114',
      'Morgan Ellis - Democratic   morgan@example.invalid',
      'Village of Apple Creek Mayor',
      'No Valid Candidate Filed',
      'Wooster City School District Board of Education',
      'Casey Lin   100 Example Ave, Wooster, OH 44691',
    ].join('\n');

    const parsed = parseOhCandidatePdfText(form120Text, {
      county: 'Wayne County',
      sourceUrl: 'https://www.waynecountyoh.gov/wp-content/uploads/2027/08/Gen-27-Form-120.pdf',
    });

    expect(parsed.election).toEqual({ date: '2027-11-02', year: 2027, kind: 'general' });
    expect(parsed.records).toHaveLength(4);
    const csv = combineOhCnmRecords(parsed.records);
    const rawCsvText = new TextDecoder().decode(csv);
    expect(rawCsvText).not.toContain('742 Oak Ridge');
    expect(rawCsvText).not.toContain('330-555-0114');
    expect(rawCsvText).not.toContain('morgan@example.invalid');

    const result = parseOhCnm(csv);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(result.noCandidateContests).toEqual([
      {
        county: 'Wayne County',
        officeText: 'Village of Apple Creek Mayor',
        electionDate: '2027-11-02',
        sourceUrl: 'https://www.waynecountyoh.gov/wp-content/uploads/2027/08/Gen-27-Form-120.pdf',
      },
    ]);
    expect(result.rows.map((r) => [r.row.name, r.row.party, r.row.election_date])).toEqual([
      ['Alex Mercer', 'republican', '2027-11-02'],
      ['Morgan Ellis', 'democratic', '2027-11-02'],
      ['Casey Lin', null, '2027-11-02'],
    ]);
  });

  it('parses Stark County 2027 offices table for seat sizes and raises alarm on seat drop', () => {
    const html = `
      <html><body>
        <p>Revised: 09/23/2026</p>
        <table>
          <tr><th>Subdivision</th><th>Office</th><th>Seats</th><th>Term</th></tr>
          <tr><td>City of Canton</td><td>Mayor</td><td>1</td><td>4 years</td></tr>
          <tr><td>City of Canton</td><td>Council at Large</td><td>3</td><td>2 years</td></tr>
          <tr><td>Plain Local School District</td><td>Board of Education</td><td>2</td><td>4 years</td></tr>
        </table>
      </body></html>
    `;
    const ok = parseStarkOfficesTable(html, 5);
    expect(ok.editionDate).toBe('2026-09-23');
    expect(ok.offices).toHaveLength(3);
    expect(ok.totalSeats).toBe(6);
    expect(ok.alarm).toBeNull();

    const drop = parseStarkOfficesTable(html, 100);
    expect(drop.alarm).toBe('seat_count_drop');

    const missing = parseStarkOfficesTable('<html><body>No table here</body></html>', 1);
    expect(missing.alarm).toBe('missing_table');
  });

  it('parses CNM HTML tables and supports idempotent fetch snapshot caching', async () => {
    const cnmHtml = `
      <html><body>
        <h2>November 2, 2027 General Election</h2>
        <table>
          <tr><th>Office</th><th>Candidate Name</th><th>Address</th><th>Party</th><th>Status</th></tr>
          <tr><td>City of Elyria Mayor</td><td>Taylor Brooks</td><td>100 Example St, Elyria, OH 44035</td><td>Democratic</td><td>Certified</td></tr>
          <tr><td>City of Elyria Mayor</td><td>Samir Patel</td><td>200 Example Ave, Elyria, OH 44035</td><td>Republican</td><td>Withdrawn</td></tr>
        </table>
      </body></html>
    `;
    const parsedHtml = parseOhCnmHtml(cnmHtml, {
      county: 'Lorain County',
      sourceUrl: 'https://www.voteloraincountyohio.gov/cnm.aspx',
    });
    expect(parsedHtml.records).toHaveLength(2);
    expect(parsedHtml.records.map((r) => [r.candidateName, r.status])).toEqual([
      ['Taylor Brooks', 'on_ballot'],
      ['Samir Patel', 'withdrawn'],
    ]);

    const bucket = createMemoryBucket();
    const pageUrl = 'https://www.voteloraincountyohio.gov/';
    const listUrl = 'https://www.voteloraincountyohio.gov/cnm.aspx';
    const fetcher = stubFetcher({
      [pageUrl]: `<a href="/cnm.aspx">2027 Certified Candidates</a>`,
      [listUrl]: cnmHtml,
    });
    const ctx = {
      run: { ...filingsRunContext({ bucket, now: new Date('2027-08-15T12:00:00.000Z') }), fetcher },
      parse: {
        state: 'OH',
        today: '2027-08-15',
        checkedAt: '2027-08-15T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    };
    const lorainSpec = OH_CNM_SOURCES.find((s) => s.key === 'lorain');
    expect(lorainSpec).toBeDefined();
    if (lorainSpec === undefined) return;
    const spec = [lorainSpec];
    const snap1 = await fetchOhCnm(ctx, spec);
    expect(snap1).not.toBeNull();
    // Second run with identical snapshot SHA returns null (idempotent).
    const snap2 = await fetchOhCnm(
      {
        ...ctx,
        previous: snap1
          ? {
              url: snap1.url,
              rawKey: snap1.bodyKey,
              sha256: snap1.sha256,
              etag: null,
              lastModified: null,
              fetchedAt: snap1.fetchedAt,
            }
          : null,
      },
      spec,
    );
    expect(snap2).toBeNull();
  });

  it('rejects HTML or bad headers in parseOhCnm and keeps 2025 vs 2027 dates distinct', () => {
    expect(() => parseOhCnm(new TextEncoder().encode('<html>error</html>'))).toThrow();
    const mixed: OhCnmRawRecord[] = [
      {
        county: 'Hancock County',
        sourceUrl: 'https://hancockcountyohioelections.gov/wp-content/uploads/2025/08/CAND25G.pdf',
        electionDate: '2025-11-04',
        electionKind: 'general',
        officeText: 'City of Findlay Council At Large',
        entryState: 'candidate',
        candidateName: 'Elena Novak',
        party: 'Republican',
        status: 'on_ballot',
      },
      {
        county: 'Trumbull County',
        sourceUrl: 'https://boe.co.trumbull.oh.gov/pdfs/CAND%20NOV%2027.pdf',
        electionDate: '2027-11-02',
        electionKind: 'general',
        officeText: 'City of Warren Mayor',
        entryState: 'candidate',
        candidateName: 'Alex Mercer',
        party: 'Democratic',
        status: 'filed',
      },
    ];
    const parsed = parseOhCnm(combineOhCnmRecords(mixed));
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows.map((r) => [r.row.name, r.row.election_date])).toEqual([
      ['Elena Novak', '2025-11-04'],
      ['Alex Mercer', '2027-11-02'],
    ]);
  });

  it('strips email and phone glued onto office headings, skips ballot instructions/street-only lines, and merges cross-document duplicates', () => {
    const noisyPdf = [
      'Hancock County Board of Elections November 2, 2027 General Election',
      'contact@example.invalid 419-555-0190 ELMWOOD LSD BOARD OF EDUCATION - FOUR YEAR TERM',
      'ELECT TWO',
      'Alex Mercer   412 Maple Street, Findlay, OH 45840',
      '150 Brookpark',
      'Jordan Vance',
    ].join('\n');
    const parsedPdf = parseOhCandidatePdfText(noisyPdf, {
      county: 'Hancock County',
      sourceUrl: 'https://hancockcountyohioelections.gov/wp-content/uploads/2027/08/CAND27G.pdf',
    });
    expect(parsedPdf.records).toHaveLength(2);
    const firstRec = parsedPdf.records[0];
    expect(firstRec).toBeDefined();
    if (firstRec === undefined) return;
    const certRecord: OhCnmRawRecord = {
      ...firstRec,
      sourceUrl:
        'https://hancockcountyohioelections.gov/wp-content/uploads/2027/09/CAND27G-cert.pdf',
      status: 'on_ballot',
    };
    const csv = combineOhCnmRecords([...parsedPdf.records, certRecord]);
    const rawCsv = new TextDecoder().decode(csv);
    expect(rawCsv).not.toContain('contact@example.invalid');
    expect(rawCsv).not.toContain('419-555-0190');

    const parsed = parseOhCnm(csv);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows.find((r) => r.row.name === 'Alex Mercer')?.row.status).toBe('on_ballot');
    expect(parsed.rows[0]?.row.office_text).toBe('ELMWOOD LSD BOARD OF EDUCATION - FOUR YEAR TERM');
  });
});
