import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData, filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import {
  TX_COUNTY_LOCAL_SOURCES,
  TX_COUNTY_LOCAL_SOURCE_ID,
  classifyTxDocument,
  combineTxCountyLocalRecords,
  discoverTxCountyDocuments,
  extractTxElectionDate,
  fetchTxCountyLocal,
  parseTxCountyLocal,
  parseTxLocalDocumentText,
  stripTxPersonalData,
  txCountyLocal,
} from './adapter.ts';

function stubFetcher(responses: Readonly<Record<string, string>>): Fetcher {
  return {
    fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
    async stream(req, consumer) {
      const hit = responses[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.from(hit, 'utf8');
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

describe('tx-county-local adapter', () => {
  it('registers 29+ verified Texas counties on the shared local page layout', () => {
    expect(txCountyLocal.id).toBe(TX_COUNTY_LOCAL_SOURCE_ID);
    expect(txCountyLocal.state).toBe('TX');
    expect(txCountyLocal.coversLocalOffices).toBe(true);
    expect(TX_COUNTY_LOCAL_SOURCES.length).toBeGreaterThanOrEqual(29);
    expect(TX_COUNTY_LOCAL_SOURCES.some((s) => s.key === 'angelina')).toBe(true);
    expect(TX_COUNTY_LOCAL_SOURCES.some((s) => s.key === 'wilson')).toBe(true);
  });

  it('extracts election dates from Angelina 050127 folders and Wilson 05.01.27 Local headings', () => {
    expect(
      extractTxElectionDate(
        'Lufkin ISD Certificate of Unopposed Candidates',
        'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/lufkin-unopposed.pdf',
      ),
    ).toBe('2027-05-01');
    expect(extractTxElectionDate('05.01.27 Local')).toBe('2027-05-01');
    expect(extractTxElectionDate('May 2, 2026 Joint Election')).toBe('2026-05-02');
  });

  it('classifies Certificates of Unopposed separately and ignores Notices of Drawing and deadline notices', () => {
    expect(
      classifyTxDocument(
        'Certificate of Unopposed Candidates - Floresville ISD',
        'https://www.wilsoncountytx.gov/upload/page/050127/cert-unopposed.pdf',
      ),
    ).toBe('unopposed_certificate');
    expect(
      classifyTxDocument(
        'Notice of Drawing for a Place on the Ballot',
        'https://www.wilsoncountytx.gov/upload/page/050127/notice-of-drawing.pdf',
      ),
    ).toBe('notice_of_drawing');
    expect(
      classifyTxDocument(
        'Notice of Deadline to File Applications for Place on the Ballot',
        'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/deadline.pdf',
      ),
    ).toBe('ignored_notice');
    expect(
      classifyTxDocument(
        'City of Lufkin Candidate List',
        'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/candidates.pdf',
      ),
    ).toBe('candidate_list');
  });

  it('discovers headings by election day and entity while skipping Notice of Drawing links', () => {
    const html = `
      <html><body>
        <h2>05.01.27 Local</h2>
        <h3>Floresville ISD</h3>
        <a href="/upload/page/050127/floresville-notice-of-drawing.pdf">Notice of Drawing for Place on Ballot</a>
        <a href="/upload/page/050127/floresville-unopposed.pdf">Certificate of Unopposed Candidates</a>
        <h3>City of La Vernia</h3>
        <a href="/upload/page/050127/lavernia-deadline.pdf">Notice of Deadline to File</a>
        <a href="/upload/page/050127/lavernia-candidates.html">Candidate List</a>
      </body></html>
    `;
    const docs = discoverTxCountyDocuments(html, 'https://www.wilsoncountytx.gov/page/Elections', [
      'www.wilsoncountytx.gov',
    ]);
    expect(docs).toHaveLength(2);
    expect(docs.map((d) => [d.entityName, d.electionDate, d.docKind])).toEqual([
      ['Floresville ISD', '2027-05-01', 'unopposed_certificate'],
      ['City of La Vernia', '2027-05-01', 'candidate_list'],
    ]);
  });

  it('parses unopposed certificates cleanly, ignores Notice of Drawing bodies, and drops contact data', () => {
    expect(
      stripTxPersonalData(
        'Alex Mercer, 200 Example Dr, Lufkin, TX 75901, (936) 555-0144, amercer@example.invalid',
      ),
    ).toBe('Alex Mercer');

    const unopposedText = [
      'CERTIFICATE OF UNOPPOSED CANDIDATES FOR OTHER POLITICAL SUBDIVISIONS',
      'To: Presiding Officer of Governing Body',
      'Trustee, Place 1: Alex Mercer   200 Example Dr, Lufkin, TX 75901   amercer@example.invalid',
      'Trustee, Place 2: Jordan Vance   PO Box 102, Lufkin, TX 75902   936-555-0188',
    ].join('\n');

    const unopposedRecs = parseTxLocalDocumentText(unopposedText, {
      county: 'Angelina County',
      entity: 'Lufkin ISD',
      sourceUrl: 'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/unopposed.pdf',
      electionDate: '2027-05-01',
      docKind: 'unopposed_certificate',
    });
    expect(unopposedRecs).toHaveLength(2);

    const drawingRecs = parseTxLocalDocumentText(
      'NOTICE OF DRAWING FOR A PLACE ON THE BALLOT\nDrawing will be held at 10:00 a.m. in Room 104.',
      {
        county: 'Angelina County',
        entity: 'Lufkin ISD',
        sourceUrl: 'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/drawing.pdf',
        electionDate: '2027-05-01',
        docKind: 'notice_of_drawing',
      },
    );
    expect(drawingRecs).toEqual([]);

    const csv = combineTxCountyLocalRecords(unopposedRecs);
    const decoded = new TextDecoder().decode(csv);
    expect(decoded).not.toContain('200 Example Dr');
    expect(decoded).not.toContain('amercer@example.invalid');
    expect(decoded).not.toContain('936-555-0188');

    const parsed = parseTxCountyLocal(csv);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expect(parsed.statusLabels).toEqual(['unopposed']);
    expect(parsed.rows.map((r) => [r.row.name, r.row.status, r.row.jurisdiction_text])).toEqual([
      ['Alex Mercer', 'qualified', 'Lufkin ISD'],
      ['Jordan Vance', 'qualified', 'Lufkin ISD'],
    ]);
    expect(parsed.unopposedContests).toHaveLength(2);
  });

  it('fetches and parses end-to-end with idempotent snapshot hashing', async () => {
    const pageUrl = 'https://www.wilsoncountytx.gov/page/Elections';
    const listUrl = 'https://www.wilsoncountytx.gov/upload/page/050127/lavernia-candidates.html';
    const fetcher = stubFetcher({
      [pageUrl]: `
        <h2>05.01.27 Local</h2>
        <h3>City of La Vernia</h3>
        <a href="/upload/page/050127/lavernia-candidates.html">Candidate List</a>
      `,
      [listUrl]: `
        <html><body>
          Mayor\nMorgan Ellis   100 Example St, La Vernia, TX 78121\nCasey Lin\n
        </body></html>
      `,
    });
    const bucket = createMemoryBucket();
    const ctx = {
      run: { ...filingsRunContext({ bucket, now: new Date('2027-02-20T12:00:00.000Z') }), fetcher },
      parse: {
        state: 'TX',
        today: '2027-02-20',
        checkedAt: '2027-02-20T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    };
    const wilsonSpec = TX_COUNTY_LOCAL_SOURCES.find((s) => s.key === 'wilson');
    expect(wilsonSpec).toBeDefined();
    if (wilsonSpec === undefined) return;
    const wilson = [wilsonSpec];
    const snap1 = await fetchTxCountyLocal(ctx, wilson);
    expect(snap1).not.toBeNull();
    const snap2 = await fetchTxCountyLocal(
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
      wilson,
    );
    expect(snap2).toBeNull();
  });

  it('ignores sample ballots and merges cross-document candidate/unopposed duplicates without parse errors', () => {
    expect(
      classifyTxDocument(
        'Precinct 1 Sample Ballot',
        'https://www.vanzandtcounty.org/upload/page/12440/1a_style8_sample_ballot.pdf',
      ),
    ).toBe('ignored_notice');
    expect(
      classifyTxDocument(
        'Contributions by Candidate',
        'https://angelinacounty.net/elections/contributions-by-candidate.pdf',
      ),
    ).toBe('ignored_notice');

    const noisyText = ['mayor@example.invalid 936-555-0199 Mayor', 'Alex Mercer'].join('\n');
    const recs1 = parseTxLocalDocumentText(noisyText, {
      county: 'Angelina County',
      entity: 'City of Lufkin',
      sourceUrl: 'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/candidates.pdf',
      electionDate: '2027-05-01',
      docKind: 'candidate_list',
    });
    const recs2 = parseTxLocalDocumentText('Mayor: Alex Mercer', {
      county: 'Angelina County',
      entity: 'City of Lufkin',
      sourceUrl: 'https://angelinacounty.net/files/pdf/elections/pdf/2027/050127/unopposed.pdf',
      electionDate: '2027-05-01',
      docKind: 'unopposed_certificate',
    });
    const csv = combineTxCountyLocalRecords([...recs1, ...recs2]);
    const decoded = new TextDecoder().decode(csv);
    expect(decoded).not.toContain('mayor@example.invalid');
    expect(decoded).not.toContain('936-555-0199');

    const parsed = parseTxCountyLocal(csv);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.status).toBe('qualified');
    expect(parsed.rows[0]?.row.office_text).toBe('City of Lufkin — Mayor');
    expectNoPersonalData(parsed.rows);
  });
});
