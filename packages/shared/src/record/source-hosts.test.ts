import { describe, expect, it } from 'vitest';
import { FEC_HOSTS, allowedHostsFor, hostAllowed } from './source-hosts.ts';

const FACTS = {
  bodyHosts: ['clerk.example.test'],
  stateMoneyHosts: ['*.money.example.test', 'WWW.FEC.GOV'],
  personSiteHosts: ['person.example.test'],
  entityHosts: ['committee.example.test', 'fec.gov'],
};
const FEDERAL = { ...FACTS, stateMoneyHosts: [] };

describe('allowedHostsFor', () => {
  it('money_row and finance_link: the FEC hosts, then the state money hosts, each once, lower-cased', () => {
    const state = ['fec.gov', 'www.fec.gov', 'docquery.fec.gov', '*.money.example.test'];
    expect(allowedHostsFor('money_row', FACTS)).toEqual(state);
    expect(allowedHostsFor('finance_link', FACTS)).toEqual(state);
    expect(allowedHostsFor('money_row', FEDERAL)).toEqual([...FEC_HOSTS]);
  });

  it('funding_none: exactly the FEC hosts, whatever the state money hosts hold', () => {
    expect(allowedHostsFor('funding_none', FACTS)).toEqual([...FEC_HOSTS]);
  });

  it('entity_link and entity_platform: the FEC hosts, then the entity hosts', () => {
    const hosts = ['fec.gov', 'www.fec.gov', 'docquery.fec.gov', 'committee.example.test'];
    expect(allowedHostsFor('entity_link', FACTS)).toEqual(hosts);
    expect(allowedHostsFor('entity_platform', FACTS)).toEqual(hosts);
  });

  it('member_vote, measure_label and claim: the body hosts', () => {
    for (const target of ['member_vote', 'measure_label', 'claim'] as const) {
      expect(allowedHostsFor(target, FACTS)).toEqual(['clerk.example.test']);
    }
  });

  it('person_quote: the person site hosts', () => {
    expect(allowedHostsFor('person_quote', FACTS)).toEqual(['person.example.test']);
  });

  it('topic_line: the FEC hosts, then the state money hosts', () => {
    expect(allowedHostsFor('topic_line', FACTS)).toEqual([
      'fec.gov',
      'www.fec.gov',
      'docquery.fec.gov',
      '*.money.example.test',
    ]);
    expect(allowedHostsFor('topic_line', FEDERAL)).toEqual([...FEC_HOSTS]);
  });

  it('entity_topic_link: the FEC hosts, then the entity hosts', () => {
    expect(allowedHostsFor('entity_topic_link', FACTS)).toEqual([
      'fec.gov',
      'www.fec.gov',
      'docquery.fec.gov',
      'committee.example.test',
    ]);
  });

  it('body hosts are lower-cased and kept once, in first-seen order', () => {
    const facts = {
      ...FACTS,
      bodyHosts: ['Clerk.House.gov', 'www.congress.gov', 'clerk.house.gov'],
    };
    expect(allowedHostsFor('measure_label', facts)).toEqual([
      'clerk.house.gov',
      'www.congress.gov',
    ]);
  });

  it('voteview.com is refused for a vote whose body hosts are clerk.house.gov', () => {
    const hosts = allowedHostsFor('member_vote', { ...FACTS, bodyHosts: ['clerk.house.gov'] });
    expect(hostAllowed('https://voteview.com/rollcall/RH1190123', hosts)).toBe(false);
    expect(hostAllowed('https://clerk.house.gov/Votes/2025123', hosts)).toBe(true);
  });

  it('*.house.gov matches clerk.house.gov and not house.gov', () => {
    expect(hostAllowed('https://clerk.house.gov/Votes/2025123', ['*.house.gov'])).toBe(true);
    expect(hostAllowed('https://house.gov/x', ['*.house.gov'])).toBe(false);
  });

  it('http:// is refused for a record target', () => {
    const hosts = allowedHostsFor('claim', { ...FACTS, bodyHosts: ['clerk.house.gov'] });
    expect(hostAllowed('http://clerk.house.gov/Votes/2025123', hosts)).toBe(false);
  });
});

describe('hostAllowed', () => {
  it('allows a filing page on an FEC host', () => {
    expect(
      hostAllowed('https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/', FEC_HOSTS),
    ).toBe(true);
  });

  it('refuses http, a lookalike host and credentials', () => {
    expect(hostAllowed('http://www.fec.gov/x', FEC_HOSTS)).toBe(false);
    expect(hostAllowed('https://docquery.fec.gov.example.com/x', FEC_HOSTS)).toBe(false);
    expect(hostAllowed('https://user:pw@www.fec.gov/x', FEC_HOSTS)).toBe(false);
  });

  it('compares hosts and patterns without case', () => {
    expect(hostAllowed('https://WWW.FEC.GOV/x', FEC_HOSTS)).toBe(true);
    expect(hostAllowed('https://www.fec.gov/x', ['WWW.FEC.GOV'])).toBe(true);
  });

  it('a *. pattern allows subdomains only', () => {
    expect(hostAllowed('https://app.leg.wa.gov/x', ['*.leg.wa.gov'])).toBe(true);
    expect(hostAllowed('https://leg.wa.gov/x', ['*.leg.wa.gov'])).toBe(false);
    expect(hostAllowed('https://evilleg.wa.gov/x', ['*.leg.wa.gov'])).toBe(false);
  });

  it('refuses a URL longer than 200 characters', () => {
    const base = 'https://www.fec.gov/';
    expect(hostAllowed(base + 'a'.repeat(200 - base.length), FEC_HOSTS)).toBe(true);
    expect(hostAllowed(base + 'a'.repeat(201 - base.length), FEC_HOSTS)).toBe(false);
  });

  it('allows a URL with a port by its host', () => {
    expect(hostAllowed('https://www.fec.gov:443/x', FEC_HOSTS)).toBe(true);
  });
});
