import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { prepareOhio } from '../../owner-saves/oh-committee.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ohioCommitteeSources } from './oh-committee.ts';
import { folder, projectOhioReport, savedOhioReports } from './oh-committee-save.ts';

const county = ohioCommitteeSources.find((s) => s.county === 'Clark');
if (!county) throw Error('missing test board');
const board = county;
const now = new Date('2026-12-20T20:00:00.000Z');
const captured = new Date('2026-12-19T23:30:00.000Z');
const sample =
  '<title>Elected Officials - Clark, Ohio</title><form action="./cnm.aspx" method="post"><input type="hidden" value="private-token"><select name="cmbDistrictCat"><option value="21" selected>CENTRAL COMMITTEE MEMBERS</option></select><p>The Elected Official Information was last updated: 12/19/26 01:00:00 PM</p><div class="officeWrap"><div class="officeHeader"><h2><span>DEMOCRAT CENTRAL COMMITTEE MEMBER - EXAMPLE A</span> (2 Year Term) Total Seats:1</h2></div><div class="officeData"><div>Alex Example (D) *Appointed*</div><div>private-location</div><div>private-channel</div><div>Commences: 5/1/2026 Expires: 4/30/2028 Next Election: 3/21/2028</div></div></div></form>';
const project = (html = sample) => projectOhioReport(board, Buffer.from(html), captured, now);
async function stored(change: Partial<OwnerSaveEntry> = {}, edit = (b: Buffer) => b, at = now) {
  const projected = project();
  if (!projected) throw Error('missing projection');
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: at });
  const body = edit(projected.body);
  const hash = createHash('sha256').update(body).digest('hex');
  const entry: OwnerSaveEntry = {
    version: 1,
    save_id: saveIdOf(hash),
    folder,
    name: projected.name,
    sha256: hash,
    bytes: body.length,
    content_type: 'application/json',
    via: 'folder',
    saved_at: '2026-12-20T04:00:00.000Z',
    item_id: 'oh-committee-reports',
    seeded: null,
    seed_error: null,
    ...change,
  };
  await bucket.putBytes(
    bucketKeys.ownerSave(folder, entry.save_id, 'json'),
    body,
    'application/json',
  );
  await writeOwnerSavesIndex(
    ctx,
    buildOwnerSavesIndex({ now, previous: null, saves: [entry], unmatched: [] }),
  );
  return ctx;
}
describe('Ohio committee hand saves', () => {
  it('produces only a contact-free projection of the intended county screen, outside the working tree', async () => {
    const root = await mkdtemp(join(tmpdir(), 'committee-'));
    try {
      const file = join(root, 'clark.html'),
        dest = join(root, 'saves');
      await mkdir(dest);
      await writeFile(file, sample);
      await utimes(file, captured, captured);
      expect(await prepareOhio([file], dest, now)).toEqual({ reports: 1, rows: 1 });
      const output = await readFile(join(dest, folder, 'clark-2026-12-19.json'), 'utf8');
      expect(output).not.toMatch(/private-|<form|<div|__VIEWSTATE/u);
      expect(output).toContain('Total Seats:1');
      expect(output).toContain('Appointed');
      expect(matchSave(folder, 'clark-2026-12-19.json', await loadOwnerSaves())?.id).toBe(
        'oh-committee-reports',
      );
      await expect(prepareOhio([file], dest, now)).rejects.toThrow();
      await expect(prepareOhio([file], root, now)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('rejects other origins, changed terms, ambiguous seats and stale captures', () => {
    for (const html of [
      sample.replace('Clark', 'Knox'),
      sample.replace('21', '22'),
      sample.replace('12/19/26', '11/19/26'),
      sample.replace('Seats:1', 'Seats:2'),
      sample + '<a>Terms of Use</a>',
      '<!-- saved from url=(0021)https://example.test/ -->' + sample,
    ])
      expect(project(html)).toBeNull();
    expect(project(sample.replace('Alex Example', 'Alex "Al" Example, Jr.'))?.rows).toBe(1);
    expect(project(sample.replace('12/19/26', '12/19/2026'))?.rows).toBe(1);
    expect(projectOhioReport(board, Buffer.from(sample), now, captured)).toBeNull();
  });
  it('retains the original capture and publisher dates only for an explicitly refused board', async () => {
    const ctx = await stored();
    expect(await savedOhioReports(ctx, new Set(['oh-knox-central-committee']))).toEqual([]);
    const read = await savedOhioReports(ctx, new Set([board.key]));
    expect(read).toMatchObject([
      {
        key: board.key,
        checkedAt: captured.toISOString(),
        rows: [
          {
            selection: 'appointed',
            asOf: '2026-12-19',
            readOn: '2026-12-19',
            sourceUrl: board.url,
            termStart: null,
            termEnd: '2028-04-30',
          },
        ],
      },
    ]);
  });
  it('rejects bad capture metadata, edited cards, tampering, and old replays', async () => {
    const refused = new Set([board.key]);
    for (const change of [
      { item_id: null },
      { name: 'clark-2026-12-20.json' },
      { saved_at: '2026-12-19T12:00:00.000Z' },
      { bytes: 99 },
      { sha256: 'f'.repeat(64) },
    ])
      expect(await savedOhioReports(await stored(change), refused)).toEqual([]);
    for (const [a, b] of [
      ['Seats:1', 'Seats:2'],
      ['Alex Example', 'private-location'],
      ['clark', 'knox'],
    ]) {
      if (!a || !b) throw Error('fixture');
      expect(
        await savedOhioReports(
          await stored({}, (body) => Buffer.from(body.toString().replace(a, b))),
          refused,
        ),
      ).toEqual([]);
    }
    expect(
      await savedOhioReports(
        await stored({}, undefined, new Date('2026-12-27T00:00:00Z')),
        refused,
      ),
    ).toEqual([]);
  });
});
