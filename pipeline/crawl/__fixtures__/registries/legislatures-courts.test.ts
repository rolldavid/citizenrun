// The legislature and court registries under data/crawl-registries/ (PIPE-data-registers, D-945):
// both files parse, the legislatures cover every state, the District of Columbia and both chambers
// of Congress exactly once, and every court entry cites the constitution or statute on judicial
// selection.
import { join } from 'node:path';
import { STATE_CODES as ALL_CODES } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readYamlFile } from '../../../lib/yaml.ts';
import {
  CrawlRegistryEntrySchema,
  CrawlRegistryFileSchema,
  REGISTRY_FILES,
  checkKeysAcrossFiles,
  crawlRegistriesDir,
  loadCrawlRegistries,
} from '../../registry-schema.ts';
import type { CrawlRegistryEntry } from '../../registry-schema.ts';

/** The 50 states and the District of Columbia: the codes before the territories. */
const STATE_CODES = ALL_CODES.slice(0, ALL_CODES.indexOf('DC') + 1);

const LEGISLATURES = join(crawlRegistriesDir(), REGISTRY_FILES.legislature);
const COURTS = join(crawlRegistriesDir(), REGISTRY_FILES.court);

/** A citation of a constitution (by article or section) or of a statute or code section. */
const CITATION = /\bConst\. |\bConstitution\b|\bGeneral Statutes\b|\bCode sec\. \d/;

async function legislatures(): Promise<CrawlRegistryEntry[]> {
  return readYamlFile(LEGISLATURES, CrawlRegistryFileSchema);
}

async function courts(): Promise<CrawlRegistryEntry[]> {
  return readYamlFile(COURTS, CrawlRegistryFileSchema);
}

describe('legislatures.yaml', () => {
  it('parses with the registry file schema', async () => {
    await expect(legislatures()).resolves.toBeInstanceOf(Array);
  });

  it('has exactly 53 entries: one per state, one for the District of Columbia and one per chamber of Congress', async () => {
    const entries = await legislatures();
    expect(entries).toHaveLength(53);
    const byState = new Map<string, number>();
    for (const entry of entries) {
      byState.set(entry.state, (byState.get(entry.state) ?? 0) + 1);
    }
    expect(byState.get('US')).toBe(2);
    expect(STATE_CODES).toHaveLength(51);
    for (const state of STATE_CODES) {
      expect(byState.get(state), state).toBe(1);
    }
    const congress = entries
      .filter((entry) => entry.state === 'US')
      .map((entry) => new URL(entry.site).hostname);
    expect(congress.sort()).toEqual(['www.house.gov', 'www.senate.gov']);
  });

  it('names the roll-call listing, or says why none was read, in every entry with pages', async () => {
    for (const entry of await legislatures()) {
      if (entry.pages.length > 0) {
        expect(entry.notes ?? '', entry.key).toMatch(/[Rr]oll-call listing/);
      }
    }
  });
});

describe('courts.yaml', () => {
  it('parses with the registry file schema', async () => {
    await expect(courts()).resolves.toBeInstanceOf(Array);
  });

  it('cites the constitution or statute on judicial selection in every entry', async () => {
    const entries = await courts();
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.notes ?? '', entry.key).toMatch(CITATION);
    }
  });

  it('lists at most one judiciary per state, every state a state code', async () => {
    const judiciaries = (await courts()).filter((entry) => entry.key.startsWith('judiciary-'));
    const states = judiciaries.map((entry) => entry.state);
    expect(new Set(states).size).toBe(states.length);
    for (const state of states) {
      expect(STATE_CODES, state).toContain(state);
    }
  });
});

describe('both files', () => {
  it('hold no field beyond the registry entry schema, so no person is named in a field', async () => {
    const strict = CrawlRegistryEntrySchema.strict();
    for (const entry of [...(await legislatures()), ...(await courts())]) {
      expect(strict.safeParse({ ...entry, director: 'A Person' }).success).toBe(false);
      expect(strict.safeParse(entry).success, entry.key).toBe(true);
    }
  });

  it('list every https site and page on a host, and no key twice across the files', async () => {
    const legs = await legislatures();
    const crts = await courts();
    expect(() => {
      checkKeysAcrossFiles([
        { file: REGISTRY_FILES.legislature, entries: legs },
        { file: REGISTRY_FILES.court, entries: crts },
      ]);
    }).not.toThrow();
    for (const entry of [...legs, ...crts]) {
      expect(new URL(entry.site).protocol, entry.key).toBe('https:');
      for (const page of entry.pages) {
        expect(new URL(page.url).protocol, entry.key).toBe('https:');
      }
    }
  });

  it('load with the other registries of the folder', async () => {
    const registries = await loadCrawlRegistries();
    const categories = new Set(registries.entries.map(({ category }) => category));
    expect(categories.has('legislature')).toBe(true);
    expect(categories.has('court')).toBe(true);
  });
});
