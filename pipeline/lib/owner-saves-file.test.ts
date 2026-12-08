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

  it('holds no local path and no plan id', async () => {
    const text = await readFile(join(dataDir(), OWNER_SAVES_FILE), 'utf8');
    expect(text).not.toMatch(/\/Users\/|~\/|[A-Za-z]:\\/);
    expect(text).not.toMatch(
      /(^|[^A-Za-z])(D|F|R|OI|PC|CTL|INV)-[0-9]|WP[0-9]|M[0-9]{2}-S[0-9]|DL-S[0-9]/,
    );
  });
});
