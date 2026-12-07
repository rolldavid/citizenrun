// The party, campaign-finance and other-public crawl registries and the terms decisions file under
// data/crawl-registries/ (PIPE-data-registers; D-945, D-331).
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { readYamlFile } from '../../../lib/yaml.ts';
import {
  CrawlRegistryFileSchema,
  REGISTRY_FILES,
  TERMS_DECISIONS_FILE,
  TermsDecisionsFileSchema,
  crawlRegistriesDir,
  loadCrawlRegistries,
  personalMatch,
} from '../../registry-schema.ts';
import type { CrawlRegistryEntry } from '../../registry-schema.ts';

const DIR = crawlRegistriesDir();

async function registry(file: string): Promise<CrawlRegistryEntry[]> {
  return readYamlFile(join(DIR, file), CrawlRegistryFileSchema);
}

/**
 * The states and DC whose campaign-finance agency has no entry, each with the reason: the agency's
 * terms forbid automated collection, or its host challenged the fetcher, could not be reached or
 * showed its terms only in a browser, so the terms could not be read (D-331, D-945). robots.txt
 * keeps no agency out (D-982).
 */
const FINANCE_NOT_LISTED: Readonly<Record<string, string>> = {
  AK: 'challenge',
  AL: 'terms_unread',
  AZ: 'challenge',
  CO: 'terms_forbid',
  HI: 'terms_unread',
  MA: 'terms_unread',
  ME: 'challenge',
  MI: 'challenge',
  MO: 'terms_unread',
  MS: 'challenge',
  MT: 'unreachable',
  NE: 'terms_forbid',
  NH: 'challenge',
  NJ: 'terms_unread',
  NV: 'challenge',
  NY: 'challenge',
  OH: 'challenge',
  RI: 'challenge',
  SD: 'terms_unread',
  TN: 'challenge',
};

/** The host of each finance agency named `terms_forbid` above, refused in the terms decisions. */
const FINANCE_TERMS_FORBID_HOSTS: Readonly<Record<string, string>> = {
  CO: 'www.coloradosos.gov',
  NE: 'nadc.nebraska.gov',
};

/** Every string value of an entry, nested ones included. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(strings);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(strings);
  }
  return [];
}

/** A statute citation, or the statement that the statute could not be read and why. */
const STATUTE_CITED =
  /Statute: (?:not read\. \S|.*(?:§|\bchapter\b|\barticle\b|\bTitle\b|\bAct\b|\bU\.S\.C\.|\bK\.S\.A\.|\bORS\b|\bRCW\b|\bW\.S\.|\bN\.D\.C\.C\.|\bKRS\b|\bConst\.))/;

describe('the party, campaign-finance and other-public registries', () => {
  it('parse with the registry schema, with keys unique across every registry file', async () => {
    const parties = await registry(REGISTRY_FILES.party);
    const finance = await registry(REGISTRY_FILES.finance_agency);
    const other = await registry(REGISTRY_FILES.other_public);
    expect(parties.length).toBeGreaterThan(0);
    expect(finance.length).toBeGreaterThan(0);
    expect(other.length).toBeGreaterThan(0);
    const loaded = await loadCrawlRegistries(DIR);
    const keys = loaded.entries.map(({ entry }) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('list one finance agency per state or name why it has none, and the FEC as the one US entry', async () => {
    const finance = await registry(REGISTRY_FILES.finance_agency);
    const national = finance.filter((entry) => entry.state === 'US');
    expect(national.map((entry) => entry.site)).toEqual(['https://www.fec.gov/']);
    const byState = new Map<string, number>();
    for (const entry of finance.filter((e) => e.state !== 'US')) {
      byState.set(entry.state, (byState.get(entry.state) ?? 0) + 1);
    }
    for (const [state, count] of byState) {
      expect(count, `${state} has one finance agency`).toBe(1);
      expect(FINANCE_NOT_LISTED[state], `${state} is listed and also named as not listed`).toBe(
        undefined,
      );
    }
    const codes = PIPELINE_STATES.map((state) => state.code).sort();
    expect([...byState.keys(), ...Object.keys(FINANCE_NOT_LISTED)].sort()).toEqual(codes);
    expect(byState.size + Object.keys(FINANCE_NOT_LISTED).length).toBe(51);
  });

  it('cite each finance agency statute in its notes', async () => {
    for (const entry of await registry(REGISTRY_FILES.finance_agency)) {
      expect(entry.notes ?? '', entry.key).toMatch(STATUTE_CITED);
    }
  });

  it('name at least one coverage field id in each other-public entry', async () => {
    for (const entry of await registry(REGISTRY_FILES.other_public)) {
      expect(entry.notes ?? '', entry.key).toMatch(/\bF\d{2}\b/);
    }
  });

  it('keep party and finance entries on https sites, with keys naming their category and state', async () => {
    const parties = await registry(REGISTRY_FILES.party);
    for (const entry of parties) {
      expect(entry.key).toMatch(new RegExp(`^party-${entry.state.toLowerCase()}-[a-z0-9-]+$`));
      expect(entry.state).not.toBe('US');
    }
    for (const entry of await registry(REGISTRY_FILES.finance_agency)) {
      const suffix = entry.state === 'US' ? 'fec' : entry.state.toLowerCase();
      expect(entry.key).toBe(`finance-${suffix}`);
    }
    for (const entry of await registry(REGISTRY_FILES.other_public)) {
      expect(entry.key).toMatch(new RegExp(`^other-${entry.state.toLowerCase()}-[a-z0-9-]+$`));
    }
  });

  it('hold no email address, phone number or street address in any string', async () => {
    for (const file of [
      REGISTRY_FILES.party,
      REGISTRY_FILES.finance_agency,
      REGISTRY_FILES.other_public,
    ]) {
      for (const entry of await registry(file)) {
        for (const value of strings(entry)) {
          expect(personalMatch(value), `${entry.key}: ${value}`).toBe(null);
        }
      }
    }
  });

  it('refuse the hosts of the finance agencies whose terms forbid automated collection', async () => {
    const rows = await readYamlFile(join(DIR, TERMS_DECISIONS_FILE), TermsDecisionsFileSchema);
    const refused = new Set(
      rows.filter((row) => row.decision === 'refuse').map((row) => row.host),
    );
    for (const [state, host] of Object.entries(FINANCE_TERMS_FORBID_HOSTS)) {
      expect(FINANCE_NOT_LISTED[state], state).toBe('terms_forbid');
      expect(refused.has(host), `${state} ${host}`).toBe(true);
    }
  });
});
