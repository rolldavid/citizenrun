/**
 * The committee page's topic-list ids (SCR-committees-id, block 3). A derived id joins its base to
 * its position from 0 with a hyphen: `committee.topic-<n>`, `committee.topic-link-<n>` (the topic
 * name's link) and `committee.topic-report-<n>` (its report control).
 */
export const COMMITTEE_TEST_IDS = {
  topics: 'committee.topics',
  topic: 'committee.topic',
  topicLink: 'committee.topic-link',
  topicReport: 'committee.topic-report',
} as const;

/** The ids of the Funding section's depth parts: the campaign's spending, lobbying reports, sources and past periods. */
export const FUNDING_DEPTH_TEST_IDS = {
  groupSpending: 'funding.group-spending',
  groupLobbying: 'funding.group-lobbying',
  sources: 'funding.sources',
  /** Base: one id per period on record, by its place, and `all` for the button that lists them. */
  history: 'funding.history',
  /** The way to that list from the amounts of the selected period. */
  historyLink: 'funding.history-link',
} as const;
