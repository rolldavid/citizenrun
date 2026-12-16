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
