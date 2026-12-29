/** The ids of the Record section and of the parts the section names for it. */
export const RECORD_SECTION_TEST_IDS = {
  section: 'record.section',
  coverage: 'record.coverage',
  coverageLink: 'record.coverage-link',
  summary: 'record.summary',
  composition: 'record.composition',
  note: 'record.note',
  otherTopic: 'record.section-other-topic',
  /** A topic adds its place in the list, and each of its parts its own name after that. */
  topic: 'record.topic',
} as const;
