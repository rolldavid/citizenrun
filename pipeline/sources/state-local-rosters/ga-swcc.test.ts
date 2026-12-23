import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  GA_SWCC_SUPERVISORS,
  GA_SWCC_URL,
  parseGaSwccSupervisors,
  readGaSwccSupervisors,
} from './ga-swcc.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table>
  <tr>
    <th>COUNTY</th>
    <th>DISTRICT</th>
    <th>FIRST NAME</th>
    <th>LAST&nbsp; NAME</th>
    <th>DISTRICT OFFICE HELD</th>
    <th>ELECTED(e) APPOINTED(a)</th>
  </tr>
  <tr>
    <td>Pinecrest</td>
    <td>Riverbend</td>
    <td>Alex</td>
    <td>Rivera</td>
    <td>Chairman</td>
    <td>(e)</td>
  </tr>
  <tr>
    <td>Pinecrest</td>
    <td>Riverbend</td>
    <td>Morgan</td>
    <td>Lee</td>
    <td>Vice-Chair</td>
    <td>(a)</td>
  </tr>
  <tr>
    <td>Oakvale</td>
    <td>Riverbend</td>
    <td>Casey</td>
    <td>Patel Jr.</td>
    <td>&nbsp;</td>
    <td>(e)</td>
  </tr>
  <tr>
    <td>Oakvale</td>
    <td>Riverbend</td>
    <td>&nbsp;</td>
    <td>vacant</td>
    <td>&nbsp;</td>
    <td>(e)</td>
  </tr>
  <tr>
    <td>Meadow</td>
    <td>Blue Ridge</td>
    <td>Jordan</td>
    <td>Kim</td>
    <td>Secretary,Treasurer</td>
    <td>(e)</td>
  </tr>
</table>
</body></html>`;

describe('Georgia SWCC elected district supervisors', () => {
  it('retains only elected non-vacant supervisors and excludes appointed and vacant rows', () => {
    const res = parseGaSwccSupervisors(SAMPLE_HTML, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(3);
    expect(res.counts.holders).toBe(3);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(0);

    expect(res.rows.map((r) => [r.unit.name, r.unit.county, r.holder?.full, r.role])).toEqual([
      [
        'Blue Ridge Soil and Water Conservation District',
        'Meadow County',
        'Jordan Kim',
        'Secretary, Treasurer',
      ],
      ['Riverbend Soil and Water Conservation District', 'Oakvale County', 'Casey Patel Jr.', null],
      [
        'Riverbend Soil and Water Conservation District',
        'Pinecrest County',
        'Alex Rivera',
        'Chairman',
      ],
    ]);
    expect(res.rows[0]?.selection).toBe('elected');
    expect(res.rows[0]?.officeTitle).toBe('Supervisor, Meadow County');
  });

  it('returns format when expected table headers are absent', () => {
    expect(parseGaSwccSupervisors('<html><body><p>Empty</p></body></html>', '2026-12-22')).toEqual({
      kind: 'format',
      directory: GA_SWCC_SUPERVISORS.key,
      url: GA_SWCC_URL,
    });
  });

  it('reads through the fetcher cleanly', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [GA_SWCC_URL]: { body: SAMPLE_HTML, contentType: 'text/html' },
      }),
      now: new Date('2026-12-22T12:00:00Z'),
    });
    const res = await readGaSwccSupervisors(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') expect(res.rows).toHaveLength(3);
  });
});
