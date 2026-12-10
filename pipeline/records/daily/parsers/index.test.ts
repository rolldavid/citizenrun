import { describe, expect, it } from 'vitest';
import { parseRollCallKey } from '@citizenrun/shared/record';
import {
  NameIndex,
  compactName,
  dumpNameLinks,
  normaliseName,
  ownSiteVoteId,
  servesOn,
  uuidV5,
} from './common.ts';
import { OWN_SITE_PARSERS, OWN_SITE_PARSER_IDS, ownSiteParser } from './index.ts';
import { parseRollCalls as parseNc } from './nc-votes.ts';
import { parseRollCalls as parseWa } from './wa-lws.ts';

describe('the own-site parser registry', () => {
  it('names the Washington and North Carolina parsers', () => {
    expect(OWN_SITE_PARSER_IDS).toEqual(['nc-votes', 'wa-lws']);
    expect(ownSiteParser('wa-lws')).toMatchObject({
      id: 'wa-lws',
      state: 'WA',
      host: 'wslwebservices.leg.wa.gov',
    });
    expect(ownSiteParser('wa-lws')?.parseRollCalls).toBe(parseWa);
    expect(ownSiteParser('nc-votes')).toMatchObject({
      id: 'nc-votes',
      state: 'NC',
      host: 'www.ncleg.gov',
    });
    expect(OWN_SITE_PARSERS['nc-votes'].parseRollCalls).toBe(parseNc);
    expect(ownSiteParser('tx-journal')).toBeNull();
    expect(ownSiteParser('toString')).toBeNull();
  });
});

describe('own-site vote ids', () => {
  it('are RFC 9562 version 5 ids that the roll-call key parser accepts', () => {
    const url = 'https://www.ncleg.gov/Legislation/Votes/RollCallVoteTranscript/2025/S/697';
    // Computed independently with Python's uuid.uuid5 and the same namespace.
    expect(uuidV5(url)).toBe('9546ff82-7fe5-53a4-89e7-c7d76b67e6e7');
    const id = ownSiteVoteId(url);
    expect(id).toBe('ocd-vote/9546ff82-7fe5-53a4-89e7-c7d76b67e6e7');
    expect(parseRollCallKey(`openstates:${id}`)).toEqual({ source: 'openstates', voteId: id });
    expect(ownSiteVoteId(`${url}8`)).not.toBe(id);
  });
});

describe('names', () => {
  it('normalise as the alias files do, and compare with the dump without spaces', () => {
    expect(normaliseName('  John \t Lowery ')).toBe('John Lowery');
    expect(normaliseName('Paré')).toBe('Paré');
    expect(compactName('John Lowery')).toBe('JohnLowery');
    expect(compactName('D. Hall')).toBe(compactName('D.Hall'));
  });

  it('serve on the days of a membership, its last day included', () => {
    const memberships = [
      { orgId: 'org-a', start: '2025-01-01', end: '2026-07-28' },
      { orgId: 'org-b', start: '2023', end: null },
    ];
    expect(servesOn(memberships, 'org-a', '2026-07-28')).toBe(true);
    expect(servesOn(memberships, 'org-a', '2026-07-29')).toBe(false);
    expect(servesOn(memberships, 'org-a', '2024-12-31')).toBe(false);
    expect(servesOn(memberships, 'org-b', '2023-01-01')).toBe(true);
    expect(servesOn(memberships, 'org-c', '2025-06-01')).toBe(false);
    expect(servesOn(undefined, 'org-a', '2025-06-01')).toBe(false);
  });

  it('link through the dump only on the chamber the dump linked them on', () => {
    const events = [
      { id: 'ocd-vote/e1', organization_id: 'org-house' },
      { id: 'ocd-vote/e2', organization_id: 'org-senate' },
    ];
    const votes = [
      {
        vote_event_id: 'ocd-vote/e1',
        voter_name: 'Smith',
        voter_id: 'ocd-person/p1',
        option: 'yes',
      },
      {
        vote_event_id: 'ocd-vote/e1',
        voter_name: 'Smith',
        voter_id: 'ocd-person/p1',
        option: 'no',
      },
      {
        vote_event_id: 'ocd-vote/e2',
        voter_name: 'Smith',
        voter_id: 'ocd-person/p2',
        option: 'yes',
      },
      { vote_event_id: 'ocd-vote/e2', voter_name: 'Jones', voter_id: null, option: 'yes' },
      {
        vote_event_id: 'ocd-vote/e9',
        voter_name: 'Brown',
        voter_id: 'ocd-person/p3',
        option: 'yes',
      },
    ];
    const links = dumpNameLinks(events, votes);
    expect(links).toEqual([
      { orgId: 'org-house', name: 'Smith', personId: 'ocd-person/p1' },
      { orgId: 'org-senate', name: 'Smith', personId: 'ocd-person/p2' },
    ]);
    const always = [{ orgId: 'org-house', start: null, end: null }];
    const index = new NameIndex({
      dumpLinks: links,
      aliases: [
        { source_name: 'Present', person: 'openstates:ocd-person/p9' },
        { source_name: 'Jones', person: 'bioguide:J000001' },
      ],
      memberships: new Map([
        ['ocd-person/p1', always],
        ['ocd-person/p2', [{ orgId: 'org-senate', start: null, end: null }]],
        ['ocd-person/p9', always],
      ]),
    });
    expect(index.resolve('org-house', 'Smith', '2026-01-01')).toEqual({
      personId: 'ocd-person/p1',
    });
    expect(index.resolve('org-senate', ' Smith ', '2026-01-01')).toEqual({
      personId: 'ocd-person/p2',
    });
    // An option word is never a name, even with an alias; a non-Open States alias is not used.
    expect(index.resolve('org-house', 'Present', '2026-01-01')).toEqual({ miss: 'unmatched' });
    expect(index.resolve('org-senate', 'Jones', '2026-01-01')).toEqual({ miss: 'unmatched' });
    expect(index.resolve('org-house', 'Brown', '2026-01-01')).toEqual({ miss: 'unmatched' });
  });
});
