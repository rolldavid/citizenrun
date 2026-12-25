/** What a service without the loader needs to undo data: the plan of a revert, and takedowns. */
export { bundlesToUndo, undoGroups } from './bundle/revert-order.ts';
export type { UndoBundle, UndoPlan } from './bundle/revert-order.ts';
export { contactTakedownKeysOf } from './bundle/contact-takedown.ts';
export { liftTakedown, lockTakedowns, takeDown } from './bundle/takedown.ts';
export type { KeptSuppression, LiftedSuppression, Takedowns } from './bundle/takedown.ts';
