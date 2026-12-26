import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { txCountyPartyUnitKey, txCountyPartyUnitName } from './tx-county-party.ts';
import {
  TX_BRAZORIA_DEM_CFG,
  TX_CALDWELL_GOP_CFG,
  TX_LLANO_GOP_CFG,
  parseBrazoriaDemParty,
  parseCaldwellGopParty,
  parseGraysonDemParty,
  parseJeffersonDemParty,
  parseKerrDemParty,
  parseLlanoGopParty,
  parseParkerDemParty,
  readTxPartyBatch3,
  txPartyBatch3Fallback,
} from './tx-party-batch3.ts';

const today = '2026-12-22';

function syntheticName(i: number): string {
  const a = String.fromCharCode(65 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `Jordan Sample${a}${b}`;
}

describe('tx-party-batch3 parsers', () => {
  it('parses Brazoria Democratic precinct chairs and skips blanks and unexpected terms', () => {
    const rows = Array.from({ length: 45 }, (_, i) => {
      const code = String(i + 1);
      const chair = i === 0 ? '' : i === 1 ? 'Vacant' : syntheticName(i);
      return `<tr><td>${code}</td><td>${chair}</td></tr>`;
    }).join('');
    const html = `<html><head><title>Precinct Chairs - Brazoria County Democratic Party</title></head>
      <body><table><tr><th>Precinct</th><th>Chair</th></tr>${rows}</table></body></html>`;

    const read = parseBrazoriaDemParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(43);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]).toMatchObject({
      directory: TX_BRAZORIA_DEM_CFG.key,
      party: 'democratic',
      seat: '0003',
      officeTitle: 'Precinct Chair, Precinct 0003',
    });
    expect(
      parseBrazoriaDemParty(
        html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'),
        today,
      ).kind,
    ).toBe('refused');
  });

  it('parses Jefferson Democratic precinct chairs and drops email and phone columns', () => {
    const rows = Array.from({ length: 65 }, (_, i) => {
      const code = String(i + 1);
      const chair = i % 2 === 0 ? '—' : syntheticName(i);
      return `<tr><td>${code}</td><td>36</td><td>22</td><td>3</td><td>7</td><td>${chair}</td><td>user${String(i)}@example.test</td><td>409-555-0100</td></tr>`;
    }).join('');
    const html = `<html><head><title>Precincts &amp; Precinct Chairs | Jefferson County Democratic Party</title></head>
      <body><table><thead><tr><th>Precinct</th><th>Congress</th><th>State House</th><th>State Senate</th><th>SBOE</th><th>Chair</th><th>Email</th><th>Phone</th></tr></thead>
      <tbody>${rows}</tbody></table></body></html>`;

    const read = parseJeffersonDemParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(32);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/example\.test|409-555/);
  });

  it('parses Parker Democratic precinct chair cards and ignores county chair and emails', () => {
    const cards = [
      `<div class="jltma-team-member-content"><h3 class="jltma-team-member-name">Casey Officer</h3><span class="jltma-team-member-designation">County Chair</span></div>`,
      ...Array.from({ length: 6 }, (_, i) => {
        const pct = 100 + i * 5;
        return `<div class="jltma-team-member-content"><h3 class="jltma-team-member-name">${syntheticName(i)}</h3><span class="jltma-team-member-designation">Precinct ${String(pct)}</span><p>member${String(i)}@example.test</p></div>`;
      }),
    ].join('');
    const html = `<html><head><title>Precinct Chairs - Parker County Democratic Party</title></head><body>${cards}</body></html>`;

    const read = parseParkerDemParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(6);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toContain('example.test');
    expect(JSON.stringify(read.rows)).not.toContain('Casey Officer');
  });

  it('parses Grayson Democratic precinct chairs and drops co-chair comma lines and secretary', () => {
    const html = `<html><head><title>Officers and Precinct Chairs - Grayson County Democratic Party</title></head><body>
      <p>101 Alex Demo<br />201 Robin Example<br />202 Taylor Sample<br />205 Morgan Alpha, Pat Beta<br />304 Casey Gamma<br />305 Jamie Delta<br />Sam Secretary, CEC Secretary</p>
      </body></html>`;

    const read = parseGraysonDemParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);
    expect(read.rows.map((r) => r.seat)).toEqual(['0101', '0201', '0202', '0304', '0305']);
    expect(read.counts.droppedContact).toBe(0);
  });

  it('parses Llano Republican precinct chairs from figcaptions and strips phones and emails', () => {
    const html = `<html><head><title>Llano County GOP Precinct Chairs - Llano County Republican Party</title></head><body>
      <figcaption class="wp-element-caption">Pat County<br><strong>Llano County Republican Chair</strong><br>512-555-0100<br><a href="mailto:chair@example.test">chair@example.test</a></figcaption>
      <figcaption class="wp-element-caption">VACANCY<br><strong>Chair,</strong> <strong>Precinct 101</strong></figcaption>
      <figcaption class="wp-element-caption">Alex Alpha<br><strong>Chair, Precinct 108</strong><br>325-555-0101<br><a href="mailto:a@example.test">a@example.test</a></figcaption>
      <figcaption class="wp-element-caption">Robin Beta<br><strong>Chair,</strong> <strong>Precinct 109</strong> &amp; <strong>Treasurer</strong><br>830-555-0102</figcaption>
      <figcaption class="wp-element-caption">Casey Gamma<br><strong>GOP Officer, Vice Chair</strong><br>830-555-0103</figcaption>
      </body></html>`;

    const read = parseLlanoGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => r.seat)).toEqual(['0108', '0109']);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/555-01|example\.test/);
  });

  it('parses Kerr Democratic precinct chairs and skips Open and Organizer cells', () => {
    const html = `<html><head><title>Officers and Precinct Chairs - Kerr County Democrats</title></head><body>
      <table>
        <tr><td>County Chair<br>Pat County</td><td>Vice Chair OPEN</td></tr>
        <tr><td>Precinct 101<br><a href="mailto:a@example.test">Alex Alpha</a></td><td>Precinct 202<br>Robin Beta</td></tr>
        <tr><td>Precinct 107: Open</td><td>Precinct 211: Open</td></tr>
        <tr><td>Precinct 109<br>Casey Gamma</td><td>Organizer for Precinct 215<br>Alex Alpha</td></tr>
        <tr><td>Precinct 119<br>OPEN</td><td>Precinct 303<br>Jamie Delta</td></tr>
      </table></body></html>`;

    const read = parseKerrDemParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => r.seat)).toEqual(['0101', '0202', '0109', '0303']);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toContain('example.test');
  });

  it('parses Caldwell Republican precinct chairs and skips party officers and vacancies', () => {
    const chairRows = Array.from({ length: 12 }, (_, i) => {
      const code = String(100 + i);
      const name = i % 3 === 0 ? 'Vacant' : syntheticName(i);
      return `<tr><td>Chair ${code}</td><td>${name}</td></tr>`;
    }).join('');
    const html = `<html><head><title>About – Caldwell County Republican Party of Texas</title></head><body>
      <table>
        <tr><th>Pct/Office</th><th>Name</th></tr>
        <tr><td>Chairman</td><td>Pat County</td></tr>
        <tr><td>Treasurer</td><td>${syntheticName(1)}</td></tr>
        <tr><td></td><td></td></tr>
        ${chairRows}
      </table></body></html>`;

    const read = parseCaldwellGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(8);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.directory).toBe(TX_CALDWELL_GOP_CFG.key);
  });

  it('stops on HTTP refusal and places verified seats into s09-local', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' as const }),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(`${today}T12:00:00Z`) });
    expect((await readTxPartyBatch3(ctx, TX_BRAZORIA_DEM_CFG)).kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);

    const unitKey = txCountyPartyUnitKey(TX_LLANO_GOP_CFG);
    const unitName = txCountyPartyUnitName(TX_LLANO_GOP_CFG);
    const districtKey = 'precinct:TX:48299:2990108';
    const html = `<html><head><title>${TX_LLANO_GOP_CFG.quotePrefix}</title></head><body>
      <figcaption class="wp-element-caption">Alex Alpha<br><strong>Chair, Precinct 108</strong></figcaption>
      <figcaption class="wp-element-caption">VACANCY<br><strong>Chair, Precinct 101</strong></figcaption>
      <figcaption class="wp-element-caption">VACANCY<br><strong>Chair, Precinct 102</strong></figcaption>
      <figcaption class="wp-element-caption">VACANCY<br><strong>Chair, Precinct 204</strong></figcaption>
      <figcaption class="wp-element-caption">Robin Beta<br><strong>Chair, Precinct 109</strong></figcaption>
      </body></html>`;
    const read = parseLlanoGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const holders = read.rows.map(directoryHolderOf).filter((h) => h !== null);

    const slug = 'tx-llano-rep-0108';
    const basePlacement = {
      rows: holders,
      units: [jurisdiction(unitKey, { state: 'TX', kind: 'party', name: unitName })],
      offices: [
        {
          slug,
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          label: null,
          seats: 1,
        },
      ],
      records: new Map([
        [
          slug,
          {
            title: `${unitName} Precinct Chair, Precinct 0108`,
            placeholder: false,
            district_key: districtKey,
            partisan: true,
          },
        ],
      ]),
      refs: [
        officeRef(slug, {
          jurisdiction_key: unitKey,
          jurisdiction_kind: 'party',
          office_type_id: 'party-precinct-committee',
          district_key: districtKey,
          county_geoid: TX_LLANO_GOP_CFG.fips,
          party: 'republican',
          ramp: 'precinct',
          template_key: 'precinct-chair',
          seats: 1,
          template_seats: 1,
          partisan: true,
          party_selection: 'primary_ballot',
          schedule: 'tx_party_primary',
          track_set: 'tx_party_office',
        }),
      ],
      outcomes: { [TX_LLANO_GOP_CFG.key]: 'ok' },
      checkedAt: `${today}T12:00:00.000Z`,
      today,
    };
    const placed = placeDirectoryRows(basePlacement);
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: slug,
      name: 'Alex Alpha',
      rosterParty: 'republican',
    });

    // Non-carried rows expire on day 8; carried rows stay through day 60 and expire on day 61
    expect(
      placeDirectoryRows({
        ...basePlacement,
        today: '2026-12-30',
        checkedAt: '2026-12-30T12:00:00.000Z',
        attemptedAt: { [TX_LLANO_GOP_CFG.key]: `${today}T12:00:00.000Z` },
      }).holdings,
    ).toEqual([]);
    for (const dayCheck of ['2026-12-30', '2027-02-20'] as const) {
      const carried = placeDirectoryRows({
        ...basePlacement,
        today: dayCheck,
        checkedAt: `${dayCheck}T12:00:00.000Z`,
        attemptedAt: { [TX_LLANO_GOP_CFG.key]: `${dayCheck}T12:00:00.000Z` },
        retainedChecks: { [TX_LLANO_GOP_CFG.key]: `${today}T12:00:00.000Z` },
        outcomes: { [TX_LLANO_GOP_CFG.key]: 'fetch_error' },
      });
      expect(carried.holdings, dayCheck).toHaveLength(1);
      expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
    }
    expect(
      placeDirectoryRows({
        ...basePlacement,
        today: '2027-02-21',
        checkedAt: '2027-02-21T12:00:00.000Z',
        attemptedAt: { [TX_LLANO_GOP_CFG.key]: '2027-02-21T12:00:00.000Z' },
        retainedChecks: { [TX_LLANO_GOP_CFG.key]: `${today}T12:00:00.000Z` },
        outcomes: { [TX_LLANO_GOP_CFG.key]: 'fetch_error' },
      }).holdings,
    ).toEqual([]);

    // Verify fallback yields to an existing incumbent
    const kept = txPartyBatch3Fallback(placed.holdings, [{ office_key: slug, until: null }], []);
    expect(kept).toHaveLength(0);

    // Verify live stream path succeeds with mocked stream
    const streamFetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: async (_req, consume) => {
        await consume(Readable.from([Buffer.from(html, 'utf8')]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: html.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: TX_LLANO_GOP_CFG.url,
          aborted: false,
          bytes: html.length,
        };
      },
    };
    const streamed = await readTxPartyBatch3(
      fixtureContext({ bucket, fetcher: streamFetcher, now: new Date(`${today}T12:00:00Z`) }),
      TX_LLANO_GOP_CFG,
    );
    expect(streamed.kind).toBe('ok');
  });
});
