import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { assertFontFiles } from '@citizenrun/cards/server';
import { EnvError, createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { createApp } from './app.ts';
import { createDeps, flagsOf } from './deps.ts';
import { loadEnv, logLinkInputsPending, logMissingOwnerInputs } from './env.ts';
import type { ApiEnv } from './env.ts';
import { API_HARD_STOP_MS, drainServer, outlastProxy } from './lib/lifecycle.ts';
import { startRealtime } from './realtime/runtime.ts';
import { createWsServer, serveWebSocket } from './realtime/ws-route.ts';
import {
  errorClassOf,
  installProcessErrorHandlers,
  serverErrorHandler,
} from './lib/process-errors.ts';
import { codeEmailsSettled } from './services/auth/code-email.ts';
import { startStandInKeeper } from './services/explore/keep-stand-in.ts';
import {
  LANDING_START_WAIT_MS,
  startLandingWarmUp,
  waitAtMost,
} from './services/explore/warm-landing.ts';
import { startSearchWarmUp } from './services/search/warm-search.ts';
import type { WarmUp } from './lib/warm-read.ts';
import { hostedExportProblem, webAssetsFor } from './web/assets.ts';
import { devMailboxEnabled } from './routes/dev/index.ts';
import { DocumentError } from './web/documents/render.ts';
import { WebShellInvalidError } from './web/shell.ts';

// This file sits two folders below the repository's apps folder, in src/ and in dist/ alike.
const here = dirname(fileURLToPath(import.meta.url));
const defaultWebDistDir = resolve(here, '../../mobile/dist');
// The compressed copies the image was built with (pack-web-export.ts); a server run from src/ finds
// them only after someone has packed an export here.
const webPackDir = resolve(here, '../dist/web-export');
// The legal documents, at the same relative path from src/server.ts and dist/server.js.
const documentsDir = fileURLToPath(new URL('../assets/documents/', import.meta.url));
// The card fonts, one folder below apps/api in src/ and dist/ alike; the image copies them to the
// same place.
const fontDir = fileURLToPath(new URL('../../../packages/cards/assets/fonts/', import.meta.url));

function readEnv(): ApiEnv {
  try {
    return loadEnv({ defaultWebDistDir });
  } catch (error) {
    const bootLogger = createLogger({ service: 'api', level: 'info' });
    // Names only: an EnvError never holds a value (INV-38).
    bootLogger.error('env.invalid', {
      variables: error instanceof EnvError ? error.variables : [],
    });
    process.exit(1);
  }
}

async function start(env: ApiEnv, logger: Logger): Promise<void> {
  // The share images render with these four files only; a missing or changed one stops the start.
  try {
    assertFontFiles(fontDir);
  } catch (error) {
    logger.error('api.fonts_invalid', { errorClass: errorClassOf(error) });
    process.exit(1);
  }
  let runtime: Awaited<ReturnType<typeof createDeps>>;
  try {
    runtime = await createDeps(env, logger, { documentsDir, fontDir });
  } catch (error) {
    if (error instanceof DocumentError) {
      // The reason and the file name only, never a document's text (E-WEB-06).
      logger.error('documents.invalid', { reason: error.reason, file: error.file });
      process.exit(1);
    }
    throw error;
  }
  // The listener and the hub run before the server accepts anything (03d section 7.4). The listener
  // is one client outside the pool, so the process holds exactly one LISTEN connection (D-138).
  const realtime = await startRealtime({
    db: runtime.db,
    databaseUrl: env.DATABASE_URL,
    logger,
    now: () => runtime.clock.now(),
    random: Math.random,
    flags: flagsOf(runtime),
  });
  // A running service strips undeclared response keys; the mailbox exists only locally (E-AUTH-11).
  const appDeps = { ...runtime, realtime: { hub: realtime.hub } };
  const app = createApp(appDeps, { devMailbox: devMailboxEnabled(env) });
  // The web export is read once, before serving (D-163); without one the API still runs, but not as a
  // deployed service: the release before it keeps serving then.
  try {
    const problem = hostedExportProblem(env.APP_ENV, await webAssetsFor(appDeps, webPackDir));
    if (problem !== null) {
      logger.error('web.export_invalid', { reason: problem });
      process.exit(1);
    }
  } catch (error) {
    if (error instanceof WebShellInvalidError) {
      // A broken build must not serve.
      logger.error('web.shell_invalid', { marker: error.marker });
      process.exit(1);
    }
    throw error;
  }
  // The feed models are read once now and every minute after (L-model-cache).
  runtime.modelCache.start();
  // The search re-rank model likewise (L-search).
  runtime.searchRerankCache.start();
  // A new process takes over once it answers, so Explore's first page is read before that, for a few
  // seconds at most; what the app keeps is kept per dependencies object, so the read is given the app's.
  const landingWarmUp = startLandingWarmUp(appDeps);
  await waitAtMost(landingWarmUp.done, LANDING_START_WAIT_MS);
  // Explore's first page for everyone, for a person whose own cannot be read in time.
  const standInKeeper = startStandInKeeper(appDeps);
  let searchWarmUp: WarmUp | null = null;
  // Started means listening (D-807): the line is written once the port is bound, and a failed
  // bind ends in `api.start_failed`.
  const server = serve(
    {
      fetch: app.fetch,
      port: env.PORT,
      hostname: '0.0.0.0',
      websocket: serveWebSocket(createWsServer()),
    },
    () => {
      logger.info('api.started', { port: env.PORT });
      // Requests are answered from here on, whatever becomes of these searches (D-1102).
      searchWarmUp = startSearchWarmUp(appDeps);
    },
  );
  outlastProxy(server);
  server.on(
    'error',
    serverErrorHandler(logger, (code) => {
      process.exit(code);
    }),
  );

  let stopping = false;
  const stop = async (signal: NodeJS.Signals): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info('api.stopping', { signal });
    runtime.lifecycle.beginDrain();
    // Sockets close with 1001 and upgrades answer 503 before the server closes, so the drain does
    // not wait on upgraded connections (D-233).
    await realtime.stop();
    await drainServer(server, { hardStopMs: API_HARD_STOP_MS, logger });
    await codeEmailsSettled(appDeps);
    runtime.modelCache.stop();
    runtime.searchRerankCache.stop();
    await landingWarmUp.stop();
    await standInKeeper.stop();
    await searchWarmUp?.stop();
    await runtime.close();
    logger.info('api.stopped');
    process.exit(0);
  };
  const onSignal = (signal: NodeJS.Signals): void => {
    stop(signal).catch((error: unknown) => {
      logger.error('api.stop_failed', { errorClass: errorClassOf(error) });
      process.exit(1);
    });
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
}

const env = readEnv();
const logger = createLogger({ service: 'api', level: env.LOG_LEVEL });
installProcessErrorHandlers(logger, 'api.crashed');
logMissingOwnerInputs(env, logger);
logLinkInputsPending(env, logger);
start(env, logger).catch((error: unknown) => {
  // The class only: a driver's message can name a host or a user.
  logger.error('api.start_failed', { errorClass: errorClassOf(error) });
  process.exit(1);
});
