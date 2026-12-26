/**
 * Every id and id base of SCR-how-we-count. A derived id joins its base to its part with a hyphen
 * (06a section 5.0) and is written nowhere else:
 * - `method.section-<anchor>`: a section, by its anchor;
 * - `method.section-places-loaded`, `method.section-places-missing` and
 *   `method.section-sources-groups`: a list of rows `<list>-<n>` from 0, a row's official page
 *   `<list>-<n>-link` and the control for more rows `<list>-more`, behind the control
 *   `method.section-places-show-loaded`, `-show-missing` or `method.section-sources-show-groups`;
 * - `method.section-sources-sorted`: how much was sorted, `-<scope>` for a place other than the first;
 * - `method.section-status-period`: the period of the status table;
 * - `method.section-not-shown-more`: the control for more of the committees not shown;
 * - `method.topic-<issueId>`: a topic's block; its list's rows `method.topic-<issueId>-committee-<n>`
 *   (by position from 0), its next-page control `method.topic-<issueId>-more` and its error line
 *   `method.topic-<issueId>-error`;
 * - `method.topic-show-<issueId>`: the control that opens a topic's list;
 * - `method.basis-sheet-committee` and `method.basis-sheet-report`: the basis sheet's link to the
 *   committee's page and its report control;
 * - `method.coverage-<n>`: the table of the n-th scope of the coverage section, from 0;
 * - `method.asymmetry-<n>`: the n-th asymmetry table, from 0.
 */
export const METHOD_TEST_IDS = {
  screen: 'method.screen',
  summary: 'method.summary',
  contents: 'method.contents',
  section: 'method.section',
  topic: 'method.topic',
  topicShow: 'method.topic-show',
  basisSheet: 'method.basis-sheet',
  coverage: 'method.coverage',
  asymmetry: 'method.asymmetry',
  notFound: 'method.not-found',
} as const;
