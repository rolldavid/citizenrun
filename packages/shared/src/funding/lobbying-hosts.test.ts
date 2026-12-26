import { describe, expect, it } from 'vitest';
import { STATE_CODES } from '../constants/geo.ts';
import { STATE_LOBBYING_SITES, lobbyingLinkOf } from './lobbying-hosts.ts';
import type { StateLobbyingSite } from './lobbying-hosts.ts';

/** For each state an address its source answers with data at, and one a reader can read. */
const ADDRESSES: Readonly<Record<string, { data: string; readable: string }>> = {
  AL: {
    data: 'https://ethics.alabama.gov/search/export.csv',
    readable: 'https://ethics.alabama.gov/search/LobbyistPrincipalValue.aspx?id=1&type=pqlr',
  },
  AR: {
    data: 'https://api-ethics-disclosures.sos.arkansas.gov/api/PublicLobbyist/GetPublicLobbyistTransaction',
    readable: 'https://ethics-disclosures.sos.arkansas.gov/public/lobbyist/1',
  },
  CA: {
    data: 'https://campaignfinance.cdn.sos.ca.gov/dbwebexport.zip',
    readable:
      'https://www.sos.ca.gov/campaign-lobbying/helpful-resources/raw-data-campaign-finance-and-lobbying-activity',
  },
  CO: {
    data: 'https://data.colorado.gov/resource/dxfk-9ifj.json',
    readable: 'https://www.coloradosos.gov/lobby/SearchPrincipal.do',
  },
  CT: {
    data: 'https://www.oseapps.ct.gov/NewLobbyist/PublicReports/list.xls',
    readable: 'https://www.oseapps.ct.gov/NewLobbyist/PublicReports/PublicDashboard.aspx',
  },
  DC: {
    data: 'https://efiler.bega.dc.gov/api/lrr/search/3/0/0/2026',
    readable: 'https://efiler.bega.dc.gov/LRRSearch/1',
  },
  DE: {
    data: 'https://pirsapi.delaware.gov/Data/LobbyingActivity?GeneralAssemblySession=153',
    readable: 'https://depic.delaware.gov/lobbying/lobbying-forms-and-instructions/',
  },
  FL: {
    data: 'https://www.floridalobbyist.gov/CompensationReportSearch/DownloadCompReport',
    readable: 'https://www.flhouse.gov/LD/default.aspx?lyi=13&search=1',
  },
  GA: {
    data: 'https://api-peachfile.ethics.ga.gov/api/PublicLobGrids/GetPublicExpenditureData',
    readable: 'https://media.ethics.ga.gov/search/Lobbyist/Lobbyist_ByName.aspx',
  },
  ID: {
    data: 'https://api-sunshine.voteidaho.gov/api/PublicLobGrids/GetPublicExpenditureData',
    readable: 'https://sunshine.voteidaho.gov/public/lobbyistmodule/report',
  },
  IN: {
    data: 'https://secure.in.gov/apps/ilrc/lobbyist/api/public/filings/search',
    readable: 'https://secure.in.gov/apps/ilrc/lobbyist/filing/1',
  },
  KS: {
    data: 'https://kpdc.kansas.gov/wp-json/wp/v2/media?per_page=100',
    readable: 'https://kpdc.kansas.gov/wp-content/uploads/2026/07/Recipients-2026.pdf',
  },
  KY: {
    data: 'https://klec.ky.gov/Reports/Reports/lecbills2026.rtf',
    readable: 'https://klec.ky.gov/Reports/Pages/default.aspx',
  },
  MD: {
    data: 'https://lobby-ethics.maryland.gov/public_access?export=true&filters[report_type]=Activity',
    readable: 'https://lobby-ethics.maryland.gov/public_access/current_employer_list',
  },
  ME: {
    data: 'https://api.mainelobbying.com/api/advanced-search/monthly-report/bills-and-issues/csv',
    readable: 'https://mainelobbying.com/client/1',
  },
  MI: {
    data: 'https://www.michigan.gov/sos/-/media/lobby/2024.xlsx',
    readable: 'https://www.michigan.gov/sos/elections/disclosure/lobby/2024',
  },
  MN: {
    data: 'https://cfb.mn.gov/reports-and-data/self-help/data-downloads/lobbying/?download=-728390027',
    readable: 'https://cfb.mn.gov/reports-and-data/viewers/lobbying/lobbying-organizations/',
  },
  MT: {
    data: 'https://lobbyist-ext.mt.gov/LobbyistRegistration/public/downloadReports/downloadFile',
    readable: 'https://lobbyist-ext.mt.gov/LobbyistRegistration/public/principal/1',
  },
  NC: {
    data: 'https://www.sosnc.gov/lobbying/principals2025.xlsx',
    readable: 'https://www.sosnc.gov/divisions/lobbying/directory',
  },
  NE: {
    data: 'https://nebraskalegislature.gov/lobbyist/list.csv',
    readable: 'https://nebraskalegislature.gov/FloorDocs/109/PDF/Lobby/activity_final_by_bill.pdf',
  },
  NV: {
    data: 'https://www.leg.state.nv.us/Lobbyist/Report/Export/83rd2025',
    readable: 'https://www.leg.state.nv.us/Lobbyist/Report/Clients/83rd2025',
  },
  NY: {
    data: 'https://data.ny.gov/resource/t9kf-dqbc.json?form_submission_id=1',
    readable: 'https://reports.ethics.ny.gov/publicreports/Default.aspx?r=1',
  },
  OH: {
    data: 'https://www2.jlec-olig.state.oh.us/OLAC/Reports/DecisionSearches/LegislativeCsvExport?StartingPeriodId=208&EndingPeriodId=208',
    readable: 'https://www2.jlec-olig.state.oh.us/OLAC/Reports/Employers/FormsFiledSearch',
  },
  PA: {
    data: 'https://www.palobbyingservices.pa.gov/Public/report.zip',
    readable: 'https://www.palobbyingservices.pa.gov/Public/wfSearch.aspx?id=1',
  },
  RI: {
    data: 'https://lobbytracker.sos.ri.gov/api/profiles',
    readable: 'https://lobbytracker.sos.ri.gov/LobbyTrackerSearch/Profiles?FlowType=onLoad',
  },
  SC: {
    data: 'https://lobbyistfiling.sc.gov/api/public-reporting/compilation-report?year=2026',
    readable: 'https://lobbyistfiling.sc.gov/lobbying-activity',
  },
  SD: {
    data: 'https://sosenterprise.sd.gov/BusinessServices/Lobbyist/list.csv',
    readable: 'https://sosenterprise.sd.gov/businessservices/lobbyist/default.aspx',
  },
  TN: {
    data: 'https://ilobbysearch.app.tn.gov/ilobbysearch/export.htm',
    readable: 'https://ilobbysearch.app.tn.gov/ilobbysearch/report.htm?id=1',
  },
  TX: {
    data: 'https://prd.tecprd.ethicsefile.com/public/lobby/public/TEC_LA_CSV.zip',
    readable: 'https://www.ethics.texas.gov/data-reports/lobby/activities/',
  },
  UT: {
    data: 'https://lobbyist.utah.gov/Search/AdvancedSearch/GenerateReport?ReportYear=2026&EntityType=LOBB',
    readable: 'https://lobbyist.utah.gov/Search/LobbyistByPrincipal',
  },
  VT: {
    data: 'https://lobbying.vermont.gov/publicsearch/export',
    readable: 'https://lobbying.vermont.gov/publicsearch/gifts',
  },
  WA: {
    data: 'https://data.wa.gov/resource/biux-xiwe.json',
    readable: 'https://my.pdc.wa.gov/lobbyist/public/-/#/public/l3-report/2062187',
  },
  WI: {
    data: 'https://lobbying.wi.gov/What/WhatAreTheyLobbyingAbout/2025REG/ReportExport?outRpt=PDF',
    readable: 'https://lobbying.wi.gov/What/BillInformation/2025REG/Information/21071',
  },
  WV: {
    data: 'https://ethics.wv.gov/media/1368/download?inline',
    readable: 'https://ethics.wv.gov/media/spending-2026-2.pdf',
  },
};

