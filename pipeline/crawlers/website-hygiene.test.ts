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
    expect(data.heldMovedHosts.length).toBe(59);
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

  it('clears the eight sold and hijacked municipal domains for same-run discovery', () => {
    for (const host of [
      'beaveroklahoma.net',
      'belhavennc.us',
      'cityofbristow.org',
      'cityofkindrednd.com',
      'cityofwaynoka.com',
      'tecumsehok.com',
      'texhoma.us',
      'townofgatecity.com',
    ]) {
      expect(isKnownParkedHost(host), host).toBe(true);
      expect(resolveWebsiteHygiene({ webAddress: `https://${host}/` }), host).toEqual({
        action: 'clear_parked',
        previousHost: host,
        reason: 'parked_sale_page',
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

  it('clears per-unit wrong sites without blocking the rightful owner municipality', () => {
    // Madison Township (IN) listed the City of Madison site; clearing it keeps City of Madison intact.
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.madison-in.gov/',
        unitId: 'census:164205',
        state: 'IN',
        kind: 'township',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'madison-in.gov',
      reason: 'held_other_owner',
      needsDiscovery: true,
    });
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.madison-in.gov/',
        unitId: 'census:999999',
        state: 'IN',
        kind: 'city',
      }),
    ).toEqual({
      action: 'keep',
      url: 'https://www.madison-in.gov/',
    });

    // Town of Boley (OK) listed the City of Shawnee site; clearing it keeps City of Shawnee intact.
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.shawneeok.org/',
        unitId: 'census:133017',
        state: 'OK',
        kind: 'city',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'shawneeok.org',
      reason: 'held_other_owner',
      needsDiscovery: true,
    });
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.shawneeok.org/',
        unitId: 'census:999998',
        state: 'OK',
        kind: 'city',
      }),
    ).toEqual({
      action: 'keep',
      url: 'https://www.shawneeok.org/',
    });

    // Town of Clay City (IN) listed a community foundation site.
    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://www.claycity.net/',
        unitId: 'census:185243',
        state: 'IN',
        kind: 'city',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'claycity.net',
      reason: 'held_other_owner',
      needsDiscovery: true,
    });
  });

  it('blocks hijacked NH town and school domains and clears Northwood police URL for census:170079', () => {
    for (const host of [
      'www.newportnh.net',
      'www.pittsfieldnh.com',
      'www.windhamnewhampshire.com',
      'agawampublicschools.org',
      'plymouthschools.com',
    ]) {
      const bare = host.replace(/^www\./u, '');
      expect(isKnownParkedHost(host), host).toBe(true);
      expect(resolveWebsiteHygiene({ webAddress: `https://${host}/` }), host).toEqual({
        action: 'clear_parked',
        previousHost: bare,
        reason: 'held_other_owner',
        needsDiscovery: true,
      });
    }

    expect(
      resolveWebsiteHygiene({
        webAddress: 'https://northwoodpolice.org/',
        unitId: 'census:170079',
        state: 'NH',
        kind: 'town',
      }),
    ).toEqual({
      action: 'clear_parked',
      previousHost: 'northwoodpolice.org',
      reason: 'held_other_owner',
      needsDiscovery: true,
    });
  });
});
