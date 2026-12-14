import { describe, expect, it } from 'vitest';
import type { OwnWordsSourcesEntry } from '../lib/data-files-records.ts';
import { FM1_KEY, FM2_KEY, fixtureFacts, fixtureInputs } from './own-words.fixtures.ts';
import {
  normaliseSourceUrl,
  ownWordsOutOfScope,
  ownWordsPeople,
  scopeOfOwnWordsEntry,
} from './own-words-sources.ts';

const FM3_KEY = 'bioguide:Z900003';
const FM4_KEY = 'openstates:ocd-person/00000000-0000-4000-8000-000000000004';
const FEC_FILING = 'filing:ZZ|fec|2026-11-03|u.s. house district 1|Fixture Member 5';
const STATE_FILING = 'filing:NC|nc-sbe|2026-11-03|state house district 90|Fixture Member 6';
const NO_BODY_FILING = 'filing:WA|wa-sos|2026-11-03|state house district 1|Fixture Member 7';

function entry(person: string, url: string): OwnWordsSourcesEntry {
  return { person, urls: [url], source_kind: 'campaign_site', reviewed_on: '2026-12-01' };
}

async function inputs(reviewed: readonly OwnWordsSourcesEntry[] = []) {
  const { bodies } = await fixtureInputs(false);
  return {
    people: fixtureFacts(),
    bodies,
    congressUrls: new Map([[FM1_KEY, 'http://www.fm1.example.test/#top']]),
    openstatesLinks: new Map<string, readonly string[]>([
      [
        FM4_KEY,
        [
          'https://www.legislature.example.test/members/90',
          'https://fixture-member-4.example.test/',
          'http://legislature.example.test/house/90',
        ],
      ],
    ]),
    reviewed,
  };
}

describe('own-words people and sources (PIPE-own-words step 1)', () => {
  it('US takes the two chambers’ current officeholders', async () => {
    const people = ownWordsPeople('US', await inputs());
    // Fixture Member 3's Senate seat ended, and Fixture Member 4 sits in a state body.
    expect(people.map((p) => p.personKey)).toEqual([FM1_KEY, FM2_KEY]);
    const fm1 = people[0];
    // The full bundle's website and congress-legislators' url are one URL after the https upgrade.
    expect(fm1?.sources).toEqual([
      { url: 'https://www.fm1.example.test/', sourceKind: 'official_site', reviewed: false },
    ]);
    expect(fm1?.officialDomains).toEqual(['fm1.example.test']);
    expect(people[1]?.sources).toEqual([]);
    expect(people.map((p) => p.personKey)).not.toContain(FM3_KEY);
  });

  it("a state scope takes that state's bodies", async () => {
    const people = ownWordsPeople('NC', await inputs());
    expect(people.map((p) => p.personKey)).toEqual([FM4_KEY]);
  });

  it('a filing key with source fec is US, one with nc-sbe is NC', async () => {
    const i = await inputs();
    expect(scopeOfOwnWordsEntry(FEC_FILING, i.people, i.bodies)).toBe('US');
    expect(scopeOfOwnWordsEntry(STATE_FILING, i.people, i.bodies)).toBe('NC');
    expect(scopeOfOwnWordsEntry(FM4_KEY, i.people, i.bodies)).toBe('NC');
    expect(scopeOfOwnWordsEntry(FM1_KEY, i.people, i.bodies)).toBe('US');
    const reviewed = [
      entry(FEC_FILING, 'https://fm5.example.test/'),
      entry(STATE_FILING, 'https://fm6.example.test/'),
    ];
    const withReviewed = await inputs(reviewed);
    const us = ownWordsPeople('US', withReviewed).map((p) => p.personKey);
    const nc = ownWordsPeople('NC', withReviewed).map((p) => p.personKey);
    expect(us).toContain(FEC_FILING);
    expect(us).not.toContain(STATE_FILING);
    expect(nc).toContain(STATE_FILING);
    expect(nc).not.toContain(FEC_FILING);
    const fm6 = ownWordsPeople('NC', withReviewed).find((p) => p.personKey === STATE_FILING);
    expect(fm6?.sources).toEqual([
      { url: 'https://fm6.example.test/', sourceKind: 'campaign_site', reviewed: true },
    ]);
    // A reviewed URL is not an official site, so the walk has no domain for it.
    expect(fm6?.officialDomains).toEqual([]);
  });

  it('a person in no scope is skipped and counted', async () => {
    const reviewed = [
      entry(NO_BODY_FILING, 'https://fm7.example.test/'),
      entry('bioguide:Z900009', 'https://fm9.example.test/'),
      entry(FM2_KEY, 'https://fm2-campaign.example.test/'),
    ];
    const i = await inputs(reviewed);
    expect(scopeOfOwnWordsEntry(NO_BODY_FILING, i.people, i.bodies)).toBeNull();
    expect(scopeOfOwnWordsEntry('bioguide:Z900009', i.people, i.bodies)).toBeNull();
    expect(ownWordsOutOfScope(reviewed, i.people, i.bodies)).toBe(2);
    const all = [...ownWordsPeople('US', i), ...ownWordsPeople('NC', i)].map((p) => p.personKey);
    expect(all).not.toContain(NO_BODY_FILING);
    expect(all).not.toContain('bioguide:Z900009');
    const fm2 = ownWordsPeople('US', i).find((p) => p.personKey === FM2_KEY);
    expect(fm2?.sources).toEqual([
      { url: 'https://fm2-campaign.example.test/', sourceKind: 'campaign_site', reviewed: true },
    ]);
  });

  it("an Open States link off the body's hosts is not a source", async () => {
    const fm4 = ownWordsPeople('NC', await inputs())[0];
    expect(fm4?.sources.map((s) => s.url)).toEqual([
      'https://www.legislature.example.test/members/90',
      'https://legislature.example.test/house/90',
    ]);
    expect(fm4?.sources.every((s) => s.sourceKind === 'official_site')).toBe(true);
  });

  it('a source URL is https without its fragment, or nothing', () => {
    expect(normaliseSourceUrl('http://www.fm1.example.test/a#b')).toBe(
      'https://www.fm1.example.test/a',
    );
    expect(normaliseSourceUrl('ftp://www.fm1.example.test/')).toBeNull();
    expect(normaliseSourceUrl('not a url')).toBeNull();
  });
});
