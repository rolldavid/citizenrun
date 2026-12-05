// The election-authority crawl registry (PIPE-data-registers, D-945): the committed file parses,
// lists one state election office for every state and DC, and holds no personal field.
import { join } from 'node:path';
import { STATE_CODES } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readYamlFile } from '../../../lib/yaml.ts';
import { CrawlRegistryFileSchema, crawlRegistriesDir } from '../../registry-schema.ts';
import type { CrawlRegistryEntry } from '../../registry-schema.ts';

const FILE = join(crawlRegistriesDir(), 'election-authorities.yaml');

/** The 50 states and the District of Columbia: the first 51 state-level codes. */
const STATES_AND_DC: readonly string[] = STATE_CODES.slice(0, 51);

/**
 * States whose state election office has no entry because every site of that office links terms
 * that forbid automated collection (D-331 rule 6): Nebraska's offices link the state portal's
 * policies, which forbid any robot, spider or scraper to monitor or copy the site's pages.
 */
const TERMS_REFUSED_STATE_OFFICES: readonly string[] = ['NE'];

const STATE_OFFICE_KEY = /^([a-z]{2})-state-election-office$/;

/** Field names that would hold a person rather than an office. */
const PERSON_FIELD = /director|official|clerk_name|contact|person|staff|supervisor_name|email|phone/i;

/** Every entry names an office, never a person. */
const OFFICE_NAME =
  /(office|election|elections|clerk|board|supervisor|division|registrar|registration|auditor|commission|officials)\b/i;

async function entries(): Promise<CrawlRegistryEntry[]> {
  return readYamlFile(FILE, CrawlRegistryFileSchema);
}

function stateOffices(list: readonly CrawlRegistryEntry[]): CrawlRegistryEntry[] {
  return list.filter((entry) => STATE_OFFICE_KEY.test(entry.key));
}

describe('the election-authority registry', () => {
  it('parses with the registry file schema', async () => {
    const list = await entries();
    expect(list.length).toBeGreaterThan(51);
  });

  it('lists one state election office for each state and DC, save the terms exceptions', async () => {
    expect(STATES_AND_DC).toHaveLength(51);
    expect(STATES_AND_DC).toContain('DC');
    const offices = stateOffices(await entries());
    const states = offices.map((entry) => entry.state).sort();
    const expected = STATES_AND_DC.filter(
      (state) => !TERMS_REFUSED_STATE_OFFICES.includes(state),
    ).sort();
    expect(states).toEqual(expected);
    expect(offices).toHaveLength(51 - TERMS_REFUSED_STATE_OFFICES.length);
    for (const office of offices) {
      expect(office.key).toBe(`${office.state.toLowerCase()}-state-election-office`);
      expect(office.listed_by.page).toBe('https://www.usa.gov/state-election-office');
    }
  });

  it('gives every county and local office a state code, never US', async () => {
    const local = (await entries()).filter((entry) => !STATE_OFFICE_KEY.test(entry.key));
    expect(local.length).toBeGreaterThan(0);
    for (const entry of local) {
      expect(STATES_AND_DC).toContain(entry.state);
      expect(entry.key.startsWith(`${entry.state.toLowerCase()}-`)).toBe(true);
    }
  });

  it('holds no field for a person and names an office in every entry', async () => {
    for (const entry of await entries()) {
      for (const field of Object.keys(entry)) {
        expect(field).not.toMatch(PERSON_FIELD);
      }
      expect(entry.name).toMatch(OFFICE_NAME);
    }
  });

  it('watches only https pages and cites the list each entry was read on', async () => {
    for (const entry of await entries()) {
      expect(entry.site.startsWith('https://')).toBe(true);
      for (const page of entry.pages) {
        expect(page.url.startsWith('https://')).toBe(true);
      }
      expect(entry.listed_by.page.startsWith('https://')).toBe(true);
      expect(entry.terms.read_on <= entry.read_on).toBe(true);
    }
  });
});
