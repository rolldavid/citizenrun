import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  ND_AUDITORS_URL,
  ND_COUNTY_AUDITORS,
  ndCountyAuditorTitle,
  parseNdCountyAuditors,
  readNdCountyAuditors,
} from './nd-auditors.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table>
  <thead>
    <tr>
      <th>COUNTY NUMBER</th>
      <th>COUNTY NAME</th>
      <th>AUDITOR</th>
      <th>PHONE/FAX/EMAIL</th>
      <th>ADDRESS</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>01</td>
      <td>Cedar</td>
      <td>Alex Rivera</td>
      <td>Ph - (701) 555-0101<br>auditor@cedar.example</td>
      <td>100 Main Ave<br>Oakridge, ND 58001</td>
    </tr>
    <tr>
      <td>02</td>
      <td>Meadow</td>
      <td>Morgan (Blake) Lee</td>
      <td>Ph - (701) 555-0102</td>
      <td>200 Oak St<br>Clearview, ND 58002</td>
    </tr>
    <tr>
      <td>03</td>
      <td>Prairie</td>
      <td>Vacant</td>
      <td>Ph - (701) 555-0103</td>
      <td>300 Elm Rd</td>
    </tr>
  </tbody>
</table>
</body></html>`;

describe('North Dakota SOS county auditors', () => {
  it('parses sitting county auditors while discarding phones, emails, addresses, and vacant rows', () => {
    const res = parseNdCountyAuditors(SAMPLE_HTML, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.holders).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cedar County', 'County Auditor', 'Alex Rivera'],
      ['Meadow County', 'County Auditor', 'Morgan (Blake) Lee'],
    ]);
    expect(JSON.stringify(res.rows)).not.toContain('555-0101');
    expect(JSON.stringify(res.rows)).not.toContain('100 Main Ave');
  });

  it('builds exact canonical county auditor office titles', () => {
    expect(ndCountyAuditorTitle('Cedar County', 'County Auditor')).toBe('Cedar County Auditor');
    expect(ndCountyAuditorTitle('Cedar County', 'Sheriff')).toBeNull();
    expect(ndCountyAuditorTitle('Cedar', 'County Auditor')).toBeNull();
  });

  it('returns format on unexpected HTML and fetches cleanly via RunContext', async () => {
    expect(parseNdCountyAuditors('<html><body>No table</body></html>', '2026-12-22')).toEqual({
      kind: 'format',
      directory: ND_COUNTY_AUDITORS.key,
      url: ND_AUDITORS_URL,
    });
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [ND_AUDITORS_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-22T12:00:00Z'),
    });
    const res = await readNdCountyAuditors(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') expect(res.rows).toHaveLength(2);
  });

  it('holds unverified auditor rows on/after Apr 1 handover and keeps winner-verified counties', () => {
    const held = parseNdCountyAuditors(SAMPLE_HTML, '2027-04-01');
    expect(held.kind).toBe('not_found');

    const verified = parseNdCountyAuditors(SAMPLE_HTML, '2027-04-01', {
      winners: [
        { county: 'Cedar County', officeTitle: 'County Auditor', winnerName: 'Alex Rivera' },
        { county: 'Meadow County', officeTitle: 'County Auditor', winnerName: 'New Auditor' },
      ],
    });
    expect(verified.kind).toBe('ok');
    if (verified.kind === 'ok') {
      expect(verified.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Cedar County', 'Alex Rivera'],
      ]);
    }
  });
});
