import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  PA_PHILA_BOE_INDEX_URL,
  PA_PHILA_BOE_SOURCE_ID,
  discoverPhilaBoePdfLinks,
  extractPhilaBoeEditionDate,
  fetchPhilaBoeCandidates,
  paPhilaBoeCandidates,
  parsePhilaBoeCandidates,
  parsePhilaBoePdfText,
  stripPhilaBoePersonalData,
} from './adapter.ts';

const EMPTY_PARSE_CTX = {
  state: 'PA',
  today: '2026-12-31',
  checkedAt: '2026-12-31T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('pa-phila-boe-candidates adapter', () => {
  it('exposes expected FilingAdapter metadata', () => {
    expect(paPhilaBoeCandidates.id).toBe(PA_PHILA_BOE_SOURCE_ID);
    expect(paPhilaBoeCandidates.state).toBe('PA');
    expect(paPhilaBoeCandidates.coversLocalOffices).toBe(true);
  });

  it('discovers timestamped BOE-candidate-information-2027.pdf links dynamically and picks the newest edition', () => {
    const html = `
      <html><body>
        <a href="/media/20250401100000/BOE-candidate-information-2025.pdf">2025 Candidate Information</a>
        <a href="/media/20261202091500/BOE-candidate-information-2027.pdf">2027 Candidate Information (Dec 2)</a>
        <a href="/media/20261216145518/BOE-candidate-information-2027.pdf">2027 Candidate Information (Dec 16)</a>
        <a href="https://offsite.example.invalid/media/20270101000000/BOE-candidate-information-2027.pdf">External</a>
      </body></html>
    `;
    const links = discoverPhilaBoePdfLinks(html, PA_PHILA_BOE_INDEX_URL, 2027);
    expect(links).toHaveLength(2);
    expect(links[0]).toEqual({
      url: 'https://www.phila.gov/media/20261216145518/BOE-candidate-information-2027.pdf',
      electionYear: 2027,
      mediaTimestamp: '20261216145518',
      editionDate: '2026-12-16',
    });
  });

  it('strips committee mailing addresses, emails, and phones and parses edition date + offices', () => {
    expect(
      stripPhilaBoePersonalData(
        'Alex Mercer, 1400 Market St, Philadelphia, PA 19102, 215-555-0199, alex@example.invalid',
      ),
    ).toBe('Alex Mercer');

    expect(
      extractPhilaBoeEditionDate(
        'Philadelphia Board of Ethics — Updated: December 16, 2026',
        'https://www.phila.gov/media/20261216145518/BOE-candidate-information-2027.pdf',
      ),
    ).toBe('2026-12-16');

    const pdfLines = [
      'City of Philadelphia Board of Ethics',
      '2027 Municipal Candidate Information',
      'As of December 16, 2026',
      'Candidate Name\tOffice Sought\tParty\tCommittee Name\tCommittee Contact',
      'Alex Mercer\tMayor\tDemocratic\tFriends of Alex Mercer\t1500 Walnut St, Philadelphia, PA 19102  215-555-0111  treasurer@example.invalid',
      'Jordan Vance\tCity Council District 3\tDemocratic\tVance for Council\tPO Box 3102, Philadelphia, PA 19104  jvance@example.invalid',
      'Morgan Ellis\tCity Council At-Large\tRepublican\tEllis for Philly\t88 Arch St, Philadelphia, PA 19106  (215) 555-0122',
      'Casey Lin\tSheriff\tDemocratic\tLin for Sheriff\t220 Broad St, Philadelphia, PA 19107',
      'Taylor Brooks\tCity Commissioner\tRepublican\tBrooks Committee\t410 Chestnut St, Philadelphia, PA 19106',
    ].join('\n');

    const parsedPdf = parsePhilaBoePdfText(pdfLines, {
      sourceUrl: 'https://www.phila.gov/media/20261216145518/BOE-candidate-information-2027.pdf',
      electionYear: 2027,
    });
    expect(parsedPdf.editionDate).toBe('2026-12-16');
    expect(parsedPdf.electionYear).toBe(2027);
    expect(parsedPdf.records).toHaveLength(5);
    expect(parsedPdf.records.map((r) => [r.candidateName, r.office, r.district, r.party])).toEqual([
      ['Taylor Brooks', 'City Commissioner', null, 'Republican'],
      ['Morgan Ellis', 'City Council At-Large', 'At-Large', 'Republican'],
      ['Jordan Vance', 'City Council District 3', 'District 3', 'Democratic'],
      ['Alex Mercer', 'Mayor', null, 'Democratic'],
      ['Casey Lin', 'Sheriff', null, 'Democratic'],
    ]);
  });

  it('fetches index + PDF in memory, emits strictly committee_registered (never filed), strips PII, and is idempotent', async () => {
    const pdfUrl = 'https://www.phila.gov/media/20261216145518/BOE-candidate-information-2027.pdf';
    const indexHtml = `<a href="/media/20261216145518/BOE-candidate-information-2027.pdf">2027 Candidate Information</a>`;
    const samplePdfLines = [
      '2027 Candidate Information',
      'Updated: December 16, 2026',
      'Samir Patel\tMayor\tDemocratic\tPatel 2027\t900 Pine St, Philadelphia, PA 19107  samir@example.invalid  215-555-0190',
      'Elena Novak\tCity Council District 5\tDemocratic\tNovak for Council\tSample PO Box 555, Philadelphia, PA 19122',
    ].join('\n');

    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
      async stream(req, consumer) {
        const hit =
          req.url === PA_PHILA_BOE_INDEX_URL
            ? { body: indexHtml, ct: 'text/html' }
            : req.url === pdfUrl
              ? { body: '%PDF-1.4 stub', ct: 'application/pdf' }
              : null;
        if (hit === null) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const bytes = Buffer.from(hit.body, 'utf8');
        const outcome = await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: hit.ct,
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

    const bucket = createMemoryBucket();
    const ctx = {
      run: { ...filingsRunContext({ bucket, now: new Date('2026-12-31T12:00:00.000Z') }), fetcher },
      parse: EMPTY_PARSE_CTX,
      previous: null,
    };

    const snap1 = await fetchPhilaBoeCandidates(ctx, {
      extractText: () => Promise.resolve(samplePdfLines),
    });
    expect(snap1).not.toBeNull();
    if (snap1 === null) return;

    const rawBytes = await bucket.getBytes(snap1.bodyKey);
    expect(rawBytes).not.toBeNull();
    if (rawBytes === null) return;
    const rawText = new TextDecoder().decode(rawBytes);
    expect(rawText).not.toContain('900 Pine St');
    expect(rawText).not.toContain('Sample PO Box 555');
    expect(rawText).not.toContain('samir@example.invalid');
    expect(rawText).not.toContain('215-555-0190');

    const parsed = parsePhilaBoeCandidates(rawBytes, EMPTY_PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    for (const item of parsed.rows) {
      expect(item.row.status).toBe('committee_registered');
      expect(item.row.status).not.toBe('filed');
      expect(item.row.election_date).toBe('2027-11-02');
      expect(item.row.jurisdiction_text).toBe('Philadelphia');
    }

    // Same-day second run returns null (idempotent!).
    const snap2 = await fetchPhilaBoeCandidates(
      {
        ...ctx,
        previous: {
          url: snap1.url,
          rawKey: snap1.bodyKey,
          sha256: snap1.sha256,
          etag: null,
          lastModified: null,
          fetchedAt: snap1.fetchedAt,
        },
      },
      { extractText: () => Promise.resolve(samplePdfLines) },
    );
    expect(snap2).toBeNull();
  });

  it('attaches wrapped (District N) continuation lines to the previous candidate instead of emitting a bogus row', () => {
    const wrappedPdf = [
      'Filings of Candidate Information Forms for 2027 Election',
      'City Council (District)',
      'Alex Mercer\tCity Council\tD\t2027\tFriends of Alex\talex@example.invalid\tSam Terry',
      '(District 1)\tMercer Committee',
      '1',
      'Alex Mercer withdrew from race on 11/25/26, reentered on 11/28/26.',
      'As of 12/30/26',
    ].join('\n');

    const parsed = parsePhilaBoePdfText(wrappedPdf, {
      sourceUrl: 'https://www.phila.gov/media/20261230101514/BOE-candidate-information-2027.pdf',
      electionYear: 2027,
    });
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]).toMatchObject({
      candidateName: 'Alex Mercer',
      office: 'City Council',
      district: 'District 1',
      party: 'D',
    });
  });
});
