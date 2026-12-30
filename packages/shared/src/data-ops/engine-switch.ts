// The master switch of the engine's recurring work: the file that says whether the engine is on, and
// what the valve reports back. The worker writes the first into the data bucket and reads the second.
// Neither is updated at the same moment as the other: a field that is added later needs a default,
// and none of these files is refused for a field that is not known.
import { z } from 'zod';
import { IsoInstantSchema } from '../bundle/common.ts';

/** Whether the engine is on, written by the worker from the app's switch. */
export const ENGINE_SWITCH_KEY = 'pipeline-state/engine/switch.json';
/** What the valve saw and did the last time it had something to do. */
export const ENGINE_REPORT_KEY = 'pipeline-state/engine/report.json';
/** When the valve looked last, whether or not there was anything to do. */
export const ENGINE_LOOK_KEY = 'pipeline-state/engine/look.json';
/** The largest of the three files that is read. */
export const ENGINE_FILE_MAX_BYTES = 262_144;
/** The most minutes between two looks of the valve, by its timer. */
export const ENGINE_LOOK_MINUTES = 15;

export const EngineSwitchFileSchema = z.object({
  version: z.literal(1),
  on: z.boolean(),
  /** When the switch was last set; since when it is off, while it is off. */
  changed_at: IsoInstantSchema,
});
export type EngineSwitchFile = z.infer<typeof EngineSwitchFileSchema>;

/**
 * Why a look changed nothing, or not everything it wanted to. `memory`: what the valve remembers
 * cannot be read. `failed`: anything else.
 */
export const ENGINE_LOOK_PROBLEMS = ['no_switch', 'github', 'partly', 'memory', 'failed'] as const;

export const EngineLookFileSchema = z.object({
  version: z.literal(1),
  looked_at: IsoInstantSchema,
  /** The switch as the look read it; null when there was no file yet. */
  switch_on: z.boolean().nullable(),
  /** A word that is not known yet still says that something went wrong. */
  problem: z.enum(ENGINE_LOOK_PROBLEMS).nullable().catch('failed'),
});
export type EngineLookFile = z.infer<typeof EngineLookFileSchema>;

/** How often a timer runs, as far as one word says it. */
export const ENGINE_RHYTHMS = ['hour', 'day', 'week', 'month', 'quarter', 'year', 'other'] as const;
export const EngineRhythmSchema = z.enum(ENGINE_RHYTHMS);
export type EngineRhythm = z.infer<typeof EngineRhythmSchema>;

/** One job by the name of its workflow file, without `pipeline-` and `.yml`. */
export const EngineJobSchema = z.object({
  name: z.string().min(1).max(100),
  every: EngineRhythmSchema.nullable(),
});
export type EngineJob = z.infer<typeof EngineJobSchema>;

const jobs = z.array(EngineJobSchema).max(200);
const total = z.int().min(0);

/** `catching_up`: the switch is on again and what was missed is being run. */
export const EngineStateSchema = z.enum(['on', 'off', 'catching_up']);
export type EngineState = z.infer<typeof EngineStateSchema>;

export const EngineReportSchema = z.object({
  version: z.literal(1),
  reported_at: IsoInstantSchema,
  state: EngineStateSchema,
  /** The setting this state follows: `changed_at` of the switch file. */
  switch_changed_at: IsoInstantSchema.nullable(),
  /** Since when the state holds. */
  since: IsoInstantSchema.nullable(),
  /** How many workflows the valve has turned off. */
  turned_off: total,
  /** What still runs, or still collects, although the engine is off. */
  finishing: jobs,
  /** While the engine is on: what GitHub has turned off, but neither this switch nor a pause did. */
  off_elsewhere: jobs.default([]),
  /** When the valve found that it had forgotten what it had turned off; null while it knows. */
  memory_lost_at: IsoInstantSchema.nullable().default(null),
  /** What was missed: how much is waiting, running, done, and what did not work. */
  catch_up: z.object({ total, done: total, waiting: jobs, running: jobs, failed: jobs }),
});
export type EngineReport = z.infer<typeof EngineReportSchema>;
