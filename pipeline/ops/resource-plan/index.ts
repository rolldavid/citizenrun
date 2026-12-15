// The writer plan of the pipeline's shared resources: the workflow facts, the conflict matrix,
// GitHub's concurrency groups as a model, and the dispatch admission.
export {
  LANES,
  RUN_WIDTH,
  STATE_JOB_CAP,
  admit,
  dispatchRunGroup,
  parseScope,
  partitionProblems,
  splitIntoLists,
} from './admission.ts';
export type {
  ActiveRun,
  AdmissionInput,
  Decision,
  DispatchRequest,
  HoldReason,
  HostCooldown,
  Lane,
  LiveWindow,
  RejectReason,
} from './admission.ts';
export {
  REFERENCE_DAYS,
  REFERENCE_START,
  REPAIRS,
  conflictMatrix,
  coordinatedResources,
  renderMatrix,
  scheduleOverlap,
} from './matrix.ts';
export type { ConflictMatrix, Overlap, PairRow, Protection, Verdict } from './matrix.ts';
export { MAX_QUEUE, simulateGroups } from './queue.ts';
export type { QueueEvent, QueueTrace } from './queue.ts';
export { IN_RUN_EXEMPTIONS, RESOURCES, consumersOf, jobId } from './resources.ts';
export type { Consumer, ResourceSpec } from './resources.ts';
export {
  EFFECTIVE_CRONS,
  RESOURCE_CRONS,
  WorkflowFactsError,
  chainMinutes,
  readWorkflowFacts,
  runGroupOf,
  workflowFacts,
} from './workflow-facts.ts';
export type { JobFacts, JobGroup, QueueMode, RunGroup } from './workflow-facts.ts';
