import { describe, expect, it } from 'vitest';
import { readSharedSystemDirectories } from '../stages/local/shared-systems.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  ICOMPASS_CIVICWEB_KEY,
  isCivicWebPortalActive,
  loadDiscoveredCivicWebHostsSync,
  matchDiscoveredCivicWebHostsToUnits,
  parseCivicWebMeetingTypeList,
  parseCivicWebMembersHtml,
  readCivicWebStateRosters,
} from './icompass-civicweb.ts';
import type { DiscoveredCivicWebHost } from './icompass-civicweb.ts';

describe('icompass-civicweb', () => {
  it('discovers governing-body members.aspx?id=N links and rejects Zoning Appeals even on id=10', () => {
    const html = `
      <table>
        <tr>
          <td>Zoning Board of Appeals</td>
          <td>Last meeting: December 10, 2026</td>
          <td><a href="/portal/members.aspx?id=10">Members</a></td>
        </tr>
        <tr>
          <td>Town Council</td>
          <td>Last meeting: December 14, 2026</td>
          <td><a href="/portal/members.aspx?id=12">Members</a></td>
        </tr>
      </table>`;

    const types = parseCivicWebMeetingTypeList(html, 'https://coventryri.civicweb.net');
    expect(types).toEqual([
      {
        id: 10,
        title: 'Zoning Board of Appeals',
        membersUrl: 'https://coventryri.civicweb.net/portal/members.aspx?id=10',
        isGoverningBody: false,
        lastMeetingDate: '2026-12-10',
      },
      {
        id: 12,
        title: 'Town Council',
        membersUrl: 'https://coventryri.civicweb.net/portal/members.aspx?id=12',
        isGoverningBody: true,
        lastMeetingDate: '2026-12-14',
      },
    ]);
  });

  it('enforces the 60-day liveness guard, sign-in guard, and extracts sitting council members', () => {
    expect(isCivicWebPortalActive('2026-12-01', '2026-12-24')).toBe(true);
    expect(isCivicWebPortalActive('2025-09-15', '2026-12-24')).toBe(false);
    expect(isCivicWebPortalActive('2019-06-01', '2026-12-24')).toBe(false);

    const unit = { state: 'RI', kind: 'town' as const, name: 'Coventry', county: 'Kent' };
    const membersHtml = `
      <div class="member-card">
        <h3 class="member-name">Hilary Lima</h3>
        <div class="member-title">Council President - District 1</div>
        <a href="mailto:hlima@coventryri.gov">hlima@coventryri.gov</a>
      </div>
      <div class="member-card">
        <h3 class="member-name">Scott Cienki</h3>
        <div class="member-title">Council Member - District 2</div>
      </div>
      <div class="member-card">
        <h3 class="member-name">Jane Staff</h3>
        <div class="member-title">Town Clerk</div>
      </div>`;

    const ok = parseCivicWebMembersHtml(membersHtml, {
      sourceUrl: 'https://coventryri.civicweb.net/portal/members.aspx?id=12',
      readOn: '2026-12-24',
      unit,
      bodyTitle: 'Town Council',
      lastMeetingDate: '2026-12-14',
    });
    expect(ok.kind).toBe('ok');
    expect(ok.rows.map((r) => [r.holder?.full, r.seat, r.role])).toEqual([
      ['Hilary Lima', 'District 1', 'Council President - District 1'],
      ['Scott Cienki', 'District 2', 'Council Member - District 2'],
    ]);

    // Missing id -> sign-in required
    const noId = parseCivicWebMembersHtml(membersHtml, {
      sourceUrl: 'https://coventryri.civicweb.net/portal/members.aspx',
      readOn: '2026-12-24',
      unit,
      bodyTitle: 'Town Council',
      lastMeetingDate: '2026-12-14',
    });
    expect(noId.kind).toBe('sign_in_required');

    // Dead portal (last meeting > 60 days old) -> stale_portal
    const stale = parseCivicWebMembersHtml(membersHtml, {
      sourceUrl: 'https://coventryri.civicweb.net/portal/members.aspx?id=12',
      readOn: '2026-12-24',
      unit,
      bodyTitle: 'Town Council',
      lastMeetingDate: '2025-09-15',
    });
    expect(stale.kind).toBe('stale_portal');
  });

  it('loads verified U.S. CivicWeb hosts from discovered portals and excludes Canadian hosts', () => {
    const hosts = loadDiscoveredCivicWebHostsSync();
    expect(hosts.length).toBe(111);
    const byHost = new Map(hosts.map((h) => [h.host, h]));
    expect(byHost.has('plympton-wyoming.civicweb.net')).toBe(false);
    expect(byHost.get('coventryri.civicweb.net')).toMatchObject({
      state: 'RI',
      meetingTypeListUrl: 'https://coventryri.civicweb.net/Portal/MeetingTypeList.aspx',
      meetingsServiceUrl: 'https://coventryri.civicweb.net/Services/MeetingsService.svc/meetings',
    });
    expect(byHost.get('cityofjerseycity.civicweb.net')?.origin).toBe(
      'https://cityofjerseycity.civicweb.net',
    );
  });

  it('matches discovered CivicWeb hosts unambiguously to state units and blocks cross-state or ambiguous matches', () => {
    const hosts: DiscoveredCivicWebHost[] = [
      {
        host: 'coventryri.civicweb.net',
        state: 'RI',
        origin: 'https://coventryri.civicweb.net',
        meetingTypeListUrl: 'https://coventryri.civicweb.net/Portal/MeetingTypeList.aspx',
        meetingsServiceUrl: 'https://coventryri.civicweb.net/Services/MeetingsService.svc/meetings',
        seedUrls: ['https://coventryri.civicweb.net/Portal/MeetingTypeList.aspx'],
      },
      {
        host: 'newtonkansas.civicweb.net',
        state: 'AR', // Mis-tagged state in discovery source; subdomain explicitly names Kansas.
        origin: 'https://newtonkansas.civicweb.net',
        meetingTypeListUrl: 'https://newtonkansas.civicweb.net/Portal/MeetingTypeList.aspx',
        meetingsServiceUrl:
          'https://newtonkansas.civicweb.net/Services/MeetingsService.svc/meetings',
        seedUrls: ['https://newtonkansas.civicweb.net/Portal/MeetingTypeList.aspx'],
      },
      {
        host: 'calistoga.civicweb.net',
        state: 'CA',
        origin: 'https://calistoga.civicweb.net',
        meetingTypeListUrl: 'https://calistoga.civicweb.net/Portal/MeetingTypeList.aspx',
        meetingsServiceUrl: 'https://calistoga.civicweb.net/Services/MeetingsService.svc/meetings',
        seedUrls: ['https://calistoga.civicweb.net/Portal/MeetingTypeList.aspx'],
      },
      {
        host: 'maplecity.civicweb.net',
        state: 'RI',
        origin: 'https://maplecity.civicweb.net',
        meetingTypeListUrl: 'https://maplecity.civicweb.net/Portal/MeetingTypeList.aspx',
        meetingsServiceUrl: 'https://maplecity.civicweb.net/Services/MeetingsService.svc/meetings',
        seedUrls: ['https://maplecity.civicweb.net/Portal/MeetingTypeList.aspx'],
      },
    ];

    // RI matches Coventry cleanly; rejects ambiguous duplicate "Maple" cities.
    const riMatched = matchDiscoveredCivicWebHostsToUnits(
      'RI',
      [
        { source_key: 'census:440001', state: 'RI', name: 'Coventry town', kind: 'city' },
        { source_key: 'census:440002', state: 'RI', name: 'Maple city', kind: 'city' },
        { source_key: 'census:440003', state: 'RI', name: 'City of Maple', kind: 'city' },
      ],
      hosts,
    );
    expect(riMatched.map((m) => [m.portal.host, m.unit.source_key])).toEqual([
      ['coventryri.civicweb.net', 'census:440001'],
    ]);

    // KS recovers newtonkansas.civicweb.net even though discovery tagged it AR; AR rejects it.
    const ksMatched = matchDiscoveredCivicWebHostsToUnits(
      'KS',
      [{ source_key: 'census:200001', state: 'KS', name: 'Newton city', kind: 'city' }],
      hosts,
    );
    expect(ksMatched.map((m) => [m.portal.host, m.unit.source_key])).toEqual([
      ['newtonkansas.civicweb.net', 'census:200001'],
    ]);
    const arMatched = matchDiscoveredCivicWebHostsToUnits(
      'AR',
      [{ source_key: 'census:050001', state: 'AR', name: 'Newton city', kind: 'city' }],
      hosts,
    );
    expect(arMatched).toEqual([]);

    // Calistoga ends with "ga" but must NEVER falsely match in GA.
    const gaMatched = matchDiscoveredCivicWebHostsToUnits(
      'GA',
      [{ source_key: 'census:130001', state: 'GA', name: 'Calisto city', kind: 'city' }],
      hosts,
    );
    expect(gaMatched).toEqual([]);
  });

  it('reads a bounded rotating slice of CivicWeb portals, strips all contact PII, and wires into shared-systems', async () => {
    const portalA: DiscoveredCivicWebHost = {
      host: 'alphatownri.civicweb.net',
      state: 'RI',
      origin: 'https://alphatownri.civicweb.net',
      meetingTypeListUrl: 'https://alphatownri.civicweb.net/Portal/MeetingTypeList.aspx',
      meetingsServiceUrl: 'https://alphatownri.civicweb.net/Services/MeetingsService.svc/meetings',
      seedUrls: ['https://alphatownri.civicweb.net/Portal/MeetingTypeList.aspx'],
    };
    const portalB: DiscoveredCivicWebHost = {
      host: 'betatownri.civicweb.net',
      state: 'RI',
      origin: 'https://betatownri.civicweb.net',
      meetingTypeListUrl: 'https://betatownri.civicweb.net/Portal/MeetingTypeList.aspx',
      meetingsServiceUrl: 'https://betatownri.civicweb.net/Services/MeetingsService.svc/meetings',
      seedUrls: ['https://betatownri.civicweb.net/Portal/MeetingTypeList.aspx'],
    };

    const listHtml = `
      <table>
        <tr>
          <td>Zoning Board of Appeals</td>
          <td>Last meeting: December 10, 2026</td>
          <td><a href="/portal/members.aspx?id=10">Members</a></td>
        </tr>
        <tr>
          <td>Town Council</td>
          <td>Last meeting: December 15, 2026</td>
          <td><a href="/portal/members.aspx?id=12">Members</a></td>
        </tr>
      </table>`;

    const alphaMembers = `
      <div class="member-card">
        <h3 class="member-name">Jordan Alvarez</h3>
        <div class="member-title">Council President - District 1</div>
        <a href="mailto:jalvarez@alphatown.example.invalid">jalvarez@alphatown.example.invalid</a>
        <div class="phone">555-010-1234</div>
      </div>
      <div class="member-card">
        <h3 class="member-name">Taylor Brooks</h3>
        <div class="member-title">Council Member - District 2</div>
      </div>`;

    const betaMembers = `
      <div class="member-card">
        <h3 class="member-name">Morgan Ellis</h3>
        <div class="member-title">Council Member - At-Large</div>
      </div>`;

    const units = [
      { source_key: 'census:440101', state: 'RI', name: 'Alphatown', kind: 'city' as const },
      { source_key: 'census:440102', state: 'RI', name: 'Betatown', kind: 'city' as const },
    ];

    // Rotating slice of maxPortals=1 visits different portals on consecutive days.
    const bucket1 = createMemoryBucket();
    const replies = {
      [portalA.meetingTypeListUrl]: { body: listHtml, contentType: 'text/html' },
      'https://alphatownri.civicweb.net/portal/members.aspx?id=12': {
        body: alphaMembers,
        contentType: 'text/html',
      },
      [portalB.meetingTypeListUrl]: { body: listHtml, contentType: 'text/html' },
      'https://betatownri.civicweb.net/portal/members.aspx?id=12': {
        body: betaMembers,
        contentType: 'text/html',
      },
    };
    const day1 = await readCivicWebStateRosters(
      fixtureContext({
        bucket: bucket1,
        fetcher: fakeFetcher(bucket1, replies),
        now: new Date('2026-12-24T00:00:00Z'),
      }),
      'RI',
      units,
      { discoveredHosts: [portalA, portalB], maxPortals: 1 },
    );
    const bucket2 = createMemoryBucket();
    const day2 = await readCivicWebStateRosters(
      fixtureContext({
        bucket: bucket2,
        fetcher: fakeFetcher(bucket2, replies),
        now: new Date('2026-12-25T00:00:00Z'),
      }),
      'RI',
      units,
      { discoveredHosts: [portalA, portalB], maxPortals: 1 },
    );
    expect(day1?.kind).toBe('ok');
    expect(day2?.kind).toBe('ok');
    const seenNames = new Set([
      ...(day1?.kind === 'ok' ? day1.rows.map((r) => r.holder?.full) : []),
      ...(day2?.kind === 'ok' ? day2.rows.map((r) => r.holder?.full) : []),
    ]);
    expect(seenNames).toEqual(new Set(['Jordan Alvarez', 'Taylor Brooks', 'Morgan Ellis']));
    const serialized = JSON.stringify([day1, day2]);
    expect(serialized).not.toContain('jalvarez@');
    expect(serialized).not.toContain('555-010-1234');

    // Integration through readSharedSystemDirectories with a real discovered RI host (coventryri).
    const sharedBucket = createMemoryBucket();
    const coventryListUrl = 'https://coventryri.civicweb.net/Portal/MeetingTypeList.aspx';
    const coventryMembersUrl = 'https://coventryri.civicweb.net/portal/members.aspx?id=12';
    const sharedReads = await readSharedSystemDirectories(
      fixtureContext({
        bucket: sharedBucket,
        fetcher: fakeFetcher(sharedBucket, {
          [coventryListUrl]: { body: listHtml, contentType: 'text/html' },
          [coventryMembersUrl]: { body: alphaMembers, contentType: 'text/html' },
        }),
        now: new Date('2026-12-24T00:00:00Z'),
      }),
      'RI',
      [
        {
          source_key: 'census:440999',
          state: 'RI',
          name: 'Coventry',
          kind: 'city',
          website: 'https://coventryri.gov',
          census_active: true,
        },
      ],
      new Set([
        'civicplus-directory',
        'munibit-directory',
        'onboardgov',
        'civicclerk-rosters',
        'boardbook-school-boards',
        'keystoneagenda-pa-schools',
        'association-roster-recipes',
        'primegov',
        'escribe',
      ]),
    );
    const cwRead = sharedReads.find((r) => r.directory === ICOMPASS_CIVICWEB_KEY);
    expect(cwRead?.kind).toBe('ok');
    if (cwRead?.kind === 'ok') {
      expect(cwRead.rows.map((r) => r.holder?.full)).toEqual(['Jordan Alvarez', 'Taylor Brooks']);
    }
  });
});
