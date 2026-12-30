import { readDataEngine, saveDataEngineState } from '@citizenrun/db';
import {
  ENGINE_FILE_MAX_BYTES,
  ENGINE_LOOK_KEY,
  ENGINE_REPORT_KEY,
  ENGINE_SWITCH_KEY,
  EngineLookFileSchema,
  EngineReportSchema,
  EngineSwitchFileSchema,
} from '@citizenrun/shared';
import type { EngineSwitchFile } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { isMissingObject } from '../bundle/io.ts';
import type { JobDefinition } from '../types.ts';

// J-data-engine.sync: brings the switch of the data engine from the table to the `data` bucket,
// where the engine's valve reads it, and what the valve says back into the table. The admin queues
// it with every change; the schedule repeats it, so that nothing gets lost.

type Schema<T> = { safeParse: (value: unknown) => { success: true; data: T } | { success: false } };

/** The file; null when there is none or it does not say what it should. */
async function read<T>(ctx: JobContext, key: string, schema: Schema<T>): Promise<T | null> {
  try {
    const bytes = await getObjectBytes(ctx.storage.data, key, ENGINE_FILE_MAX_BYTES, ctx.signal);
    const parsed = schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    if (parsed.success) {
      return parsed.data;
    }
  } catch (error) {
    if (isMissingObject(error)) {
      return null;
    }
    if (!(error instanceof ObjectTooLargeError || error instanceof SyntaxError)) {
      throw error;
    }
  }
  ctx.log.warn('data_engine.file_invalid', { objectKey: key });
  return null;
}

async function sync(ctx: JobContext): Promise<void> {
  const engine = await readDataEngine(ctx.db);
  const wanted: EngineSwitchFile = {
    version: 1,
    on: engine.on,
    changed_at: engine.changedAt.toISOString(),
  };
  const stands = await read(ctx, ENGINE_SWITCH_KEY, EngineSwitchFileSchema);
  const written = stands?.on !== wanted.on || stands.changed_at !== wanted.changed_at;
  if (written) {
    await putObject(
      ctx.storage.data,
      ENGINE_SWITCH_KEY,
      new TextEncoder().encode(`${JSON.stringify(wanted)}\n`),
      { contentType: 'application/json' },
      ctx.signal,
    );
  }
  // A file that is not there or not understood leaves what was known before.
  const look = await read(ctx, ENGINE_LOOK_KEY, EngineLookFileSchema);
  const report = await read(ctx, ENGINE_REPORT_KEY, EngineReportSchema);
  await saveDataEngineState(ctx.db, {
    ...(written || engine.writtenAt === null ? { writtenAt: ctx.now() } : {}),
    ...(look === null ? {} : { lookedAt: new Date(look.looked_at), problem: look.problem }),
    ...(report === null ? {} : { report }),
  });
  ctx.log.info('data_engine.sync', { on: engine.on, written, state: report?.state ?? null });
}

export const dataEngineSync: JobDefinition<'data-engine.sync'> = {
  name: 'data-engine.sync',
  queue: QUEUE_OPTIONS['data-engine.sync'].queue,
  work: QUEUE_OPTIONS['data-engine.sync'].work,
  async handle(_payload, ctx) {
    await sync(ctx);
  },
};
