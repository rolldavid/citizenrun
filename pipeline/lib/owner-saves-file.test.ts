// The real `data/owner-saves.yaml`: it parses with its dataset seeds checked, and its rows hold
// only what the public file may hold (PIPE-owner-saves).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OWNER_SAVES_FILE, loadOwnerSaves } from './data-files-owner-saves.ts';
import { matchSave } from '../owner-saves/match.ts';
import { dataDir } from './paths.ts';

/** The states the owner items name: every one has at least one row. */
const REGISTER_STATES = ['CA', 'IL', 'NE', 'OH', 'TN', 'TX', 'WA'];

describe('data/owner-saves.yaml', () => {
  it('the real file', async () => {
    const items = await loadOwnerSaves(dataDir());
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.folder.slice(0, 2), item.id).toBe(item.state.toLowerCase());
    }
    const states = new Set(items.map((item) => item.state));
    for (const state of REGISTER_STATES) {
      expect(states.has(state), state).toBe(true);
    }
  });

  it('a file saved as an item asks is matched to that item', async () => {
    const items = await loadOwnerSaves(dataDir());
    for (const item of items) {
      expect(matchSave(item.folder, item.save_as, items)?.id, item.id).toBe(item.id);
      for (const name of item.also_named) {
        expect(matchSave(item.folder, name, items)?.id, name).toBe(item.id);
      }
    }
  });

  it('matches hand-saved results only for private staging in the correct state', async () => {
    const items = await loadOwnerSaves(dataDir());
    for (const name of [
      'Election Results (11-06-2018).xlsx',
      'Election Results (06-27-2026).xlsx',
      'Election Results (12-12-2026).xlsx',
    ]) {
      expect(matchSave('la', name, items), name).toMatchObject({
        id: 'la-sos-results-workbooks',
        folder: 'la',
        seed: { kind: 'none' },
        consumer: { workflow: 'pipeline-results.yml', job: 'results' },
        closed: false,
      });
      expect(matchSave('md', name, items), name).toBeNull();
    }
    for (const [folder, id, names] of [
      [
        'hi',
        'hi-election-results-media',
        [
          'hi-media-2018-general.txt',
          'hi-media-2020-general.txt',
          'hi-media-2022-general.txt',
          'hi-media-2024-primary.txt',
          'hi-media-2024-general.txt',
          'hi-media-2026-primary.txt',
        ],
      ],
      [
        'md',
        'md-sbe-results-files',
        [
          'All_By_Precinct_2020_General.csv',
          'GG18_AllPrecincts.csv',
          'PG24_AllPrecincts.csv',
          'GP22_AllPrecinctsDemocratic.csv',
          'PP24_AllPrecinctsRepublican.csv',
          'GP22_AllPrecinctsNon-partisian.csv',
          'PP24_AllPrecinctsNonPartisan.csv',
          'PP24_AllPrecinctsNonpartisian.csv',
          'GP22_AllPrecinctsNon-Partisan.csv',
        ],
      ],
    ] as const) {
      for (const name of names) {
        expect(matchSave(folder, name, items), name).toMatchObject({
          id,
          folder,
          seed: { kind: 'none' },
          consumer: null,
          closed: true,
        });
        expect(matchSave(folder === 'md' ? 'la' : 'md', name, items), name).toBeNull();
      }
    }
  });

  it('leaves ambiguous and unrelated results names unmatched', async () => {
    const items = await loadOwnerSaves(dataDir());
    for (const [folder, name] of [
      ['la', 'Election Results (13-32-2024).xlsx'],
      ['la', 'Election Results (06-27-2026).xlsm'],
      ['la', 'Election Results (06-27-2026) (1).xlsx'],
      ['hi', 'media.txt'],
      ['hi', 'hi-media-2016-primary.txt'],
      ['hi', 'hi-media-2024-special.txt'],
      ['md', 'GP22_AllPrecincts.csv'],
      ['md', 'GG22_AllPrecinctsDemocratic.csv'],
      ['md', 'GP22_AllPrecinctsIndependent.csv'],
      ['md', 'GG22_AllPrecincts.csv.html'],
    ] as const) {
      expect(matchSave(folder, name, items), name).toBeNull();
    }
  });

  it('matches Minnesota local results and school board owner saves and keeps the consumer open', async () => {
    const items = await loadOwnerSaves(dataDir());
    for (const name of [
      'mn-sos-results-files-2026-localprct.txt',
      'mn-sos-results-files-sdrace-20221108.txt',
      'mn-sos-results-files-sdrace-20231107.txt',
      'mn-sos-results-files-sdrace-20241105.txt',
      'mn-sos-results-files-sdrace-20251104.txt',
      'mn-sos-results-files-sdrace-20261103.txt',
    ]) {
      expect(matchSave('mn', name, items), name).toMatchObject({
        id: 'mn-sos-results-files',
        folder: 'mn',
        consumer: { workflow: 'pipeline-local.yml', job: 'local-bodies' },
        closed: false,
      });
    }
  });

  it('holds no local path and no plan id', async () => {
    const text = await readFile(join(dataDir(), OWNER_SAVES_FILE), 'utf8');
    expect(text).not.toMatch(/\/Users\/|~\/|[A-Za-z]:\\/);
    expect(text).not.toMatch(
      /(^|[^A-Za-z])(D|F|R|OI|PC|CTL|INV)-[0-9]|WP[0-9]|M[0-9]{2}-S[0-9]|DL-S[0-9]/,
    );
  });
});
