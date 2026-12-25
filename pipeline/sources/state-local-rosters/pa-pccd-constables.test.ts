import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PA_PCCD_CONSTABLES,
  PA_PCCD_CONSTABLES_URL,
  buildPccdSearchPostBody,
  parsePaPccdConstablesHtml,
  readPaPccdConstables,
} from './pa-pccd-constables.ts';

const SEARCH_FORM_HTML = `<!doctype html>
<html>
  <body>
    <form method="post" action="ConstableFinder.aspx">
      <input type="hidden" name="__VIEWSTATE" value="abc123" />
      <input type="hidden" name="__VIEWSTATEGENERATOR" value="GEN01" />
      <input type="hidden" name="__EVENTVALIDATION" value="val999" />
      <input type="submit" name="ctl00$MainContent$btnSearch" value="Search" />
    </form>
  </body>
</html>`;

const RESULTS_HTML = `<!doctype html>
<html>
  <body>
    <table id="gvConstables">
      <tr>
        <th>County</th>
        <th>Last Name</th>
        <th>First Name</th>
        <th>Position Type</th>
        <th>Status</th>
        <th>Municipality</th>
        <th>Ward</th>
        <th>Phone</th>
        <th>Email</th>
        <th>Address</th>
      </tr>
      <tr>
        <td>Berks</td>
        <td>MILLER</td>
        <td>DAVID A.</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Kutztown Borough</td>
        <td></td>
        <td>610-555-0101</td>
        <td>dmiller@example.test</td>
        <td>123 Main St, Kutztown, PA 19530</td>
      </tr>
      <tr>
        <td>Berks</td>
        <td>JONES</td>
        <td>ROBERT</td>
        <td>Deputy Constable</td>
        <td>Active</td>
        <td>Kutztown Borough</td>
        <td></td>
        <td>610-555-0102</td>
        <td>rjones@example.test</td>
        <td>456 Oak Ave</td>
      </tr>
      <tr>
        <td>Allegheny</td>
        <td>NOVAK</td>
        <td>SARAH</td>
        <td>Elected Constable</td>
        <td>Active</td>
        <td>Mount Lebanon Township</td>
        <td>Ward 2</td>
        <td>412-555-0199</td>
        <td>snovak@example.test</td>
        <td>789 Pine Rd</td>
      </tr>
      <tr>
        <td>Allegheny</td>
        <td>PEREZ</td>
        <td>CARLOS</td>
        <td>Constable</td>
        <td>Revoked</td>
        <td>Dormont Borough</td>
        <td></td>
        <td>412-555-0198</td>
        <td>cperez@example.test</td>
        <td>11 Elm St</td>
      </tr>
      <tr>
        <td>Lancaster</td>
        <td>WEAVER</td>
        <td>HANNAH</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Lititz Borough</td>
        <td></td>
        <td>717-555-0111</td>
        <td>hweaver@example.test</td>
        <td>22 Cedar Ln</td>
      </tr>
      <tr>
        <td>Lancaster</td>
        <td>STOLTZFUS</td>
        <td>ELI</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Lititz Borough</td>
        <td></td>
        <td>717-555-0112</td>
        <td>estoltzfus@example.test</td>
        <td>24 Cedar Ln</td>
      </tr>
      <tr>
        <td>Philadelphia</td>
        <td>SMITH</td>
        <td>JORDAN</td>
        <td>Constable</td>
        <td>Active</td>
        <td>Philadelphia City</td>
        <td>Ward 1</td>
        <td>215-555-0100</td>
        <td>jsmith@example.test</td>
        <td>100 Market St</td>
      </tr>
      <tr>
        <td>McKean</td>
        <td>ANDERSON</td>
        <td>GRACE</td>
        <td>Constable</td>
        <td>Active</td>
        <td></td>
        <td></td>
        <td>814-555-0155</td>
        <td>ganderson@example.test</td>
        <td>PO Box 42</td>
      </tr>
    </table>
  </body>
</html>`;

describe('Pennsylvania PCCD certified constables adapter', () => {
  it('extracts WebForms hidden inputs and search button for blank POST replay', () => {
    const body = buildPccdSearchPostBody(SEARCH_FORM_HTML);
    expect(body).not.toBeNull();
    const params = new URLSearchParams(body ?? '');
    expect(params.get('__VIEWSTATE')).toBe('abc123');
    expect(params.get('__VIEWSTATEGENERATOR')).toBe('GEN01');
    expect(params.get('__EVENTVALIDATION')).toBe('val999');
    expect(params.get('ctl00$MainContent$btnSearch')).toBe('Search');
  });

  it('keeps only active elected constables, drops deputies/revoked/Philadelphia, enforces 1-seat municipality cap, and strips all PII', () => {
    const parsed = parsePaPccdConstablesHtml(RESULTS_HTML, {
      sourceUrl: PA_PCCD_CONSTABLES_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedDeputies).toBe(1);

    // Lititz Borough had 2 active constables for 1 seat, so only that over-subscribed borough is dropped.
    expect(
      parsed?.rows.map((r) => [
        r.unit.county ?? r.unit.name,
        r.unit.name,
        r.unit.kind,
        r.seat,
        r.holder?.full,
        r.selection,
      ]),
    ).toEqual([
      ['Allegheny', 'Mount Lebanon', 'township', 'Ward 2', 'Sarah Novak', 'elected'],
      ['Berks', 'Kutztown', 'borough', null, 'David A. Miller', 'elected'],
      ['McKean County', 'McKean County', 'county', null, 'Grace Anderson', 'elected'],
    ]);

    expect(parsed?.unread).toContain('oversubscribed_constable_seat:lancaster|borough|lititz|:2');

    // Zero PII: no phones, emails, or street addresses appear anywhere in emitted rows.
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(/555-|example\.test|Main St|Oak Ave|Pine Rd|PO Box/iu);
  });

  it('streams GET then POST strictly with transientStream: true through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream, never fetch')),
      download: () => Promise.reject(new Error('must use transientStream, never download')),
      async stream(req, consume) {
        requests.push(req);
        const body = req.method === 'POST' ? RESULTS_HTML : SEARCH_FORM_HTML;
        const buf = Buffer.from(body, 'utf8');
        const outcome = await consume(Readable.from([buf]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const read = await readPaPccdConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') }),
    );
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => r.transientStream === true && r.class === 'adapter')).toBe(true);
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST']);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: PA_PCCD_CONSTABLES.key,
      counts: { documents: 2, rows: 3, holders: 3, droppedContact: 0, unread: 1 },
    });
  });

  it('reports host refusal cleanly when PCCD answers 403', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    };

    const read = await readPaPccdConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') }),
    );
    expect(read).toEqual({
      kind: 'refused',
      directory: PA_PCCD_CONSTABLES.key,
      url: PA_PCCD_CONSTABLES_URL,
      status: 403,
    });
  });
});
