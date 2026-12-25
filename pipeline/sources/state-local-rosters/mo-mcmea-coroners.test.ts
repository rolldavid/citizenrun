import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  MO_MCMEA_MEMBERS_URL,
  moMcmeaCoronerTitle,
  parseMoMcmeaMembersHtml,
  readMoMcmeaCoroners,
} from './mo-mcmea-coroners.ts';

const SAMPLE_HTML = `<!doctype html>
<html>
<body>
  <h1>MCMEA Members</h1>
  <table>
    <thead>
      <tr>
        <th>District</th>
        <th>County</th>
        <th>First Name</th>
        <th>Last Name</th>
        <th>Title</th>
        <th>Phone</th>
        <th>Email</th>
      </tr>
    </thead>
    <tbody>
      <tr><td>SW</td><td>Barry</td><td>Gary</td><td>Swearingen</td><td>Coroner</td><td>(417) 555-0101</td><td>gary@example.org</td></tr>
      <tr><td>SW</td><td>Barry</td><td>Jordan</td><td>Helper</td><td>Deputy Coroner</td><td>(417) 555-0102</td><td>deputy@example.org</td></tr>
      <tr><td>C</td><td>Saline</td><td>Willie</td><td>Harlow</td><td>Coroner</td><td>(660) 555-0103</td><td>willie@example.org</td></tr>
      <tr><td>N</td><td>Sullivan</td><td>Casey</td><td>Reed</td><td>Coroner</td><td>(660) 555-0104</td><td>casey@example.org</td></tr>
      <tr><td>C</td><td>Boone</td><td>Alex</td><td>Doctor</td><td>Coroner</td><td>(573) 555-0105</td><td>me@example.org</td></tr>
      <tr><td>NW</td><td>DeKalb</td><td>Morgan</td><td>Keller</td><td>Chief Deputy Coroner</td><td>(816) 555-0106</td><td>m@example.org</td></tr>
      <tr><td>SE</td><td>Scott</td><td>Sam</td><td>One</td><td>Coroner</td><td>(573) 555-0107</td><td>s1@example.org</td></tr>
      <tr><td>SE</td><td>Scott</td><td>Pat</td><td>Two</td><td>Coroner</td><td>(573) 555-0108</td><td>s2@example.org</td></tr>
    </tbody>
  </table>
</body>
</html>`;

describe('Missouri MCMEA county coroner reader', () => {
  it('keeps strictly exact Coroner rows in elected-coroner counties, strips contact PII, and rejects deputies and ambiguous counties', () => {
    const parsed = parseMoMcmeaMembersHtml(SAMPLE_HTML, {
      sourceUrl: MO_MCMEA_MEMBERS_URL,
      readOn: '2026-12-25',
    });

    expect(parsed.alarm).toBeNull();
    expect(parsed.skippedNonCoroner).toBe(2);
    expect(parsed.skippedMedicalExaminerCounty).toBe(1);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Barry County', 'Coroner', 'Gary Swearingen'],
      ['Saline County', 'Coroner', 'Willie Harlow'],
      ['Sullivan County', 'Coroner', 'Casey Reed'],
    ]);

    // Trace directly to modeled office title in data/templates/mo/counties.yaml
    expect(moMcmeaCoronerTitle('Barry County', 'Coroner')).toBe('Barry County Coroner');
    expect(moMcmeaCoronerTitle('Boone County', 'Coroner')).toBeNull();
    expect(moMcmeaCoronerTitle('Barry County', 'Deputy Coroner')).toBeNull();

    // Ambiguous county with two distinct coroners (Scott County) must be excluded
    expect(parsed.rows.some((r) => r.unit.name === 'Scott County')).toBe(false);
    expect(parsed.unread.some((u) => u.includes('Scott County|ambiguous_coroners'))).toBe(true);

    // Zero private phone or email leakage
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/555-01|example\.org/iu);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('tracks ETag/Last-Modified/SHA-256 changes and retains last-good rows on fetch error or sudden drop', async () => {
    const bucket = createMemoryBucket();
    const okCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-25T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [MO_MCMEA_MEMBERS_URL]: {
          body: SAMPLE_HTML,
          contentType: 'text/html; charset=utf-8',
        },
      }),
    });

    const first = await readMoMcmeaCoroners(okCtx);
    expect(first.read.kind).toBe('ok');
    expect(first.retainedPrevious).toBe(false);
    expect(first.change?.changed).toBe(true);
    expect(first.change?.contentHash).toMatch(/^[a-f0-9]{64}$/u);
    if (first.read.kind !== 'ok') throw new Error('expected ok');

    const secondSame = await readMoMcmeaCoroners(okCtx, {
      priorHash: first.change?.contentHash ?? null,
    });
    expect(secondSame.change?.changed).toBe(false);

    // On fetch error, retain last-good rows and raise alarm
    const failedCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-26T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [MO_MCMEA_MEMBERS_URL]: { kind: 'error', status: 503, reason: 'http_status' },
      }),
    });
    const retained = await readMoMcmeaCoroners(failedCtx, {
      previousRows: first.read.rows,
    });
    expect(retained.retainedPrevious).toBe(true);
    expect(retained.alarm).toContain('retained_last_good');
    expect(retained.read.kind === 'ok' && retained.read.rows).toHaveLength(3);
  });
});
