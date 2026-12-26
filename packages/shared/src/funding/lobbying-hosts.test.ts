import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { STATE_LOBBYING_HOSTS, lobbyingLinkAllowed } from './lobbying-hosts.ts';

describe("the official hosts of a state's lobbying filings", () => {
  it('names states only, each with whole lower-case hosts, each once', () => {
    const states = Object.keys(STATE_LOBBYING_HOSTS);
    expect(states.length).toBeGreaterThan(0);
    for (const state of states) {
      expect(STATE_CODES).toContain(state);
      const hosts = STATE_LOBBYING_HOSTS[state] ?? [];
      expect(hosts.length).toBeGreaterThan(0);
      expect(new Set(hosts).size).toBe(hosts.length);
      for (const host of hosts) {
        // A whole host, no `*.` pattern: a shared state domain also serves pages that are no filing.
        expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      }
    }
  });

  it("a link on the state's own list passes, whatever the state's campaign money", () => {
    expect(lobbyingLinkAllowed('WA', 'https://data.wa.gov/resource/abcd.json')).toBe(true);
    // Ohio, Maine, Indiana and Alabama have no money scope; Pennsylvania's names another host.
    expect(lobbyingLinkAllowed('OH', 'https://www2.jlec-olig.state.oh.us/olac/a')).toBe(true);
    expect(lobbyingLinkAllowed('PA', 'https://www.palobbyingservices.pa.gov/a')).toBe(true);
  });

  it("another state's host, another host, http and a state with no list are refused", () => {
    expect(lobbyingLinkAllowed('OH', 'https://data.wa.gov/resource/abcd.json')).toBe(false);
    expect(lobbyingLinkAllowed('WA', 'https://data.wa.gov.example.org/a')).toBe(false);
    expect(lobbyingLinkAllowed('WA', 'http://data.wa.gov/a')).toBe(false);
    expect(lobbyingLinkAllowed('WA', 'not a link')).toBe(false);
    // Maine's reporting site opens; the host of its data files does not.
    expect(lobbyingLinkAllowed('ME', 'https://mainelobbying.com/a')).toBe(true);
    expect(lobbyingLinkAllowed('ME', 'https://api.mainelobbying.com/a/csv')).toBe(false);
    expect(lobbyingLinkAllowed('ZZ', 'https://data.wa.gov/a')).toBe(false);
    expect(lobbyingLinkAllowed('constructor', 'https://data.wa.gov/a')).toBe(false);
  });

  it('a long filed link passes up to the length a stored link may have', () => {
    const long = `https://data.wa.gov/resource/abcd.json?q=${'a'.repeat(400)}`;
    expect(lobbyingLinkAllowed('WA', long)).toBe(true);
  });
});
