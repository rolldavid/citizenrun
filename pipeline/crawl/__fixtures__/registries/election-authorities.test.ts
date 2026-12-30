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
 * that forbid automated collection. Nebraska's Secretary of State host is allowed under
 * terms-decisions.yaml and listed in election-authorities.yaml, leaving zero exceptions.
 */
const TERMS_REFUSED_STATE_OFFICES: readonly string[] = [];

const STATE_OFFICE_KEY = /^([a-z]{2})-state-election-office$/;

/**
 * County and parish office hosts whose published terms forbid automated collection or copying
 * (D-331 rule 6, D-982), read through the fetcher on 2026-12-05: they keep no entry.
 */
const TERMS_REFUSED_HOSTS: readonly string[] = [
  'www.calhouncountyil.gov',
  'www.colesco.illinois.gov',
  'www.cookcountyclerkil.gov',
  'marshallcountyillinois.gov',
  'jeffparishclerk.gov',
  'jpclerkofcourt.us',
];

/** The official list each state's county and local offices were read on. */
const LOCAL_LISTS: Readonly<Record<string, { source: string; page: string; count: number }>> = {
  IL: {
    source: 'il-county-election-offices',
    page: 'https://www.elections.il.gov/ElectionOperations/ElectionAuthorities.aspx',
    count: 78,
  },
  LA: {
    source: 'la-parish-election-offices',
    page: 'https://www.sos.la.gov/media/zjkbqxbo/clerk-of-court-and-registrar-of-voters-list.pdf',
    count: 33,
  },
  MO: {
    source: 'mo-county-election-offices',
    page: 'https://www.sos.mo.gov/elections/goVoteMissouri/localelectionauthority',
    count: 89,
  },
};

/** Dead, reassigned, suspended, or wrong-state hosts that must never appear for Missouri. */
const MO_EXCLUDED_HOSTS: readonly string[] = [
  'dallascountyvotes.org',
  'www.dallascountyvotes.org',
  'douglascountyvotes.org',
  'www.douglascountyvotes.org',
  'capecountyelections.com',
  'www.capecountyelections.com',
  'hickorycountymo.com',
  'www.hickorycountymo.com',
  'montgomerycountyclerk.com',
  'www.montgomerycountyclerk.com',
  'ozarkcounty.net',
  'www.ozarkcounty.net',
  'howellcountymo.gov',
  'www.howellcountymo.gov',
];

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

  it('keeps no entry on a host whose terms forbid automated collection', async () => {
    for (const entry of await entries()) {
      expect(TERMS_REFUSED_HOSTS, entry.key).not.toContain(new URL(entry.site).hostname);
    }
  });

  it('cites the state list for every Illinois, Louisiana, and Missouri local office', async () => {
    const local = (await entries()).filter((entry) => !STATE_OFFICE_KEY.test(entry.key));
    for (const [state, list] of Object.entries(LOCAL_LISTS)) {
      const offices = local.filter((entry) => entry.state === state);
      expect(offices, state).toHaveLength(list.count);
      for (const office of offices) {
        expect(office.listed_by, office.key).toEqual({ source: list.source, page: list.page });
        expect(office.terms.decision === 'allow' || office.terms.url === null, office.key).toBe(
          true,
        );
      }
    }
    for (const office of local.filter((entry) => entry.state === 'MO')) {
      expect(office.listed_by.page, office.key).not.toContain('govotemissouri/lealist');
      expect(MO_EXCLUDED_HOSTS, office.key).not.toContain(new URL(office.site).hostname);
    }
  });

  it('watches only https pages and cites the list each entry was read on', async () => {
    const list = await entries();
    const wiCounties = list.filter(
      (entry) => entry.state === 'WI' && !STATE_OFFICE_KEY.test(entry.key),
    );
    expect(wiCounties.length).toBeGreaterThanOrEqual(12);
    expect(wiCounties.some((entry) => entry.key === 'wi-sauk-county-clerk')).toBe(true);
    expect(wiCounties.some((entry) => entry.key === 'wi-oneida-county-clerk')).toBe(true);
    for (const entry of list) {
      expect(entry.site.startsWith('https://')).toBe(true);
      for (const page of entry.pages) {
        expect(page.url.startsWith('https://')).toBe(true);
      }
      expect(entry.listed_by.page.startsWith('https://')).toBe(true);
      expect(entry.terms.read_on <= entry.read_on).toBe(true);
    }
  });
});
