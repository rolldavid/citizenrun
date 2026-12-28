/** The ids of the Funding section and of the parts the screen names for it. */
export const FUNDING_TEST_IDS = {
  section: 'funding.section',
  sectionRetry: 'funding.section-retry',
  sectionPeriod: 'funding.section-period',
  share: 'funding.share',
  sectionScreen: 'funding.section-screen',
  methodLink: 'funding.method-link',
  period: 'funding.period',
  notShown: 'funding.not-shown',
  footer: 'funding.footer',
  detail: 'funding.detail',
  screen: 'funding.screen',
  screenRetry: 'funding.screen-retry',
  person: 'funding.person',
  notFound: 'funding.not-found',
  notFoundAction: 'funding.not-found-action',
} as const;

/** The ids of SCR-committees-id's blocks. A change adds its place in the list to `change`. */
export const COMMITTEE_TEST_IDS = {
  screen: 'committee.screen',
  screenRetry: 'committee.screen-retry',
  header: 'committee.header',
  kind: 'committee.kind',
  facts: 'committee.facts',
  fact: 'committee.fact',
  totals: 'committee.totals',
  totalsReported: 'committee.totals-reported',
  totalsShown: 'committee.totals-shown',
  reach: 'committee.reach',
  sources: 'committee.sources',
  sourcesPeriod: 'committee.sources-period',
  campaign: 'committee.campaign',
  campaignLink: 'committee.campaign-link',
  lobbying: 'committee.lobbying',
  transfers: 'committee.transfers',
  transferLink: 'committee.transfers-to',
  status: 'committee.status',
  links: 'committee.links',
  changes: 'committee.changes',
  change: 'committee.change',
  report: 'committee.report',
  notFound: 'committee.not-found',
  notFoundAction: 'committee.not-found-action',
} as const;

/** The report sheet has one id on every screen that draws it. */
export const REPORT_SHEET_TEST_ID = 'record.report-sheet';

/** Where the page that says how things are counted says how donors are grouped. */
export const SOURCES_METHOD_HREF = '/how-we-count#sources';
