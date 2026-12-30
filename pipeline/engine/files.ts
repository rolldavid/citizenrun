// The files of the engine's switch in the data bucket, and the question every recurring job may ask
// before it begins, wherever it runs: is the engine on?
import { ENGINE_SWITCH_KEY, EngineSwitchFileSchema } from '@citizenrun/shared';
import type { DataBucket } from '../lib/bucket.ts';

/** What the valve remembers; nobody else reads it. */
export const VALVE_STATE_KEY = 'pipeline-state/engine/valve.json';
/** The same as it was one step before, for when the first is gone or cannot be read. */
export const VALVE_STATE_BEFORE_KEY = 'pipeline-state/engine/valve-before.json';
/** One file for each chain whose next part could not start. */
export const CUT_CHAINS_PREFIX = 'pipeline-state/engine/cut/';

export type EngineAnswer =
  | { readonly on: true }
  /** `since`: when the engine was turned off. */
  | { readonly on: false; readonly since: Date };

/**
 * Whether the engine is on. Only a readable file that says so turns it off: with no file, or with
 * one that cannot be read, it is on.
 */
export async function engineAnswer(bucket: Pick<DataBucket, 'getJson'>): Promise<EngineAnswer> {
  let setting;
  try {
    setting = await bucket.getJson(ENGINE_SWITCH_KEY, EngineSwitchFileSchema);
  } catch {
    return { on: true };
  }
  return setting === null || setting.on
    ? { on: true }
    : { on: false, since: new Date(setting.changed_at) };
}
