// Where each state publishes the campaign money filed with it: the page a reader is sent to for a
// state this app holds no campaign money of. A state with a scope in `data/funding/scopes.yaml` has
// that scope's own site (a test holds the two together); every other state has the site of the
// office its campaign reports are filed with, as the FEC's directory of state disclosure and
// election offices names it.

/** The page of each of the 50 states and DC, by code. */
export const STATE_MONEY_SITES: Readonly<Record<string, string>> = {
  AK: 'https://apoc.doa.alaska.gov/',
  AL: 'https://www.sos.alabama.gov/',
  AR: 'https://ethics-disclosures.sos.arkansas.gov/public/cf/downloads',
  AZ: 'https://seethemoney.az.gov/Reporting/AdvancedSearch/',
  CA: 'https://powersearch.sos.ca.gov/',
  CO: 'https://tracer.sos.colorado.gov/PublicSite/Search.aspx',
  CT: 'https://seec.ct.gov/Portal/eCRIS/CurPreYears',
  DC: 'https://efiling.ocf.dc.gov/ContributionExpenditure',
  DE: 'https://elections.delaware.gov/',
  FL: 'https://dos.fl.gov/elections/candidates-committees/campaign-finance/',
  GA: 'https://peachfile.ethics.ga.gov/',
  HI: 'https://hicscdata.hawaii.gov/',
  IA: 'https://webapp.iecdb.iowa.gov/publicReports/searchable-database',
  ID: 'https://sunshine.voteidaho.gov/public/cf/downloads',
  IL: 'https://www.elections.il.gov/',
  IN: 'https://www.in.gov/sos/elections/campaign-finance/',
  KS: 'https://www.kssos.org/elections/cfr_viewer/cfr_examiner_entry.aspx',
  KY: 'https://secure.kentucky.gov/kref/publicsearch/CandidateSearch',
  LA: 'https://www.ethics.la.gov/CampaignFinanceSearch/',
  MA: 'https://www.ocpf.us/Reports/SearchItems',
  MD: 'https://campaignfinance.maryland.gov/',
  ME: 'https://www.maine.gov/ethics/',
  MI: 'https://mi-boe.entellitrak.com/etk-mi-boe-prod/page.request.do?page=gov.mi.boe.component.cfrexport.page.cfrexportresults&pageSize=100&pageNumber=1&sortDirection=DESC&sortBy=year&type=',
  MN: 'https://cfb.mn.gov/reports-and-data/viewers/campaign-finance/candidates/',
  MO: 'https://mec.mo.gov/',
  MS: 'https://www.sos.ms.gov/elections-voting/campaign-finance',
  MT: 'https://politicalpractices.mt.gov/',
  NC: 'https://cf.ncsbe.gov/CFTxnLkup/AdvancedSearch',
  ND: 'https://cfrs.sos.nd.gov/public/home',
  NE: 'https://nadc.nebraska.gov/',
  NH: 'https://www.sos.nh.gov/',
  NJ: 'https://www.njelecefilesearch.com/SearchContributionToEntity',
  NM: 'https://www.sos.nm.gov/',
  NV: 'https://www.nvsos.gov/sos',
  NY: 'https://publicreporting.elections.ny.gov/CandidateCommitteeDisclosure/CandidateCommitteeDisclosure',
  OH: 'https://www.ohiosos.gov/',
  OK: 'https://oklahoma.gov/ethics.html',
  OR: 'https://sos.oregon.gov/elections/campaign-finance/Pages/default.aspx',
  PA: 'https://www.pa.gov/agencies/dos/programs/voting-and-elections/campaign-finance',
  RI: 'https://elections.ri.gov/',
  SC: 'https://ethicsfiling.sc.gov/',
  SD: 'https://sdsos.gov/',
  TN: 'https://www.tn.gov/tref',
  TX: 'https://www.ethics.texas.gov/data-reports/campaign-finance/search/',
  UT: 'https://disclosures.utah.gov/Search/AdvancedSearch',
  VA: 'https://cfreports.elections.virginia.gov/',
  VT: 'https://campaignfinance.vermont.gov/public/cf/downloads',
  WA: 'https://www.pdc.wa.gov/political-disclosure-reporting-data',
  WI: 'https://campaignfinance.wi.gov/browse-data/transactions',
  WV: 'https://cfrs.wvsos.gov/public/home',
  WY: 'https://www.wycampaignfinance.gov/WYCFWebApplication/GSF_SystemConfiguration/SearchContributions.aspx',
};

/**
 * The states whose campaign money is held back by a decision (L-42), not merely missing: said as
 * not shown while nothing of theirs is loaded.
 */
export const STATE_MONEY_NOT_SHOWN: readonly string[] = ['NC'];
