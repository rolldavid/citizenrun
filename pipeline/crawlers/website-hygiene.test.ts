import { describe, expect, it } from 'vitest';
import {
  isKnownParkedHost,
  loadWebsiteHygieneData,
  lookupGovReplacement,
  lookupMovedAddress,
  resolveWebsiteHygiene,
} from './website-hygiene.ts';

describe('website-hygiene', () => {
  it('loads the verified website hygiene dataset with parked hosts, .gov replacements, and moved sites', () => {
    const data = loadWebsiteHygieneData();
    expect(data.version).toBe(1);
    expect(data.parkedHosts.length).toBeGreaterThanOrEqual(600);
    expect(data.govReplacements.length).toBe(147);
    expect(data.movedAddresses.length).toBe(576);
    expect(data.heldMovedHosts.length).toBe(54);
  });

  it('holds verified wrong municipal targets and removes them from moved addresses', () => {
    for (const host of [
      'bloomfieldct.org',
      'clintonct.com',
      'cheshire-ma.com',
      'haverhillnh.com',
      'schwenksvilleboro.org',
      'ringtownborough.com',
      'savannaillinois.com',
      'emilymn.com',
      'manchester.com',
      'jaspertn.com',
    ]) {
      expect(isKnownParkedHost(host), host).toBe(true);
      expect(lookupMovedAddress({ hostOrUrl: host }), host).toBeNull();
      expect(resolveWebsiteHygiene({ webAddress: `https://${host}/` }), host).toEqual({
        action: 'clear_parked',
        previousHost: host,
        reason: 'held_other_owner',
        needsDiscovery: true,
      });
    }
  });

  it('identifies known parked and hijacked hosts with or without www/scheme', () => {
    expect(isKnownParkedHost('springsgov.com')).toBe(true);
    expect(isKnownParkedHost('https://www.springsgov.com/index.html')).toBe(true);
    expect(isKnownParkedHost('algercourthouse.com')).toBe(true);
    expect(isKnownParkedHost('altoonaiowa.com')).toBe(true);
    expect(isKnownParkedHost('https://www.aspen.gov/')).toBe(false);
  });

  it('replaces parked hosts with verified live .gov domains and respects unit kind', () => {
    expect(
      lookupGovReplacement({
        hostOrUrl: 'https://www.algercourthouse.com/',
        unitId: 'census:166579',
        state: 'MI',
        kind: 'county',
      }),
    ).toBe('https://algercounty.gov/');

    expect(
      resolveWebsiteHygiene({
        webAddress: 'http://aclink.org',
        unitId: '183765',
        state: 'NJ',
        kind: 'county',
      }),
    ).toEqual({
      action: 'replace_gov',
      url: 'https://atlanticcountynj.gov/',
      previousHost: 'aclink.org',
    });

    // Wrong unit kind must not cross-match
    expect(
      lookupGovReplacement({
        hostOrUrl: 'aclink.org',
        state: 'NJ',
        kind: 'city',
      }),
    ).toBeNull();
  });

  it('replaces verified moved forwarding domains with their official landing URLs', () => {
    expect(
      lookupMovedAddress({
        hostOrUrl: 'https://aatwp.org/',
        unitId: 'census:225631',
        state: 'MI',
        kind: 'township',
      }),
    ).toBe('https://annarbortownship.gov/');

    expect(
      resolveWebsiteHygiene({
        webAddress: 'www.aspenpitkin.com',
        state: 'CO',
        kind: 'city',
      }),
    ).toEqual({
      action: 'replace_moved',
      url: 'https://www.aspen.gov/',
      previousHost: 'aspenpitkin.com',
    });
  });

  it('clears parked sale pages and hijacked forwarders for same-run discovery', () => {
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.altoonaiowa.com/',
        state: 'IA',
        kind: 'city',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'altoonaiowa.com',
      reason: 'held_other_owner',
      needsDiscovery: true,
    });

    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.chamberscounty.com/',
        state: 'AL',
        kind: 'county',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'chamberscounty.com',
      reason: 'parked_sale_page',
      needsDiscovery: true,
    });

    expect(
      resolveWebsiteHygiene({
        webAddress: 'http://www.fairmount-in.us/',
        state: 'IN',
        kind: 'city',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'fairmount-in.us',
      reason: 'parked_sale_page',
      needsDiscovery: true,
    });

    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.example-town.gov/',
        state: 'CO',
        kind: 'city',
      }),
    ).toEqual({
      action: 'keep',
      url: 'https://www.example-town.gov/',
    });
  });
});
