import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MN_NOVEMBER_TOWNS } from '@citizenrun/rules/states/mn/november-towns';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { dataDir } from '../../lib/paths.ts';
import { writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  PLAINS_OWNER_SAVED_TOWNSHIPS,
  PLAINS_TOWNSHIP_CONFIG_BY_ID,
  SD_TOWNSHIP_STOP_DATE,
  filterMnNovemberTownUnits,
  isPlainsTownshipSaveCurrent,
  parseGenericTownshipHtml,
  parsePlainsTownships,
  parseSdDouglasPdfPages,
  parseSdEdmundsPdfPages,
  parseSdHansonPdfPages,
  parseSdMinnehahaHtml,
  plainsTownshipsDirectoryRows,
  projectPlainsTownships,
  savedPlainsTownships,
} from './plains-townships-save.ts';
import type { PdfItem } from './va.ts';

const NOW = new Date('2026-12-28T18:00:00.000Z');
const CAPTURED = new Date('2026-12-27T14:00:00.000Z');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function requireConfig(id: string) {
  const cfg = PLAINS_TOWNSHIP_CONFIG_BY_ID.get(id);
  if (!cfg) throw new Error(`missing config ${id}`);
  return cfg;
}

describe('Plains owner-saved township officers reader', () => {
  it('parses Douglas SD PDF, handles Supervisor II typo, strips contacts, skips Weed Rep, and stops before Finance Officers', () => {
    const config = requireConfig('sd-douglas-township-officers');
    const page1: PdfItem[] = [
      { str: 'TWP/OFFICERS 2026', x: 35, y: 746, width: 0 },
      { str: 'OFFICE', x: 144, y: 746, width: 0 },
      { str: 'BELMONT', x: 35, y: 734, width: 0 },
      { str: 'Alex Rivera', x: 35, y: 721, width: 0 },
      { str: 'Chairman', x: 144, y: 721, width: 0 },
      { str: '123 Main St', x: 216, y: 721, width: 0 },
      { str: '555-0101', x: 312, y: 721, width: 0 },
      { str: 'alex@example.invalid', x: 430, y: 721, width: 0 },
      { str: 'Morgan Lee', x: 35, y: 709, width: 0 },
      { str: 'Supervisor I', x: 144, y: 709, width: 0 },
      { str: '100 Oak Ave', x: 216, y: 709, width: 0 },
      { str: 'Casey Patel', x: 35, y: 697, width: 0 },
      { str: 'Supervisior II', x: 144, y: 697, width: 0 },
      { str: 'Jordan Kim', x: 35, y: 684, width: 0 },
      { str: 'Treasurer', x: 144, y: 684, width: 0 },
      { str: 'Taylor Brooks', x: 35, y: 672, width: 0 },
      { str: 'Clerk', x: 144, y: 672, width: 0 },
      { str: 'Alex Rivera', x: 35, y: 660, width: 0 },
      { str: 'Weed Rep', x: 144, y: 660, width: 0 },
      { str: 'CITY OF SAMPLE', x: 35, y: 630, width: 0 },
      { str: 'Sam Carter', x: 35, y: 618, width: 0 },
      { str: 'Finance Officer', x: 144, y: 618, width: 0 },
      { str: 'mb 8/13/2026', x: 35, y: 590, width: 0 },
    ];

    const res = parseSdDouglasPdfPages([page1], config, '2026-08-13');
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    expect(res.editionDate).toBe('2026-08-13');
    expect(res.townships).toBe(1);
    expect(res.rows).toEqual([
      {
        township: 'Belmont',
        office: 'Supervisor',
        name: 'Alex Rivera',
        role: 'Chair',
        printed_title: 'Chairman',
        term_end: null,
      },
      {
        township: 'Belmont',
        office: 'Supervisor',
        name: 'Casey Patel',
        role: null,
        printed_title: 'Supervisior II',
        term_end: null,
      },
      {
        township: 'Belmont',
        office: 'Supervisor',
        name: 'Morgan Lee',
        role: null,
        printed_title: 'Supervisor I',
        term_end: null,
      },
      {
        township: 'Belmont',
        office: 'Clerk',
        name: 'Taylor Brooks',
        role: null,
        printed_title: 'Clerk',
        term_end: null,
      },
      {
        township: 'Belmont',
        office: 'Treasurer',
        name: 'Jordan Kim',
        role: null,
        printed_title: 'Treasurer',
        term_end: null,
      },
    ]);
  });

  it('parses Minnehaha SD HTML, maps LYON TOWNSHIP to Lyons, and drops all phones', () => {
    const config = requireConfig('sd-minnehaha-township-officers');
    const html = `
      <html><body><table>
        <tr><th>Title</th><th>Name</th><th>Phone Number</th></tr>
        <tr><th colspan="3">LYON TOWNSHIP #103-50</th></tr>
        <tr><td>Supervisor</td><td>Alex Rivera</td><td>555-0111</td></tr>
        <tr><td>Supervisor</td><td>Morgan Lee</td><td>555-0112</td></tr>
        <tr><td>Supervisor</td><td>Casey Patel</td><td>555-0113</td></tr>
        <tr><td>Clerk</td><td>Jordan Kim</td><td>555-0114</td></tr>
        <tr><td>Treasurer</td><td>Taylor Brooks</td><td>555-0115</td></tr>
      </table></body></html>
    `;
    const res = parseSdMinnehahaHtml(html, config);
    expect(res.status).toBe('ok');
    if (res.status !== 'ok') return;
    expect(res.townships).toBe(1);
    expect(res.rows).toHaveLength(5);
    expect(res.rows.every((r) => r.township === 'Lyons')).toBe(true);
    expect(JSON.stringify(res.rows)).not.toContain('555-01');
  });

  it('holds Edmunds 2025-2026 PDF and Hanson 2025 PDF cleanly without seating stale rows', () => {
    const edmundsConfig = requireConfig('sd-edmunds-township-officers');
    const edmundsStalePage: PdfItem[] = [
      { str: 'EDMUNDS COUNTY - SOUTH DAKOTA', x: 175, y: 743, width: 0 },
      { str: '2025-2026', x: 277, y: 721, width: 0 },
      { str: 'TOWNSHIP OFFICIALS', x: 242, y: 707, width: 0 },
      { str: 'ADRIAN', x: 66, y: 665, width: 0 },
      { str: 'Alex Rivera', x: 93, y: 653, width: 0 },
      { str: 'Chairman', x: 210, y: 653, width: 0 },
      { str: '123 Main St', x: 291, y: 653, width: 0 },
    ];
    const edHeld = parseSdEdmundsPdfPages([edmundsStalePage], edmundsConfig, '2025-10-22');
    expect(edHeld).toEqual({
      status: 'held',
      reason: 'stale_edition_before_annual_meeting',
      editionLabel: '2025-2026',
      documentDate: '2025-10-22',
      inspectedRows: 1,
      townshipLinks: 0,
      rows: [],
    });

    // A future 2026-2027 post-March-2026 Edmunds PDF parses cross-page continuations & Clerk/Treasurer.
    const edFreshPages: PdfItem[][] = [
      [
        { str: 'EDMUNDS COUNTY - SOUTH DAKOTA', x: 175, y: 743, width: 0 },
        { str: '2026-2027', x: 277, y: 721, width: 0 },
        { str: 'HILLSIDE', x: 66, y: 120, width: 0 },
        { str: 'Alex Rivera', x: 93, y: 108, width: 0 },
        { str: 'Chairman', x: 210, y: 108, width: 0 },
      ],
      [
        { str: 'EDMUNDS COUNTY - SOUTH DAKOTA', x: 175, y: 743, width: 0 },
        { str: '2026-2027', x: 277, y: 721, width: 0 },
        { str: 'Morgan Lee', x: 93, y: 678, width: 0 },
        { str: 'Clerk/Treasurer', x: 210, y: 678, width: 0 },
      ],
    ];
    const edFresh = parseSdEdmundsPdfPages(edFreshPages, edmundsConfig, '2026-07-15');
    expect(edFresh.status).toBe('ok');
    if (edFresh.status === 'ok') {
      expect(edFresh.rows.map((r) => [r.township, r.office, r.name])).toEqual([
        ['Hillside', 'Supervisor', 'Alex Rivera'],
        ['Hillside', 'Clerk', 'Morgan Lee'],
        ['Hillside', 'Treasurer', 'Morgan Lee'],
      ]);
    }

    const hansonConfig = requireConfig('sd-hanson-township-officers');
    const hansonPage: PdfItem[] = [
      { str: 'HANSON COUNTY TOWNSHIP OFFICERS', x: 216, y: 759, width: 0 },
      { str: '2025', x: 295, y: 744, width: 0 },
      { str: 'TAYLOR TOWNSHIP', x: 53, y: 729, width: 0 },
      { str: 'Casey Patel', x: 53, y: 714, width: 0 },
      { str: '123 Main St', x: 192, y: 714, width: 0 },
      { str: 'Chairman', x: 399, y: 714, width: 0 },
      { str: '555-0133', x: 475, y: 714, width: 0 },
    ];
    const haHeld = parseSdHansonPdfPages([hansonPage], hansonConfig, '2025-04-01');
    expect(haHeld).toEqual({
      status: 'held',
      reason: 'stale_2025_edition',
      editionLabel: '2025',
      documentDate: '2025-04-01',
      inspectedRows: 1,
      townshipLinks: 0,
      rows: [],
    });
  });

  it('detects Cass County ND link-index overview pages cleanly', () => {
    const cassConfig = requireConfig('nd-cass-township-officers');
    const links = Array.from(
      { length: 12 },
      (_, i) =>
        `<a href="/government/townships/sample-${String(i)}-township">Sample${String.fromCharCode(65 + i)} Township</a>`,
    ).join('\n');
    const res = parseGenericTownshipHtml(`<html><body>${links}</body></html>`, cassConfig);
    expect(res).toEqual({
      status: 'held',
      reason: 'link_index_only',
      editionLabel: null,
      documentDate: null,
      inspectedRows: 0,
      townshipLinks: 12,
      rows: [],
    });
  });

  it('enforces March stop dates, excludes Minnesota November-voting townships, and round-trips through owner-saves bucket', async () => {
    // Minnesota November-voting exclusions (named towns + Census key filter).
    const riceConfig = requireConfig('mn-rice-township-officers');
    const riceHtml = `
      <table>
        <tr><th colspan="3">MORRISTOWN TOWNSHIP</th></tr>
        <tr><td>Supervisor</td><td>Alex Rivera</td><td>555-0101</td></tr>
        <tr><th colspan="3">NORTHFIELD TOWNSHIP</th></tr>
        <tr><td>Supervisor</td><td>Morgan Lee</td><td>555-0102</td></tr>
      </table>
    `;
    const riceParsed = parseSdMinnehahaHtml(riceHtml, riceConfig);
    expect(riceParsed.status).toBe('ok');
    if (riceParsed.status === 'ok') {
      expect(riceParsed.rows.map((r) => r.township)).toEqual(['Northfield']);
    }

    const sampleNovKey = [...MN_NOVEMBER_TOWNS][0] ?? 'census:106939';
    const filteredUnits = filterMnNovemberTownUnits([
      { source_key: sampleNovKey, state: 'MN' },
      { source_key: 'census:999999', state: 'MN' },
      { source_key: sampleNovKey, state: 'SD' },
    ]);
    expect(filteredUnits.map((u) => `${u.state}:${u.source_key}`)).toEqual([
      'MN:census:999999',
      `SD:${sampleNovKey}`,
    ]);

    // Project Minnehaha HTML -> verify contact-free JSON -> verify stop date & bucket read.
    const minnehahaConfig = requireConfig('sd-minnehaha-township-officers');
    const html = Buffer.from(`
      <table>
        <tr><th colspan="3">LYON TOWNSHIP #103-50</th></tr>
        <tr><td>Chairman</td><td>Alex Rivera</td><td>555-0155</td></tr>
        <tr><td>Clerk</td><td>Jordan Kim</td><td>555-0156</td></tr>
      </table>
    `);
    const projected = await projectPlainsTownships(minnehahaConfig, html, CAPTURED, NOW);
    expect(projected.status).toBe('ok');
    if (projected.status !== 'ok') return;

    const text = projected.body.toString('utf8');
    expect(text).not.toContain('555-01');
    const report = parsePlainsTownships(projected.body, projected.name);
    expect(report).not.toBeNull();
    if (!report) return;

    // Stop date: active before 2027-03-02, stopped on 2027-03-02.
    expect(
      isPlainsTownshipSaveCurrent(report, '2027-03-01', new Date('2027-03-01T12:00:00Z')),
    ).toBe(true);
    expect(
      isPlainsTownshipSaveCurrent(report, SD_TOWNSHIP_STOP_DATE, new Date('2027-03-02T12:00:00Z')),
    ).toBe(false);

    const dirRows = plainsTownshipsDirectoryRows(report);
    expect(dirRows).toHaveLength(2);
    expect(dirRows[0]).toMatchObject({
      directory: 'sd-minnehaha-township-officers',
      unit: { state: 'SD', name: 'Lyons', kind: 'township', county: 'Minnehaha' },
      officeTitle: 'Supervisor',
      role: 'Chair',
      termEnd: SD_TOWNSHIP_STOP_DATE,
    });

    // Verify all 12 items match data/owner-saves.yaml contact-free JSON patterns only.
    const ownerItems = await loadOwnerSaves(dataDir());
    for (const cfg of PLAINS_OWNER_SAVED_TOWNSHIPS) {
      expect(matchSave(cfg.folder, `${cfg.filePrefix}-2026-12-27.json`, ownerItems)?.id).toBe(
        cfg.id,
      );
      expect(matchSave(cfg.folder, `${cfg.id}.pdf`, ownerItems)).toBeNull();
    }

    // Bucket read before stop date returns rows; on stop date returns empty.
    const bucket = createMemoryBucket();
    const saveSha = sha(projected.body);
    const saveId = saveIdOf(saveSha);
    await bucket.putBytes(
      bucketKeys.ownerSave(minnehahaConfig.folder, saveId, 'json'),
      projected.body,
      'application/json',
    );
    const ctxActive = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: NOW });
    await writeOwnerSavesIndex(ctxActive, {
      version: 1,
      generated_at: NOW.toISOString(),
      previous_generated_at: null,
      new_since_previous: 1,
      saves: [
        {
          version: 1,
          save_id: saveId,
          item_id: minnehahaConfig.id,
          folder: minnehahaConfig.folder,
          name: projected.name,
          sha256: saveSha,
          bytes: projected.body.length,
          content_type: 'application/json',
          saved_at: NOW.toISOString(),
          via: 'folder',
          seeded: null,
          seed_error: null,
        },
      ],
      unmatched_local: [],
    });

    expect(await savedPlainsTownships(ctxActive, 'SD')).toHaveLength(1);
    const ctxStopped = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2027-03-02T12:00:00Z'),
    });
    expect(await savedPlainsTownships(ctxStopped, 'SD')).toEqual([]);
  });
});
