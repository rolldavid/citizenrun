import { createFlagReader } from '@citizenrun/db';
import { captureLogs, getTestDatabaseUrl, getTestDb } from '@citizenrun/db/testing';
import { createLogger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../deps.ts';
import type { Hub } from '../realtime/hub.ts';
import type { Listener } from '../realtime/listener.ts';
import { startRealtime } from '../realtime/runtime.ts';
import { createTestApp } from './app.ts';
import { startListenProxy } from './listen-proxy.ts';
import type { ListenProxy } from './listen-proxy.ts';
import type { TestClient } from './request.ts';
import { startTestServer } from './start-test-server.ts';
import type { TestServer } from './start-test-server.ts';

// Two app instances on this worker's test database, each with its own listener, hub and server,
// each listener reaching the database through its own proxy (TEST-harness-ws, D-140).

export type Replica = {
  url: string; // the replica's own server
  request: TestClient; // in-process client of this replica's app (TEST-harness-app)
  deps: Deps;
  hub: Hub;
  listener: Listener;
  listenerUp(): Promise<boolean>; // resolves at this replica's next onUp, with its afterReconnect value
  stopRealtime(): Promise<void>; // what SIGTERM runs: Realtime.stop()
};

export type ReplicaPair = {
  a: Replica;
  b: Replica;
  killListener(which: 'a' | 'b'): Promise<void>;
  holdListenerDown(which: 'a' | 'b'): Promise<void>;
  releaseListener(which: 'a' | 'b'): void;
  listenConnectionCount(): Promise<number>;
  close(): Promise<void>;
};

const LISTEN_APPLICATION_NAME = 'citizenrun-api-listen'; // L-realtime-listener

type Running = { replica: Replica; proxy: ListenProxy; server: TestServer };

async function startReplica(): Promise<Running> {
  const proxy = await startListenProxy(getTestDatabaseUrl());
  // The capture createTestApp's logger writes to: one capture per test file.
  const logger = createLogger({ service: 'api', level: 'debug', sink: captureLogs().sink });
  const waiting: ((afterReconnect: boolean) => void)[] = [];
  const realtime = await startRealtime({
    db: getTestDb(),
    databaseUrl: proxy.url,
    logger,
    now: () => new Date(),
    // Fixed at 0, the reconnect delays are 500, 1,000, 2,000 ms and on.
    random: () => 0,
    flags: createFlagReader(getTestDb(), { now: () => new Date() }),
    hooks: {
      onListenerUp: (afterReconnect) => {
        for (const resolve of waiting.splice(0)) {
          resolve(afterReconnect);
        }
      },
    },
  });
  const testApp = await createTestApp({ realtime: { hub: realtime.hub } });
  const server = await startTestServer(testApp.app);
  return {
    proxy,
    server,
    replica: {
      url: server.url,
      request: testApp.request,
      deps: testApp.deps,
      hub: realtime.hub,
      listener: realtime.listener,
      listenerUp: () =>
        new Promise<boolean>((resolve) => {
          waiting.push(resolve);
        }),
      stopRealtime: () => realtime.stop(),
    },
  };
}

/** Starts replica `a`, then replica `b`, each listening before it serves (TEST-harness-ws). */
export async function createReplicaPair(): Promise<ReplicaPair> {
  const a = await startReplica();
  const b = await startReplica();
  const pick = (which: 'a' | 'b'): Running => (which === 'a' ? a : b);

  // By the replica's own backend pid: application_name names both listeners, and the port
  // forwarding of the database's container rewrites client_port (TC-05).
  const killListener = async (which: 'a' | 'b'): Promise<void> => {
    const pid = pick(which).replica.listener.backendPid();
    if (pid === null) {
      throw new Error(`Replica ${which} has no listening connection to terminate.`);
    }
    const [row] = await getTestDb().execute<{ terminated: boolean }>(
      sql`select pg_terminate_backend(${pid}) as terminated`,
      'objects',
    );
    if (row?.terminated !== true) {
      throw new Error(`The listening connection of replica ${which} was not terminated.`);
    }
  };

  return {
    a: a.replica,
    b: b.replica,
    killListener,
    async holdListenerDown(which) {
      pick(which).proxy.hold();
      await killListener(which);
    },
    releaseListener(which) {
      pick(which).proxy.release();
    },
    async listenConnectionCount() {
      // Other workers run on other databases.
      const [row] = await getTestDb().execute<{ count: number }>(
        sql`select count(*)::int as count from pg_stat_activity where application_name = ${LISTEN_APPLICATION_NAME} and datname = current_database()`,
        'objects',
      );
      return row?.count ?? 0;
    },
    async close() {
      await Promise.all([a.replica.stopRealtime(), b.replica.stopRealtime()]);
      await Promise.all([a.server.close(), b.server.close()]);
      await Promise.all([a.proxy.close(), b.proxy.close()]);
    },
  };
}
