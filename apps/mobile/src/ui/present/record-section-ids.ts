/** The ids of the Record section and of the parts the section names for it. */
export const RECORD_SECTION_TEST_IDS = {
  section: 'record.section',
  method: 'record.method-link',
  coverage: 'record.coverage',
  coverageLink: 'record.coverage-link',
  asOf: 'record.as-of',
  summary: 'record.summary',
  composition: 'record.composition',
  footers: 'record.footers',
  otherTopic: 'record.section-other-topic',
  /** A topic adds its place in the list, and each of its parts its own name after that. */
  topic: 'record.topic',
} as const;
