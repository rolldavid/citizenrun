import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sourceCredits } from '../bundle/attribution.ts';
import { SidecarSchema } from '../testing/saved-sample.ts';
import { loadSources } from './data-files.ts';
import type { SourceEntry } from './data-files.ts';
import { RECORD_HOST_CLASSES } from './fetch/hosts.ts';
import { repoRoot } from './paths.ts';

const CONGRESS_FIXTURES = join(repoRoot(), 'pipeline', 'sources', '__fixtures__', 'congress');
const HOUSE_FIXTURE = join(CONGRESS_FIXTURES, 'house_119_2_323.xml');
const SPIKE_ENTRIES = [
  'voteview-rollcalls',
  'voteview-votes',
  'voteview-members',
  'govinfo-billstatus',
  'govinfo-bills',
  'openstates-dump',
] as const;

function entryOf(sources: readonly SourceEntry[], id: string): SourceEntry {
  const entry = sources.find((candidate) => candidate.id === id);
  if (entry === undefined) {
    throw new Error(`no ${id} entry`);
  }
  return entry;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

describe('data/sources.yaml', () => {
  it('records source entries', async () => {
    const sources = await loadSources();
    const house = entryOf(sources, 'house-clerk-votes');
    const senate = entryOf(sources, 'senate-lis-votes');
    for (const entry of [house, senate]) {
      expect(entry.kind, entry.id).toBe('dataset');
      expect(entry.fetch_class, entry.id).toBe('adapter');
      expect(entry.cadence, entry.id).toBeDefined();
      expect(entry.credit, entry.id).toBeUndefined();
      expect(RECORD_HOST_CLASSES[new URL(entry.url).hostname], entry.id).toBe('adapter');
    }
    expect(house.attribution).toBe('Office of the Clerk, U.S. House of Representatives');
    expect(senate.attribution).toBe('U.S. Senate');
    expect(senate.ci_status).toBe('unknown');

    for (const id of SPIKE_ENTRIES) {
      const entry = entryOf(sources, id);
      expect(entry.cadence, id).toBeDefined();
      expect(entry.fetch_class, id).toBe('dataset');
      expect(entry.credit, id).toBeUndefined();
      expect(entry.fields, id).toBeDefined();
    }
    expect(entryOf(sources, 'openstates-dump').cadence).toBe('monthly');

    // The House file and its sidecar exist exactly when the entry lists the fields it confirmed.
    expect(house.fields !== undefined).toBe(existsSync(HOUSE_FIXTURE));
    if (existsSync(HOUSE_FIXTURE)) {
      const meta = SidecarSchema.parse(
        JSON.parse(readFileSync(`${HOUSE_FIXTURE}.meta.json`, 'utf8')),
      );
      expect(meta.sha256).toBe(sha256(readFileSync(HOUSE_FIXTURE)));
      expect(meta.originalSha256).toBeUndefined();
    }

    // A Senate file directly under the folder exists exactly when the entry has fields.
    const senateFiles = existsSync(CONGRESS_FIXTURES)
      ? readdirSync(CONGRESS_FIXTURES).filter((name) => /^senate_.*\.xml$/.test(name))
      : [];
    expect(senateFiles.length > 0).toBe(senate.fields !== undefined);
    for (const name of senateFiles) {
      const path = join(CONGRESS_FIXTURES, name);
      expect(name).toMatch(/^senate_\d{3}_[12]_[1-9]\d*\.xml$/);
      const meta = SidecarSchema.parse(JSON.parse(readFileSync(`${path}.meta.json`, 'utf8')));
      expect(meta.sha256).toBe(sha256(readFileSync(path)));
      expect(meta.originalSha256).toBeUndefined();
    }
  });

  it('the credits carry Open States, the Voteview citation and GovInfo', async () => {
    const names = sourceCredits(await loadSources()).map((credit) => credit.name);
    expect(names).toContain('Open States');
    expect(names).toContain(
      'Lewis, Poole, Rosenthal, Boche, Rudkin and Sonnet (2026), Voteview: Congressional Roll-Call Votes Database',
    );
    expect(names).toContain('U.S. Government Publishing Office, GovInfo');
    expect(names).toContain('Office of the Clerk, U.S. House of Representatives');
    expect(names).toContain('U.S. Senate');
  });
});
