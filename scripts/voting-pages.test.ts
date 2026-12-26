// The pages that say where and when to vote: the code's table against the file it copies, and every
// address held to an official host.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, VOTING_PAGES, sendableAddress } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { repoRoot } from './lib/repo-root.ts';

const PagesSchema = z.array(
  z.strictObject({
    state: z.string().regex(/^[A-Z]{2}$/),
    url: SafeUrlSchema.nullable(),
    checked_on: z.iso.date(),
    checked_with: z.enum(['request', 'browser']),
    notes: z.string().min(1).optional(),
  }),
);
const OfficesSchema = z.array(z.object({ key: z.string(), state: z.string(), site: z.string() }));
const ElectorsSchema = z.object({ states: z.array(z.object({ state: z.string() })) });

function readYaml(path: string): unknown {
  return parse(readFileSync(join(repoRoot(), path), 'utf8'));
}

const pages = PagesSchema.parse(readYaml('data/voting-pages.yaml'));
const bare = (host: string): string => host.replace(/^www\./, '');
/** The host of each state's election office, as the federal directory of them lists it. */
const officeHosts = new Map(
  OfficesSchema.parse(readYaml('data/crawl-registries/election-authorities.yaml'))
    .filter((office) => office.key.endsWith('-state-election-office'))
    .map((office) => [office.state, bare(new URL(office.site).hostname)]),
);

/** A government's own name (.gov, or .<state>.us), or the very host of the state's election office. */
function isOfficial(state: string, url: string): boolean {
  const host = new URL(url).hostname;
  return (
    host.endsWith('.gov') ||
    host.endsWith(`.${state.toLowerCase()}.us`) ||
    officeHosts.get(state) === bare(host)
  );
}

describe('the pages that say where and when to vote', () => {
  it('has a row for every state and for the District of Columbia, in order', () => {
    const { states } = ElectorsSchema.parse(readYaml('data/electoral-votes.yaml'));
    expect(pages.map((page) => page.state)).toEqual(states.map((row) => row.state).sort());
  });

  it('the code carries the same addresses, and none for a state that has none', () => {
    expect(VOTING_PAGES).toEqual(
      Object.fromEntries(
        pages.flatMap((page) => (page.url === null ? [] : [[page.state, page.url]])),
      ),
    );
  });

  it('leads only to official hosts', () => {
    const others = pages.filter((page) => page.url !== null && !isOfficial(page.state, page.url));
    expect(others).toEqual([]);
    // The rule itself: a look-alike, a third party and another state's office are none.
    for (const url of [
      'https://vote.gov.example/',
      'https://www.vote.org/',
      'https://dcboe.org/',
    ]) {
      expect(isOfficial('TX', url), url).toBe(false);
    }
    expect(isOfficial('DC', 'https://www.dcboe.org/voters')).toBe(true);
  });

  it('holds no address that the API would keep back, none twice, and a reason for none', () => {
    const urls = pages.flatMap((page) => (page.url === null ? [] : [page.url]));
    expect(urls.map((url) => sendableAddress(url))).toEqual(urls);
    expect(new Set(urls).size).toBe(urls.length);
    for (const page of pages.filter((each) => each.url === null)) {
      expect(page.notes, page.state).toBeDefined();
    }
  });
});
