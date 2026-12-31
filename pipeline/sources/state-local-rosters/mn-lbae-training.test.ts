import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MN_LBAE_LANDING_URL,
  MN_LBAE_TRAINING,
  MN_LBAE_TRAINING_KEY,
  SOURCE_IDS,
  classifyMnLbaeEntries,
  corroborateMnLbaeLeads,
  decodeMnLbaeTableRows,
  discoverMnLbaeSpreadsheetUrl,
  mnLbaeJoinKey,
  parseMnLbaeRows,
  readMnLbaeTraining,
} from './mn-lbae-training.ts';

function makeFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  routes: Readonly<Record<string, string>>,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const body = routes[req.url];
      if (body === undefined) {
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 404,
          contentType: 'text/html',
          bytes: 0,
          aborted: false,
        };
      }
      const bytes = Buffer.from(body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('mn-lbae-training full Minnesota Revenue trained members list reader', () => {
  it('discovers the LBAE spreadsheet link from the Minnesota Revenue landing page', () => {
    expect(SOURCE_IDS).toEqual(['mn-lbae-training']);
    expect(MN_LBAE_TRAINING.key).toBe(MN_LBAE_TRAINING_KEY);

    const html = `
      <html><body>
        <a href="/document/lbae-trained-members-list-2026.xlsx">Trained Members List (December 17, 2026)</a>
        <a href="/document/other-guide.pdf">Guide</a>
      </body></html>
    `;
    expect(discoverMnLbaeSpreadsheetUrl(html)).toBe(
      'https://www.revenue.state.mn.us/document/lbae-trained-members-list-2026.xlsx',
    );
    expect(mnLbaeJoinKey('Stearns County', 'Sample Lake Township')).toBe('stearns|sample lake');
  });

  it('seats 2029/2030 certifications directly before 2027-03-09, holds older entries for second proof, and strips PII', () => {
    const htmlXls = `
      <table>
        <tr>
          <th>County</th><th>Municipality</th><th>First Name</th><th>Last Name</th>
          <th>Title</th><th>Certification Expiration</th><th>Email</th><th>Phone</th>
        </tr>
        <tr>
          <td>Stearns</td><td>Sample Lake Township</td><td>Avery</td><td>Vance</td>
          <td>Supervisor</td><td>07/01/2029</td><td>avery@example.org</td><td>555-0191</td>
        </tr>
        <tr>
          <td>Stearns</td><td>Sample Lake Township</td><td>Jordan</td><td>Mercer</td>
          <td>Supervisor</td><td>07/01/2030</td><td>jordan@example.org</td><td>555-0192</td>
        </tr>
        <tr>
          <td>Stearns</td><td>Sample Lake Township</td><td>Elena</td><td>Brooks</td>
          <td>Supervisor</td><td>07/01/2027</td><td>elena@example.org</td><td>555-0193</td>
        </tr>
        <tr>
          <td>Todd</td><td>Pine City</td><td>Devon</td><td>Caldwell</td>
          <td>Mayor</td><td>07/01/2029</td><td>devon@example.org</td><td>555-0194</td>
        </tr>
        <tr>
          <td>Todd</td><td>Pine City</td><td>Samira</td><td>Patel</td>
          <td>County Assessor</td><td>07/01/2030</td><td>samira@example.org</td><td>555-0195</td>
        </tr>
      </table>
    `;
    const rows = decodeMnLbaeTableRows(Buffer.from(htmlXls, 'utf8'));
    const entries = parseMnLbaeRows(rows);
    // County Assessor must be excluded.
    expect(entries).toHaveLength(4);
    expect(entries.some((e) => e.holder.full === 'Samira Patel')).toBe(false);

    const beforeVote = classifyMnLbaeEntries(entries, {
      today: '2026-12-30',
      sourceUrl: 'https://www.revenue.state.mn.us/document/lbae.xls',
      expectFullStatewideList: true,
    });
    expect(beforeVote.lowRowCountAlarm).toBe(true);
    expect(beforeVote.seatedRows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Devon Caldwell',
      'Jordan Mercer',
    ]);
    expect(beforeVote.leadsNeedingSecondProof.map((l) => l.holder.full)).toEqual(['Elena Brooks']);
    expect(beforeVote.seatedRows.every((r) => !r.quote.includes('555-019'))).toBe(true);

    // Corroborate Elena Brooks with a county list second proof.
    const corroborated = corroborateMnLbaeLeads(
      beforeVote.leadsNeedingSecondProof,
      [
        {
          county: 'Stearns County',
          unitName: 'Sample Lake Township',
          fullName: 'Elena Brooks',
          proofLabel: 'Stearns County township list',
        },
      ],
      { today: '2026-12-30', sourceUrl: 'https://www.revenue.state.mn.us/document/lbae.xls' },
    );
    expect(corroborated).toHaveLength(1);
    expect(corroborated[0]?.holder?.full).toBe('Elena Brooks');
    expect(corroborated[0]?.quote).toContain('corroborated: Stearns County township list');

    // On/after 2027-03-09 (town election), EVERY township entry requires a second paper!
    const afterTownVote = classifyMnLbaeEntries(entries, {
      today: '2027-03-09',
      sourceUrl: 'https://www.revenue.state.mn.us/document/lbae.xls',
    });
    expect(afterTownVote.seatedRows.map((r) => r.holder?.full)).toEqual(['Devon Caldwell']);
    expect(afterTownVote.leadsNeedingSecondProof.map((l) => l.holder.full).sort()).toEqual([
      'Avery Vance',
      'Elena Brooks',
      'Jordan Mercer',
    ]);
  });

  it('fetches the landing page, downloads the spreadsheet, and raises a low-row-count alarm on truncated files', async () => {
    const bucket = createMemoryBucket();
    const sheetUrl = 'https://www.revenue.state.mn.us/document/lbae-2026.xls';
    const fetcher = makeFetcher(bucket, {
      [MN_LBAE_LANDING_URL]: `<a href="${sheetUrl}">Trained Members List</a>`,
      [sheetUrl]: [
        'County,Municipality,Name,Title,Expiration',
        'Morrison,Cedar Township,Avery Vance,Supervisor,2029-07-01',
        'Morrison,Cedar Township,Elena Brooks,Supervisor,2027-07-01',
      ].join('\n'),
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const read = await readMnLbaeTraining(ctx, {
      secondProofs: [
        {
          county: 'Morrison',
          unitName: 'Cedar Township',
          fullName: 'Elena Brooks',
          proofLabel: 'Morrison County roster',
        },
      ],
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => r.holder?.full).sort()).toEqual(['Avery Vance', 'Elena Brooks']);
      expect(read.unreadLines.some((l) => l.includes('low-row-count alarm'))).toBe(true);
    }
  });
});