const STATES = Object.keys(STATE_LOBBYING_SITES);

describe("the official sites of a state's lobbying filings", () => {
  it('names states only, each with whole lower-case hosts, each host once', () => {
    for (const state of STATES) {
      const site = STATE_LOBBYING_SITES[state];
      const hosts = [...(site?.hosts ?? []), ...(site?.dataHosts ?? [])];
      expect(STATE_CODES).toContain(state);
      expect(hosts.length).toBeGreaterThan(0);
      expect(new Set(hosts).size).toBe(hosts.length);
      for (const host of hosts) {
        // A whole host, no `*.` pattern: a shared state domain also serves pages that are no filing.
        expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
      }
    }
    // Every state is tried below.
    expect(Object.keys(ADDRESSES)).toEqual(STATES);
  });

  it.each(STATES)('%s: a file or an API answer shows the page, a page stands as it is', (state) => {
    const page = STATE_LOBBYING_SITES[state]?.page ?? null;
    const { data = '', readable = '' } = ADDRESSES[state] ?? {};
    expect(page).toMatch(/^https:\/\/[^/]+\//);
    // The page is no file itself: on a host of the state's own list it stands as it is.
    const open: StateLobbyingSite = { page: null, hosts: [new URL(page ?? '').host] };
    expect(lobbyingLinkOf(state, page ?? '', { [state]: open })).toBe(page);
    expect(lobbyingLinkOf(state, data)).toBe(page);
    expect(lobbyingLinkOf(state, readable)).toBe(readable);
  });

  it('a file of a state with no page leads nowhere, and its pages still open', () => {
    const sites = {
      OH: { page: null, hosts: ['www.example.gov'], dataHosts: ['api.example.gov'] },
    };
    expect(lobbyingLinkOf('OH', 'https://www.example.gov/a/list.csv', sites)).toBeNull();
    expect(lobbyingLinkOf('OH', 'https://api.example.gov/a', sites)).toBeNull();
    expect(lobbyingLinkOf('OH', 'https://www.example.gov/a', sites)).toBe(
      'https://www.example.gov/a',
    );
  });

  it("another state's host, another host, http and a state with no list lead nowhere", () => {
    expect(lobbyingLinkOf('OH', 'https://my.pdc.wa.gov/a')).toBeNull();
    expect(lobbyingLinkOf('WA', 'https://data.wa.gov.example.org/a')).toBeNull();
    expect(lobbyingLinkOf('WA', 'http://my.pdc.wa.gov/a')).toBeNull();
    expect(lobbyingLinkOf('WA', 'not a link')).toBeNull();
    expect(lobbyingLinkOf('IL', 'https://www.ilsos.gov/a')).toBeNull();
    expect(lobbyingLinkOf('ZZ', 'https://data.wa.gov/a')).toBeNull();
    expect(lobbyingLinkOf('constructor', 'https://data.wa.gov/a')).toBeNull();
  });

  it('a long filed link passes up to the length a stored link may have', () => {
    const long = `https://my.pdc.wa.gov/lobbyist?q=${'a'.repeat(400)}`;
    expect(lobbyingLinkOf('WA', long)).toBe(long);
  });
});
