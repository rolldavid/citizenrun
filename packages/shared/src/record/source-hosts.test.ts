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

  it('a record target type, a topic line and a topic link allow nothing yet', () => {
    for (const target of [
      'member_vote',
      'measure_label',
      'claim',
      'person_quote',
      'topic_line',
      'entity_topic_link',
    ] as const) {
      expect(allowedHostsFor(target, FACTS)).toEqual([]);
    }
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
