import { describe, expect, it } from 'vitest';
import { stackEnv } from './e2e-stack.ts';
import {
  apiProcessEnv,
  assertSeededDatabaseUrl,
  classifyRecovery,
  countRequests,
  evaluateProbe,
  formatResultLine,
  forwardRequestHeaders,
  frameKeysAllowed,
  openSocketsByUser,
  parseApiLogLine,
  parseRealtimeCheckArgs,
  RealtimeCheckArgsError,
  reconnectDelayMs,
  refusedUpgradeResponse,
} from './realtime-check.ts';
import type { ApiLogLine, ProbeMeasurement } from './realtime-check.ts';

const DEFAULT_DATABASE_URL = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e';
const CONVERSATION = '0195d2c4-0000-7000-8000-000000000001';
const MESSAGE = '0195d2c4-0000-7000-8000-000000000002';

/** The error the parser throws for `argv`, which must be a RealtimeCheckArgsError. */
function argsFailure(argv: readonly string[]): RealtimeCheckArgsError {
  try {
    parseRealtimeCheckArgs(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(RealtimeCheckArgsError);
    return error as RealtimeCheckArgsError;
  }
  throw new Error('the arguments parsed');
}

const PROBE = [
  'probe',
  '--via',
  'http://localhost:8080',
  '--from',
  'seed_user_08@example.test',
  '--to',
  'seed_user_07@example.test',
] as const;

function logLine(fields: Partial<ApiLogLine> & { time: number; event: string }): ApiLogLine {
  return {
    service: 'api',
    method: null,
    route: null,
    status: null,
    userId: null,
    closeCode: null,
    errorCode: null,
    client: null,
    ...fields,
  };
}

describe('parseRealtimeCheckArgs', () => {
  it('accepts two-api with a stack log and an evidence folder', () => {
    const args = parseRealtimeCheckArgs([
      'two-api',
      '--stack-log',
      '/tmp/s.log',
      '--out-dir',
      '.review-evidence/x',
    ]);
    expect(args).toEqual({
      mode: 'two-api',
      stackLog: '/tmp/s.log',
      outDir: '.review-evidence/x',
      skipPostgresRestart: false,
      databaseUrl: DEFAULT_DATABASE_URL,
    });
  });

  it('refuses an output folder that is neither absolute nor under .review-evidence', () => {
    expect(argsFailure(['two-api', '--out-dir', 'out']).message).toContain('--out-dir');
  });

  it('refuses a flag of another mode', () => {
    const error = argsFailure([
      'poll-proxy',
      '--out-dir',
      '/tmp/x',
      '--via',
      'http://localhost:8080',
    ]);
    expect(error.message).toContain('--via');
  });

  it('a probe needs a deadline for each expectation', () => {
    const error = argsFailure([
      ...PROBE,
      '--expect',
      'read,unread-fetch',
      '--within',
      '7000',
      '--log',
      '/tmp/a.log',
    ]);
    expect(error.message).toContain('--within');
  });

  it('a probe needs a pipe for a second measurement', () => {
    const error = argsFailure([
      ...PROBE,
      '--expect',
      'read,unread-fetch',
      '--within',
      '7000,35000',
      '--log',
      '/tmp/a.log',
    ]);
    expect(error.message).toContain('--between');
  });

  it('a probe takes seed accounts only', () => {
    const error = argsFailure([
      'probe',
      '--via',
      'http://localhost:8080',
      '--from',
      'someone@example.org',
      '--to',
      'seed_user_07@example.test',
      '--expect',
      'send',
    ]);
    expect(error.message).toContain('--from');
    expect(error.message).not.toContain('someone');
  });

  it('a probe refuses an origin that is not local', () => {
    for (const via of [
      'https://staging.example.test',
      'http://192.168.1.2:8080',
      'http://localhost:8082',
    ]) {
      const error = argsFailure([
        'probe',
        '--via',
        via,
        '--from',
        'seed_user_08@example.test',
        '--to',
        'seed_user_07@example.test',
        '--expect',
        'send',
      ]);
      expect(error.message).toContain('--via');
      expect(error.message).not.toContain(via);
    }
  });

  it('unread-fetch needs a log', () => {
    const error = argsFailure([...PROBE, '--expect', 'unread-fetch', '--within', '35000']);
    expect(error.message).toContain('--log');
  });

  it('send takes no deadline', () => {
    const args = parseRealtimeCheckArgs([...PROBE, '--expect', 'send']);
    expect(args).toMatchObject({
      mode: 'probe',
      expect: ['send'],
      within: [],
      logs: [],
      between: null,
      requireLive: false,
      expectSocket: null,
      databaseUrl: DEFAULT_DATABASE_URL,
      out: null,
    });
    expect(argsFailure([...PROBE, '--expect', 'send', '--within', '3000']).message).toContain(
      '--within',
    );
    expect(argsFailure([...PROBE, '--expect', 'send,read']).message).toContain('--expect');
  });
});

describe('assertSeededDatabaseUrl', () => {
  it('accepts the seeded database on this machine', () => {
    expect(() => {
      assertSeededDatabaseUrl(DEFAULT_DATABASE_URL);
    }).not.toThrow();
    expect(() => {
      assertSeededDatabaseUrl('postgresql://citizenrun:citizenrun@127.0.0.1:5432/citizenrun_e2e');
    }).not.toThrow();
  });

  it('refuses every other database', () => {
    for (const url of [
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun',
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
      'postgresql://citizenrun:citizenrun@postgres.railway.internal:5432/citizenrun_e2e',
      'mysql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      `${DEFAULT_DATABASE_URL}?host=db.example.test`,
      `${DEFAULT_DATABASE_URL}?hostaddr=192.0.2.10`,
      `${DEFAULT_DATABASE_URL}?port=6543`,
      `${DEFAULT_DATABASE_URL}?dbname=citizenrun`,
    ]) {
      expect(() => {
        assertSeededDatabaseUrl(url);
      }).toThrow();
    }
  });
});

describe('apiProcessEnv', () => {
  const seeded = stackEnv({ mode: 'seeded', role: 'api', base: process.env, reviewCode: null });
  const base = apiProcessEnv(seeded, { port: 8080, publicUrl: 'http://localhost:8080' });

  it('a second process differs from the stack only in port and address', () => {
    expect(base).toEqual(seeded);
    const second = apiProcessEnv(base, { port: 8081, publicUrl: 'http://localhost:8081' });
    const keys = new Set([...Object.keys(base), ...Object.keys(second)]);
    const changed = [...keys].filter((key) => base[key] !== second[key]).sort();
    expect(changed).toEqual(['PORT', 'PUBLIC_URL']);
    expect(second.PORT).toBe('8081');
    expect(second.PUBLIC_URL).toBe('http://localhost:8081');
  });

  it('the seeded environment is the stack’s', () => {
    expect(base.APP_ENV).toBe('ci');
    expect(base.CLIENT_IP_HEADER).toBe('x-real-ip');
    expect(base.ENABLE_DEV_ROUTES).toBe('true');
    expect(base.ADMIN_EMAILS).toBe('admin@example.test');
    expect(new URL(base.DATABASE_URL ?? '').pathname).toBe('/citizenrun_e2e');
    expect(base.MEDIA_BUCKET).toBe('e2e-media');
  });

  it('refuses a legal bucket variable', () => {
    expect(() =>
      apiProcessEnv(
        { ...base, LEGAL_BUCKET: 'e2e-legal' },
        { port: 8081, publicUrl: 'http://localhost:8081' },
      ),
    ).toThrow(/LEGAL_BUCKET/);
  });

  it('refuses an owner input with a value', () => {
    const opts = { port: 8081, publicUrl: 'http://localhost:8081' };
    expect(() => apiProcessEnv({ ...base, RESEND_API_KEY: 're_x' }, opts)).toThrow(
      /RESEND_API_KEY/,
    );
    expect(() => apiProcessEnv({ ...base, RESEND_API_KEY: '' }, opts)).not.toThrow();
  });
});

describe('parseApiLogLine', () => {
  it('reads a request line', () => {
    const line = parseApiLogLine(
      '{"time":"2027-03-05T22:00:00.123Z","level":"info","service":"api","event":"request.done","requestId":"0195d2c4-0000-7000-8000-000000000009","method":"POST","route":"/v1/posts/:id/like","status":200,"durationMs":41,"userId":"0195a7e0-0000-7000-8000-000000000001","client":"ios/1.4.0"}',
    );
    expect(line).toEqual({
      time: Date.parse('2027-03-05T22:00:00.123Z'),
      event: 'request.done',
      service: 'api',
      method: 'POST',
      route: '/v1/posts/:id/like',
      status: 200,
      userId: '0195a7e0-0000-7000-8000-000000000001',
      closeCode: null,
      errorCode: null,
      client: 'ios/1.4.0',
    });
    expect(line).not.toHaveProperty('requestId');
  });

  it('reads a socket line behind a prefix', () => {
    const line = parseApiLogLine(
      '[api] {"time":"2027-03-05T22:00:00.123Z","level":"info","service":"api","event":"ws.close","userId":"u1","closeCode":1001,"durationMs":5}',
    );
    expect(line?.event).toBe('ws.close');
    expect(line?.userId).toBe('u1');
    expect(line?.closeCode).toBe(1001);
  });

  it('ignores what is not a log line', () => {
    expect(parseApiLogLine('e2e-stack: map fixtures on :8090')).toBeNull();
    expect(parseApiLogLine('{}')).toBeNull();
    expect(parseApiLogLine('{"time":"2027-03-05T22:00:00.123Z","level":"info"}')).toBeNull();
  });
});

describe('openSocketsByUser', () => {
  it('counts open sockets at a moment', () => {
    const lines = [
      logLine({ time: 1, event: 'ws.open', userId: 'u1' }),
      logLine({ time: 2, event: 'ws.open', userId: 'u1' }),
      logLine({ time: 3, event: 'ws.close', userId: 'u1', closeCode: 1000 }),
      logLine({ time: 5, event: 'ws.open', userId: 'u2' }),
    ];
    const atFour = openSocketsByUser(lines, 4);
    expect(atFour.get('u1')).toBe(1);
    expect(atFour.has('u2')).toBe(false);
    const atFive = openSocketsByUser(lines, 5);
    expect(atFive.get('u1')).toBe(1);
    expect(atFive.get('u2')).toBe(1);
  });
});

describe('countRequests', () => {
  it('counts one user’s polls of a thread in a window', () => {
    const poll = (time: number, userId: string, method = 'GET'): ApiLogLine =>
      logLine({
        time,
        event: 'request.done',
        userId,
        method,
        route: '/v1/conversations/:id/messages',
        status: 200,
      });
    const lines = [
      poll(1, 'u1'),
      poll(6, 'u1'),
      poll(11, 'u1'),
      poll(7, 'u1', 'POST'),
      poll(6, 'u2'),
    ];
    expect(
      countRequests(lines, {
        userId: 'u1',
        method: 'GET',
        route: /^\/v1\/conversations\/[^/]+\/messages$/,
        from: 5,
        to: 11,
      }),
    ).toBe(1);
  });
});

describe('reconnectDelayMs', () => {
  it('follows the client’s rules for each close code', () => {
    expect(reconnectDelayMs(1001, 0, () => 0.5)).toBe(2_500);
    expect(reconnectDelayMs(1006, 0, () => 0)).toBe(500);
    expect(reconnectDelayMs(1006, 3, () => 1)).toBe(8_000);
    expect(reconnectDelayMs(1006, 10, () => 1)).toBe(30_000);
    expect(reconnectDelayMs(4429, 0, () => 0.5)).toBe(60_000);
    for (const code of [1000, 4401, 4409]) {
      expect(reconnectDelayMs(code, 0, () => 0.5)).toBeNull();
    }
  });
});

describe('frameKeysAllowed', () => {
  it('allows ids and counts only', () => {
    expect(
      frameKeysAllowed({ type: 'message', conversationId: CONVERSATION, messageId: MESSAGE }),
    ).toBe(true);
    expect(frameKeysAllowed({ type: 'unread', messages: 1, requests: 0 })).toBe(true);
    expect(frameKeysAllowed({ type: 'message', body: 'x' })).toBe(false);
    expect(frameKeysAllowed({ type: 'message', text: 'x' })).toBe(false);
  });
});

describe('classifyRecovery', () => {
  it('tells a resync from a reopen', () => {
    expect(
      classifyRecovery(
        [
          { kind: 'open', at: 1 },
          { kind: 'frame', type: 'resync', at: 20 },
        ],
        10,
      ),
    ).toBe('resync');
    expect(
      classifyRecovery(
        [
          { kind: 'open', at: 1 },
          { kind: 'close', code: 1013, at: 20 },
          { kind: 'open', at: 25 },
        ],
        10,
      ),
    ).toBe('reopened');
    expect(
      classifyRecovery(
        [
          { kind: 'open', at: 1 },
          { kind: 'close', code: 1013, at: 20 },
        ],
        10,
      ),
    ).toBe('none');
    expect(
      classifyRecovery(
        [
          { kind: 'open', at: 1 },
          { kind: 'frame', type: 'resync', at: 5 },
        ],
        10,
      ),
    ).toBe('none');
  });
});

describe('forwardRequestHeaders', () => {
  it('drops hop-by-hop headers and keeps the rest', () => {
    const kept = {
      host: 'localhost:8083',
      cookie: 'os_session=x',
      authorization: 'Bearer y',
      origin: 'http://localhost:8083',
      'x-os-client': 'web/1.0.0',
    };
    const out = forwardRequestHeaders(
      {
        ...kept,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'keep-alive': 'timeout=5',
        te: 'trailers',
        trailer: 'x',
        'transfer-encoding': 'chunked',
        'proxy-authorization': 'Basic z',
      },
      '127.0.0.1',
    );
    for (const name of [
      'connection',
      'upgrade',
      'keep-alive',
      'te',
      'trailer',
      'transfer-encoding',
      'proxy-authorization',
    ]) {
      expect(out).not.toHaveProperty(name);
    }
    expect(out).toMatchObject(kept);
  });

  it('adds the caller’s address only when absent', () => {
    expect(forwardRequestHeaders({}, '127.0.0.1')['x-real-ip']).toBe('127.0.0.1');
    expect(forwardRequestHeaders({ 'x-real-ip': '198.51.100.4' }, '127.0.0.1')['x-real-ip']).toBe(
      '198.51.100.4',
    );
  });
});

describe('refusedUpgradeResponse', () => {
  it('refuses with the error envelope', () => {
    const response = refusedUpgradeResponse();
    const text = response.toString('utf8');
    expect(text.startsWith('HTTP/1.1 503 Service Unavailable\r\n')).toBe(true);
    expect(text).toContain('\r\nContent-Type: application/json\r\n');
    expect(text).toContain('\r\nConnection: close\r\n');
    const split = text.indexOf('\r\n\r\n');
    const head = text.slice(0, split);
    const body = response.subarray(Buffer.byteLength(head, 'utf8') + 4);
    const length = /\r\nContent-Length: (\d+)\r\n/.exec(`${head}\r\n`)?.[1];
    expect(Number(length)).toBe(body.byteLength);
    const parsed: unknown = JSON.parse(body.toString('utf8'));
    expect(parsed).toMatchObject({ error: { code: 'unavailable', fields: {} } });
  });
});

describe('evaluateProbe', () => {
  const measurement: Omit<ProbeMeasurement, 'pass' | 'failure'> = {
    index: 0,
    expect: 'read',
    withinMs: 3_000,
    messageId: MESSAGE,
    elapsedMs: 1_800,
    pollRequestsBefore: 0,
    pollRequestsDuring: 0,
    openSockets: 1,
  };
  const live = { requireLive: true, expectSocket: null } as const;

  it('a live delivery within the deadline passes', () => {
    const result = evaluateProbe(measurement, live);
    expect(result.pass).toBe(true);
    expect(result.failure).toBeNull();
  });

  it('a poll before the send fails a live check', () => {
    const result = evaluateProbe({ ...measurement, pollRequestsBefore: 1 }, live);
    expect(result.pass).toBe(false);
    expect(result.failure).toContain('poll');
  });

  it('a late delivery fails', () => {
    const result = evaluateProbe(
      { ...measurement, withinMs: 7_000, elapsedMs: 7_400 },
      { requireLive: false, expectSocket: null },
    );
    expect(result.pass).toBe(false);
    expect(result.failure).toContain('late');
  });

  it('a socket fails a no-socket check', () => {
    const result = evaluateProbe(measurement, { requireLive: false, expectSocket: 'none' });
    expect(result.pass).toBe(false);
    expect(result.failure).toContain('socket');
  });

  it('nothing observed fails', () => {
    const result = evaluateProbe({ ...measurement, elapsedMs: null }, live);
    expect(result.pass).toBe(false);
    expect(result.failure).toContain('nothing was observed');
  });
});

describe('formatResultLine', () => {
  it('never prints a secret, an address or a token', () => {
    expect(() => formatResultLine({ value: 'held-secret-1' }, ['held-secret-1'])).toThrow();
    expect(() => formatResultLine({ account: 'seed_user_01@example.test' }, [])).toThrow();
    expect(() => formatResultLine({ header: 'Bearer x' }, [])).toThrow();
    expect(() => formatResultLine({ token: 'A'.repeat(21) + '_-' + 'b'.repeat(20) }, [])).toThrow();
    const safe = {
      messageId: MESSAGE,
      conversationId: CONVERSATION,
      handle: 'seed_user_07',
      unread: 3,
      closeCode: 1001,
    };
    expect(JSON.parse(formatResultLine(safe, ['held-secret-1']))).toEqual(safe);
  });
});
