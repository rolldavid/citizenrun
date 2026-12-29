import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { dataDir } from '../../lib/paths.ts';
import { writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  currentKsWatershed,
  groupOtherColumnEntries,
  ksWatershed,
  parseKsWatershed,
  parseKsWatershedBands,
  projectKsWatershed,
  savedKsWatershed,
  type KsWatershedBand,
} from './ks-watershed.ts';
import type { PdfItem } from './va.ts';

const NOW = new Date('2026-12-28T18:00:00.000Z');
const CAPTURED = new Date('2026-12-27T14:00:00.000Z');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const SYNTHETIC_BANDS: readonly KsWatershedBand[] = [
  {
    number: 42,
    name: 'Meadow Creek Watershed Jt. Dist.',
    presidentLines: [
      'Alex Rivera, Pres/Contracting Officer',
      '(Primary) 555-0101',
      'alex@example.invalid',
      '123 Main St, Sample, KS 66001',
    ],
    secondaryLines: ['Morgan Lee, Sample, Vice Pres.', '(Home) 555-0102', 'morgan@example.invalid'],
    otherLines: [
      'Casey Patel, Sample, Secretary',
      'Jordan Kim, Sample, Treasurer, jordan@example.invalid',
      'Taylor Brooks, Sample',
      'Sam Carter, Maintenance Coordinator',
      'Jamie Wells, Office Secretary',
      'Robin Hayes, Attorney',
      'VACANT',
      '(Primary) 555-0199',
    ],
  },
  {
    number: 15,
    name: 'Cedar Valley Watershed',
    presidentLines: ['Drew Foster, Sample'],
    secondaryLines: ['Quinn Bennett, Contracting Officer, Secretary,', 'Treasurer', '555-0103'],
    otherLines: [
      'Avery Cole, Sample, Vice President',
      'Drew Foster, Sample, President',
      'Riley Shaw, Contracting Officer',
    ],
  },
  {
    number: 57,
    name: 'Dry Fork Watershed Jt. Dist.',
    presidentLines: ['VACANT'],
    secondaryLines: ['Parker Reed, Sample, Secretary'],
    otherLines: ['N/A'],
  },
  {
    number: 1,
    name: 'River Bend Drainage District No. 1',
    presidentLines: ['Blake Ellis, Vice-President'],
    secondaryLines: ['Blake Ellis, Treasurer'],
    otherLines: ['Blake Ellis, Sample, Vice-President/Treasurer', 'Logan Grant, Sample, Chairman'],
  },
  {
    number: 1,
    name: 'Walnut Basin Watershed',
    presidentLines: ['Harper Stone, Pres/Contracting Officer'],
    secondaryLines: ['Peyton Ross, Office Secretary'],
    otherLines: ['Skyler Dean, Sample, Secretary', 'Rowan Tate, Sample, Treasurer'],
  },
];

