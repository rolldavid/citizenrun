// The pages that say where to vote: the code's tables against the file they copy, and every address
// held to a domain of its own state.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  VOTING_PAGES,
  VOTING_PAGES_NOT_FOR,
  createI18n,
  sendableAddress,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { isUnder, readVotingPages } from './check-voting-pages.ts';
import { repoRoot } from './lib/repo-root.ts';

const OfficesSchema = z.array(z.object({ key: z.string(), state: z.string(), site: z.string() }));
const ElectorsSchema = z.object({ states: z.array(z.object({ state: z.string() })) });

function readYaml(path: string): unknown {
  return parse(readFileSync(join(repoRoot(), path), 'utf8'));
}

const pages = readVotingPages();
const bare = (host: string): string => host.replace(/^www\./, '');
/** The host of each state's election office, as the federal directory of them lists it. */
const officeHosts = new Map(
  OfficesSchema.parse(readYaml('data/crawl-registries/election-authorities.yaml'))
    .filter((office) => office.key.endsWith('-state-election-office'))
    .map((office) => [office.state, bare(new URL(office.site).hostname)]),
);

const { t: say } = createI18n();
/** A state's code and its name in small letters with no space: "nd" and "northdakota". */
const marksOf = (state: string): string[] => [
  state.toLowerCase(),
  say(`common:state.${state.toLowerCase()}`, { defaultValue: state })
    .toLowerCase()
    .replaceAll(' ', ''),
];

/** A government's own domain (.gov, or .<state>.us) that carries the state's code or name, or the very host of its election office. */
function isOfStates(state: string, domain: string): boolean {
  const government = domain.endsWith('.gov') || domain.endsWith(`.${state.toLowerCase()}.us`);
  return (
    (government && marksOf(state).some((mark) => domain.includes(mark))) ||
    officeHosts.get(state) === domain
  );
}

describe('the pages that say where to vote', () => {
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

  it('the code leaves out the offices that a row names, each a known type', () => {
    expect(VOTING_PAGES_NOT_FOR).toEqual(
      Object.fromEntries(
        pages.flatMap(({ state, not_for: notFor, not_confirmed: notConfirmed }) => {
          const offices = [...(notFor?.offices ?? []), ...(notConfirmed ?? [])];
          return offices.length === 0 ? [] : [[state, offices]];
        }),
      ),
    );
    const types = z
      .array(z.object({ id: z.string() }))
      .parse(readYaml('data/office-types.yaml'))
      .map((type) => type.id);
    for (const offices of Object.values(VOTING_PAGES_NOT_FOR)) {
      expect(types).toEqual(expect.arrayContaining([...(offices ?? [])]));
    }
  });

  it("leads only to a domain of the row's own state", () => {
    for (const { state, url, hosts, not_for: notFor } of pages) {
      for (const address of [url, notFor?.page ?? null]) {
        expect(address === null || isUnder(address, hosts), `${state} ${String(address)}`).toBe(
          true,
        );
      }
      expect(
        hosts.filter((host) => !isOfStates(state, host)),
        state,
      ).toEqual([]);
    }
    // No domain serves two states.
    const all = pages.flatMap((page) => page.hosts);
    expect(new Set(all).size).toBe(all.length);
    // The rule itself: a look-alike, a third party and another state's office are none.
    for (const domain of ['texas.gov.example', 'vote.org', 'dcboe.org', 'ohiosos.gov']) {
      expect(isOfStates('TX', domain), domain).toBe(false);
    }
    expect(isUnder('https://www.votetexas.gov.example/', ['votetexas.gov'])).toBe(false);
    expect(isUnder('https://notvotetexas.gov/', ['votetexas.gov'])).toBe(false);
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
