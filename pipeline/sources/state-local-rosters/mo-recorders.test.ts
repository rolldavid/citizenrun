import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MO_RECORDERS,
  MO_RECORDERS_URL,
  moRecorderTitle,
  parseMoRecordersHtml,
  readMoRecorders,
} from './mo-recorders.ts';

const DAY = '2026-12-25';

describe("Recorders' Association of Missouri directory", () => {
  it('parses standalone recorders and combined circuit clerks without retaining contact PII', () => {
    const html = `
      <table>
        <tr><th>County</th><th>Recorder</th><th>Title</th><th>Phone</th><th>Email</th></tr>
        <tr><td>Adair</td><td>Pat Example</td><td>Recorder of Deeds</td><td>555-0101</td><td>pat@example.gov</td></tr>
        <tr><td>Atchison</td><td>Jamie Combined</td><td>Circuit Clerk &amp; Ex-Officio Recorder</td><td>555-0102</td><td>jamie@example.gov</td></tr>
        <tr><td>St. Charles</td><td>Morgan River</td><td>Recorder of Deeds</td><td>555-0103</td><td>morgan@example.gov</td></tr>
        <tr><td>Ste. Genevieve</td><td>Taylor Historic</td><td>Recorder of Deeds</td><td>555-0104</td><td>taylor@example.gov</td></tr>
        <tr><td>DeKalb</td><td>Casey Prairie</td><td>Circuit Clerk and Ex-Officio Recorder</td><td>555-0105</td><td>casey@example.gov</td></tr>
        <tr><td>Boone</td><td>Vacant</td><td>Recorder of Deeds</td><td>555-0106</td><td></td></tr>
      </table>
    `;
    const parsed = parseMoRecordersHtml(html, { sourceUrl: MO_RECORDERS_URL, readOn: DAY }, 3);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.standalone).toBe(3);
    expect(parsed.combined).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Adair County', 'Recorder of Deeds', 'Pat Example', null],
      ['Atchison County', 'Circuit Clerk & Ex-Officio Recorder of Deeds', 'Jamie Combined', null],
      ['DeKalb County', 'Circuit Clerk & Ex-Officio Recorder of Deeds', 'Casey Prairie', null],
      ['St. Charles County', 'Recorder of Deeds', 'Morgan River', null],
      ['Ste. Genevieve County', 'Recorder of Deeds', 'Taylor Historic', null],
    ]);
    expect(parsed.unread).toEqual(['Boone County | Vacant']);
    expect(JSON.stringify(parsed.rows)).not.toMatch(/@|555-/);

    expect(moRecorderTitle('Adair County', 'Recorder of Deeds')).toBe(
      'Adair County Recorder of Deeds',
    );
    expect(moRecorderTitle('Atchison County', 'Circuit Clerk & Ex-Officio Recorder of Deeds')).toBe(
      'Atchison County Circuit Clerk and Ex-Officio Recorder of Deeds',
    );
  });

  it('enforces minimum county threshold and reads cleanly via readMoRecorders', async () => {
    const rowsHtml = Array.from({ length: 100 }, (_, i) => {
      const idx = i + 1;
      const title = idx <= 15 ? 'Circuit Clerk &amp; Ex-Officio Recorder' : 'Recorder of Deeds';
      const suffix =
        String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26));
      return `<tr><td>County${suffix}</td><td>Alex Baker${suffix}</td><td>${title}</td></tr>`;
    }).join('\n');
    const fullHtml = `<table><tr><th>County</th><th>Recorder</th><th>Title</th></tr>${rowsHtml}</table>`;

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: fullHtml,
      contentType: 'text/html',
    }));
    const read = await readMoRecorders(s09Context(bucket, fetcher));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(MO_RECORDERS.key);
    expect(read.rows).toHaveLength(100);
    expect(read.rows.every((r) => r.asOf === null)).toBe(true);

    // Too few counties fails default threshold cleanly.
    const small = parseMoRecordersHtml(
      '<table><tr><th>County</th><th>Recorder</th></tr><tr><td>Adair</td><td>Pat Example</td></tr></table>',
      { sourceUrl: MO_RECORDERS_URL, readOn: DAY },
    );
    expect(small).toBeNull();
  });
});