describe('Kansas watershed directory contact-free projection', () => {
  it('extracts directors and board sizes while stripping staff, cities, phones, emails, and addresses', () => {
    const districts = parseKsWatershedBands(SYNTHETIC_BANDS);
    expect(districts).toHaveLength(5);

    const meadow = districts.find((d) => d.kind === 'watershed' && d.number === 42);
    expect(meadow).toEqual({
      number: 42,
      name: 'Meadow Creek Watershed Joint District',
      kind: 'watershed',
      board_size: 5,
      members: [
        ['Alex Rivera', 'PRESIDENT'],
        ['Morgan Lee', 'VICE PRESIDENT'],
        ['Casey Patel', 'SECRETARY'],
        ['Jordan Kim', 'TREASURER'],
        ['Taylor Brooks', 'DIRECTOR'],
      ],
    });

    // Deduplicates president repeated in other column and keeps combined Contracting Officer/Sec/Treas.
    const cedar = districts.find((d) => d.kind === 'watershed' && d.number === 15);
    expect(cedar).toEqual({
      number: 15,
      name: 'Cedar Valley Watershed',
      kind: 'watershed',
      board_size: 3,
      members: [
        ['Drew Foster', 'PRESIDENT'],
        ['Avery Cole', 'VICE PRESIDENT'],
        ['Quinn Bennett', 'SECRETARY/TREASURER'],
      ],
    });

    // Keeps district #1 drainage and district #1 watershed distinct without colliding keys.
    const drainage1 = districts.find((d) => d.kind === 'drainage' && d.number === 1);
    const watershed1 = districts.find((d) => d.kind === 'watershed' && d.number === 1);
    expect(drainage1?.members).toEqual([
      ['Logan Grant', 'CHAIRMAN'],
      ['Blake Ellis', 'VICE PRESIDENT'],
    ]);
    expect(watershed1?.members).toEqual([
      ['Harper Stone', 'PRESIDENT'],
      ['Skyler Dean', 'SECRETARY'],
      ['Rowan Tate', 'TREASURER'],
    ]);
  });

  it('reconstructs right-margin wrapped entries in the other-officers column', () => {
    const items: PdfItem[] = [
      { str: 'Alex Rivera, President', x: 1253, y: 880, width: 0 },
      { str: 'Morgan', x: 1590, y: 880, width: 0 },
      { str: 'Lee, Secretary', x: 1253, y: 864, width: 0 },
      { str: 'Casey Patel, Sample, Treasurer', x: 1253, y: 848, width: 0 },
      { str: 'Jamie Wells, Contracting Officer', x: 1253, y: 832, width: 0 },
      { str: 'Robin', x: 1595, y: 832, width: 0 },
      { str: 'Hayes, Maintenance', x: 1253, y: 816, width: 0 },
      { str: 'Jordan', x: 1572, y: 816, width: 0 },
      { str: 'Kim', x: 1253, y: 800, width: 0 },
      { str: 'Taylor Brooks', x: 1571, y: 800, width: 0 },
    ];
    const lines = groupOtherColumnEntries(items);
    expect(lines).toEqual([
      'Alex Rivera, President',
      'Morgan Lee, Secretary',
      'Casey Patel, Sample, Treasurer',
      'Jamie Wells, Contracting Officer',
      'Robin Hayes, Maintenance',
      'Jordan Kim',
      'Taylor Brooks',
    ]);

    const parsed = parseKsWatershedBands([
      {
        number: 82,
        name: 'Sample Creek Watershed Jt. Dist.',
        presidentLines: [],
        secondaryLines: [],
        otherLines: lines,
      },
    ]);
    expect(parsed[0]?.members).toEqual([
      ['Alex Rivera', 'PRESIDENT'],
      ['Morgan Lee', 'SECRETARY'],
      ['Casey Patel', 'TREASURER'],
      ['Jordan Kim', 'DIRECTOR'],
      ['Taylor Brooks', 'DIRECTOR'],
    ]);
  });

  it('projects contact-free JSON, validates round-trip, and reads from the owner-saves bucket', async () => {
    const fakePdf = Buffer.from('%PDF-1.4 synthetic ks watershed directory');
    const projected = await projectKsWatershed(fakePdf, CAPTURED, NOW, {
      bandReader: () => Promise.resolve({ editionDate: '2026-08-26', bands: SYNTHETIC_BANDS }),
    });
    expect(projected).not.toBeNull();
    if (!projected) return;

    expect(projected.name).toBe('ks-watershed-2026-12-27.json');
    expect(projected.districts).toBe(5);
    expect(projected.editionDate).toBe('2026-08-26');

    const text = projected.body.toString('utf8');
    expect(text).not.toContain('example.invalid');
    expect(text).not.toContain('555-01');
    expect(text).not.toContain('123 Main');
    expect(text).not.toContain('Office Secretary');
    expect(text).not.toContain('Maintenance');
    expect(text).not.toContain('Attorney');

    expect(parseKsWatershed(projected.body, projected.name)).not.toBeNull();
    expect(parseKsWatershed(projected.body, 'ks-watershed-2026-12-28.json')).toBeNull();

    // Tampered contact-bearing JSON is strictly rejected.
    const tampered = Buffer.from(text.replace('Alex Rivera', 'Alex Rivera 555-0199'));
    expect(parseKsWatershed(tampered, projected.name)).toBeNull();

    // Verify data/owner-saves.yaml matches only the contact-free JSON projection.
    const items = await loadOwnerSaves(dataDir());
    expect(matchSave(ksWatershed.folder, projected.name, items)?.id).toBe(ksWatershed.itemId);
    expect(matchSave(ksWatershed.folder, 'ks-watershed-directory-2026.pdf', items)).toBeNull();

    // Verify bucket read via owner-saves index.
    const bucket = createMemoryBucket();
    const saveSha = sha(projected.body);
    const saveId = saveIdOf(saveSha);
    const key = bucketKeys.ownerSave(ksWatershed.folder, saveId, 'json');
    await bucket.putBytes(key, projected.body, 'application/json');
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: NOW });
    await writeOwnerSavesIndex(ctx, {
      version: 1,
      generated_at: NOW.toISOString(),
      previous_generated_at: null,
      new_since_previous: 1,
      saves: [
        {
          version: 1,
          save_id: saveId,
          item_id: ksWatershed.itemId,
          folder: ksWatershed.folder,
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

    const loaded = await savedKsWatershed(ctx);
    expect(loaded?.districts).toHaveLength(5);
    expect(loaded?.edition_date).toBe('2026-08-26');
    expect(currentKsWatershed(CAPTURED.toISOString(), '2026-12-28', NOW)).toBe(true);
    expect(
      currentKsWatershed(CAPTURED.toISOString(), '2028-02-01', new Date('2028-02-01T00:00:00Z')),
    ).toBe(false);
  });
});
