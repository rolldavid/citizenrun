// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as recordSectionFixtures from './view-models/record-section.fixtures';
export * as personRecordFixtures from './view-models/person-record.fixtures';
export * as recordIssueFixtures from './view-models/record-issue.fixtures';
export * as measureFixtures from './view-models/measure.fixtures';
export * as recordActionsFixtures from './view-models/record-actions.fixtures';
export * as recordVotesFixtures from './view-models/record-votes.fixtures';
export * as reportFlowStates from './view-models/report-flow-states';
export { publicPageVisitor } from './view-models/public-page-states';
