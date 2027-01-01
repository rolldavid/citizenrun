import { describe, expect, it } from 'vitest';
import {
  isCivicWebPortalActive,
  loadDiscoveredCivicWebHostsSync,
  parseCivicWebMeetingTypeList,
  parseCivicWebMembersHtml,
} from './icompass-civicweb.ts';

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
});
