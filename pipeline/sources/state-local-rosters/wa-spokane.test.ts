import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { matchSave } from '../../owner-saves/match.ts';
import { storeBudget, storeLocalSave } from '../../owner-saves/store.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  currentSpokane,
  parseSpokane,
  projectSpokane,
  savedSpokane,
  spokane,
  spokanePage,
} from './wa-spokane.ts';

const now = new Date('2026-12-20T20:00:00.000Z');
const cell = (x: number, y: number, str: string) => ({ x, y, str, width: 4 });
const label = 'Precinct Committee Officer - Democratic';
const page = [
  cell(30, 18, spokane.title),
  cell(42, 18, spokane.term),
  cell(63, 20, 'Precinct'),
  cell(63, 65, 'Contest'),
  cell(63, 229, 'Ballot Name'),
  cell(63, 698, 'Election Status'),
  cell(75, 20, '3100'),
  cell(75, 65, label),
  cell(75, 229, 'Alex Sample'),
  cell(75, 339, 'private location'),
  cell(75, 506, 'private channel'),
  cell(75, 698, 'Elected'),
];
const filename = 'spokane-pco-2026-12-20.json';
describe('Spokane County hand-saved election report', () => {
  it('extracts only four public office fields, rejecting shifted or repeated labels and invalid statuses', () => {
    expect(spokanePage(page)).toEqual([['3100', label, 'Alex Sample', 'Elected']]);
    expect(spokanePage([...page, cell(75, 229, 'Other Example')])).toBeNull();
    expect(spokanePage(page.filter((a) => a.y !== 65))).toBeNull();
    for (const [what, instead] of [
      [spokane.term, 'old report'],
      ['Alex Sample', 'Vacant'],
      [label, 'Committee Chair'],
      ['Elected', 'Appointed'],
      ['3100', '31 - 00'],
    ] as const)
      expect(
        spokanePage(page.map((a) => (a.str === what ? { ...a, str: instead } : a))),
      ).toBeNull();
  });
  it('requires a current capture inside the term and cannot renew a stale report by storing it again', () => {
    const today = '2026-12-20';
    expect(currentSpokane('2026-12-13T20:00:00.000Z', today, now)).toBe(true);
    for (const at of ['2026-12-13T19:59:59.999Z', '2026-12-20T21:00:00.000Z', 'bad'])
      expect(currentSpokane(at, today, now)).toBe(false);
    for (const day of ['2026-11-30', '2028-12-01']) {
      const stamp = day + 'T12:00:00Z';
      expect(currentSpokane(stamp, day, new Date(stamp))).toBe(false);
    }
  });
  it('allows the canonical JSON name only, never the PDF, and refuses unapproved bytes before storage', async () => {
    const items = await loadOwnerSaves();
    expect(matchSave(spokane.folder, filename, items)?.id).toBe(spokane.key);
    expect(matchSave(spokane.folder, '2026 PCO Elected.pdf', items)).toBeNull();
    expect(await projectSpokane(Buffer.from('other report'), now, now)).toBeNull();
    const fake = {
      version: 1,
      source_url: spokane.url,
      source_sha256: spokane.original,
      captured_at: now.toISOString(),
      rows: Array.from({ length: 191 }, () => ['3100', label, 'Alex Sample', 'Only Filer']),
    };
    expect(parseSpokane(Buffer.from(JSON.stringify(fake)), filename)).toBeNull();
    expect(
      parseSpokane(Buffer.from(JSON.stringify({ ...fake, location: 'private' })), filename),
    ).toBeNull();
    const path = fileURLToPath(import.meta.url);
    const file = {
      path,
      bytes: (await stat(path)).size,
      mtime: now,
      folder: spokane.folder,
      name: filename,
    };
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now });
    const budget = storeBudget();
    await expect(storeLocalSave(ctx, file, budget)).rejects.toThrow('Invalid Spokane');
    await expect(storeLocalSave(ctx, { ...file, folder: 'wa' }, budget)).rejects.toThrow(
      'Only the prepared',
    );
    expect(budget.used).toBe(0);
    expect(await savedSpokane(ctx)).toBeNull();
  });
});
