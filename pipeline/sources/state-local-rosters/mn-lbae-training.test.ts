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

  it('decodes legacy binary OLE2/BIFF8 .xls workbooks strictly in memory', () => {
    const biffRecord = (id: number, payload: Uint8Array): Uint8Array => {
      const out = new Uint8Array(4 + payload.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint16(0, id, true);
      dv.setUint16(2, payload.byteLength, true);
      out.set(payload, 4);
      return out;
    };
    const bof = (substream: number): Uint8Array => {
      const p = new Uint8Array(16);
      const dv = new DataView(p.buffer);
      dv.setUint16(0, 0x0600, true);
      dv.setUint16(2, substream, true);
      return biffRecord(0x0809, p);
    };
    const labelCell = (row: number, col: number, text: string): Uint8Array => {
      const strBytes = Buffer.from(text, 'latin1');
      const p = new Uint8Array(9 + strBytes.byteLength);
      const dv = new DataView(p.buffer);
      dv.setUint16(0, row, true);
      dv.setUint16(2, col, true);
      dv.setUint16(6, strBytes.byteLength, true);
      p[8] = 0;
      p.set(strBytes, 9);
      return biffRecord(0x0204, p);
    };
    const sheetRows = [
      ['County', 'Municipality', 'Name', 'Title', 'Expiration'],
      ['Otter Tail', 'Maple Grove Township', 'Avery Vance', 'Supervisor', '07/01/2029'],
      ['Otter Tail', 'Maple Grove Township', 'Jordan Mercer', 'Supervisor', '07/01/2030'],
    ];
    const sheetParts: Uint8Array[] = [bof(0x0010)];
    sheetRows.forEach((r, rIdx) => {
      r.forEach((val, cIdx) => {
        sheetParts.push(labelCell(rIdx, cIdx, val));
      });
    });
    sheetParts.push(biffRecord(0x000a, new Uint8Array(0)));
    const sheetBytes = Buffer.concat(sheetParts);

    const sheetName = Buffer.from('Trained', 'latin1');
    const bsPayload = new Uint8Array(8 + sheetName.byteLength);
    bsPayload[6] = sheetName.byteLength;
    bsPayload[7] = 0;
    bsPayload.set(sheetName, 8);
    const globalsHead = bof(0x0005);
    const eofRec = biffRecord(0x000a, new Uint8Array(0));
    const sheetOffset = globalsHead.byteLength + (4 + bsPayload.byteLength) + eofRec.byteLength;
    new DataView(bsPayload.buffer).setUint32(0, sheetOffset, true);
    const workbookStream = Buffer.concat([
      globalsHead,
      biffRecord(0x0085, bsPayload),
      eofRec,
      sheetBytes,
    ]);

    // Wrap Workbook stream in a minimal valid v3 OLE2 compound file.
    const sectorSize = 512;
    const dataSectors = Math.max(1, Math.ceil(workbookStream.byteLength / sectorSize));
    const cfb = new Uint8Array((2 + dataSectors + 1) * sectorSize);
    const dv = new DataView(cfb.buffer);
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    dv.setUint16(0x18, 0x003e, true);
    dv.setUint16(0x1a, 0x0003, true);
    dv.setUint16(0x1c, 0xfffe, true);
    dv.setUint16(0x1e, 9, true);
    dv.setUint16(0x20, 6, true);
    dv.setUint32(0x2c, 1, true);
    dv.setUint32(0x30, 1, true);
    dv.setUint32(0x38, 0, true);
    dv.setUint32(0x3c, 0xfffffffe, true);
    dv.setUint32(0x44, 0xfffffffe, true);
    dv.setUint32(0x4c, 0, true);
    for (let i = 1; i < 109; i += 1) dv.setUint32(0x4c + i * 4, 0xffffffff, true);
    // FAT at sector 0 (offset 512)
    for (let i = 0; i < 128; i += 1) dv.setUint32(sectorSize + i * 4, 0xffffffff, true);
    dv.setUint32(sectorSize + 0, 0xfffffffd, true);
    dv.setUint32(sectorSize + 4, 0xfffffffe, true);
    for (let k = 0; k < dataSectors; k += 1) {
      dv.setUint32(sectorSize + (2 + k) * 4, k + 1 < dataSectors ? 2 + k + 1 : 0xfffffffe, true);
    }
    // Directory at sector 1 (offset 1024)
    const dirOff = 2 * sectorSize;
    const writeName = (off: number, s: string) => {
      const b = Buffer.from(`${s}\0`, 'utf16le');
      cfb.set(b, off);
      dv.setUint16(off + 0x40, b.byteLength, true);
    };
    writeName(dirOff, 'Root Entry');
    cfb[dirOff + 0x42] = 5;
    dv.setUint32(dirOff + 0x74, 0xfffffffe, true);
    writeName(dirOff + 128, 'Workbook');
    cfb[dirOff + 128 + 0x42] = 2;
    dv.setUint32(dirOff + 128 + 0x74, 2, true);
    dv.setUint32(dirOff + 128 + 0x78, workbookStream.byteLength, true);
    cfb.set(workbookStream, 3 * sectorSize);

    const decoded = decodeMnLbaeTableRows(cfb);
    const entries = parseMnLbaeRows(decoded);
    expect(
      entries.map((e) => [e.county, e.unitName, e.holder.full, e.certificationEndYear]),
    ).toEqual([
      ['Otter Tail', 'Maple Grove Township', 'Avery Vance', 2029],
      ['Otter Tail', 'Maple Grove Township', 'Jordan Mercer', 2030],
    ]);
  });
});
