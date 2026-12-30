/**
 * The ids of the record's depth parts (the Record section, the votes screen and
 * SCR-c-slug-record-actions). A derived id joins its base to its position from 0 with a hyphen:
 * `record.body-<n>-attendance` and `record.body-<n>-committees` under each body,
 * `record.executive-row-<n>`, `record.document-<n>` and `record.topic-<n>-actions` (from the topic's
 * own base).
 */
export const RECORD_DEPTH_TEST_IDS = {
  lens: 'record.lens',
  body: 'record.body',
  executive: 'record.executive',
  executiveRow: 'record.executive-row',
  executiveAll: 'record.executive-all',
  documents: 'record.documents',
  document: 'record.document',
  actionsList: 'actions.list',
} as const;
