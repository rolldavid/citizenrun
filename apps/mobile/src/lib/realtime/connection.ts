import {
  CLIENT_CONNECT_TIMEOUT_MS,
  CLIENT_PING_MS,
  CLIENT_PONG_TIMEOUT_MS,
  CLIENT_UNFOCUSED_CLOSE_MS,
  RECONNECT_BASE_MS,
  RECONNECT_DEPLOY_SPREAD_MS,
  RECONNECT_MAX_MS,
  TOO_MANY_FRAMES_RETRY_MS,
  WS_CLOSE,
  WS_PING_ID_MAX,
} from '@citizenrun/shared';
import type { WsServerFrame } from '@citizenrun/shared';

import { serverFrameOf } from './frame';
import type { Timers } from './timers';

// L-realtime-client: one live connection, its state machine, ping and pong, and when polling runs.

/** The first try after an open socket was lost comes within this much more time: many lose theirs at once. */
const LOSS_SPREAD_MS = 5_000;

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'waiting' | 'parked';

export type RealtimeConnection = {
  start(): void;
  stop(): void;
  focusChanged(focused: boolean): void;
  onlineChanged(online: boolean): void;
  state(): ConnectionState;
  /** Sends a frame of the chats on the open socket; false where none is open. */
  send(text: string): boolean;
};

export type RealtimeConnectionDeps = {
  openSocket: (clientHeader: string) => WebSocket;
  clientHeader: () => string;
  dispatch: (f: WsServerFrame) => void;
  /** Hears a parsed message that is no frame of this connection. */
  onOther: (raw: unknown) => void;
  /** The server or the network closed the socket. */
  onClosed: (code: number) => void;
  /** `isCrowd` where the server closed or refused the last one, as it does to many at once. */
  onOpen: (isCrowd: boolean) => void;
  onSessionEnded: () => void;
  random: () => number;
  timers: Timers;
  poller: { start(): void; stop(): void };
};

type TimeoutHandle = ReturnType<typeof setTimeout>;
type IntervalHandle = ReturnType<typeof setInterval>;

/** A message from the server, parsed; undefined for anything that is not JSON (dropped with no log). */
function parsed(data: unknown): unknown {
  if (typeof data !== 'string') return undefined;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

export function createRealtimeConnection(deps: RealtimeConnectionDeps): RealtimeConnection {
  const { timers, poller } = deps;

  let started = false;
  let focused = true;
  let online = true;
  let attempt = 0;
  // The person opened this one: they came to the app, or their network did.
  let isCrowd = false;
  let socket: WebSocket | null = null;
  let current: ConnectionState = 'idle';
  let nextPingId = 0;
  let outstandingPingId: number | null = null;
  let connectTimer: TimeoutHandle | null = null;
  let reconnectTimer: TimeoutHandle | null = null;
  let pingTimer: IntervalHandle | null = null;
  let pongTimer: TimeoutHandle | null = null;
  let unfocusedTimer: TimeoutHandle | null = null;

  const clearConnectTimer = (): void => {
    if (connectTimer !== null) timers.clearTimeout(connectTimer);
    connectTimer = null;
  };
  const clearReconnectTimer = (): void => {
    if (reconnectTimer !== null) timers.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };
  const clearPingTimer = (): void => {
    if (pingTimer !== null) timers.clearInterval(pingTimer);
    pingTimer = null;
  };
  const clearPongTimer = (): void => {
    if (pongTimer !== null) timers.clearTimeout(pongTimer);
    pongTimer = null;
    outstandingPingId = null;
  };
  const clearUnfocusedTimer = (): void => {
    if (unfocusedTimer !== null) timers.clearTimeout(unfocusedTimer);
    unfocusedTimer = null;
  };

  // Step 7: polling runs whenever the state is not open, the app is focused and a session exists.
  const syncPolling = (): void => {
    if (started && focused && current !== 'open' && current !== 'idle') {
      poller.start();
    } else {
      poller.stop();
    }
  };

  // Every close the client starts comes here, so no late event of a dropped socket reaches the state machine.
  const drop = (code: number): void => {
    clearConnectTimer();
    clearPingTimer();
    clearPongTimer();
    const dropped = socket;
    socket = null;
    if (dropped === null) return;
    dropped.onopen = null;
    dropped.onmessage = null;
    dropped.onclose = null;
    dropped.onerror = null;
    try {
      dropped.close(code);
    } catch {
      // A socket that throws on close is already gone.
    }
  };

  const tryReconnect = (): void => {
    reconnectTimer = null;
    if (!started) return;
    // Focus or the network coming back connects (steps 8 and 9).
    if (!focused || !online) return;
    connect();
  };

  const scheduleAfter = (ms: number): void => {
    isCrowd = true;
    clearReconnectTimer();
    current = 'waiting';
    syncPolling();
    reconnectTimer = timers.setTimeout(tryReconnect, ms);
  };

  // Step 6: any other code, or a failure before open.
  const scheduleBackoff = (): void => {
    const most = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempt);
    const spread = current === 'open' ? LOSS_SPREAD_MS : 0.5 * most;
    const delay = 0.5 * most + spread * deps.random();
    attempt += 1;
    scheduleAfter(delay);
  };

  const failed = (code: number): void => {
    drop(code);
    scheduleBackoff();
  };

  // Step 5.
  const ping = (): void => {
    const open = socket;
    if (open === null) return;
    const id = nextPingId;
    nextPingId = id >= WS_PING_ID_MAX ? 0 : id + 1;
    if (pongTimer !== null) timers.clearTimeout(pongTimer);
    outstandingPingId = id;
    try {
      open.send(JSON.stringify({ type: 'ping', id }));
    } catch {
      failed(WS_CLOSE.pongTimeout);
      return;
    }
    pongTimer = timers.setTimeout(() => {
      pongTimer = null;
      failed(WS_CLOSE.pongTimeout);
    }, CLIENT_PONG_TIMEOUT_MS);
  };

  const handleOpen = (): void => {
    clearConnectTimer();
    current = 'open';
    attempt = 0;
    syncPolling();
    clearPingTimer();
    pingTimer = timers.setInterval(ping, CLIENT_PING_MS);
    deps.onOpen(isCrowd);
  };

  const handleMessage = (event: MessageEvent): void => {
    const raw = parsed(event.data);
    const frame = serverFrameOf(raw);
    if (frame === null) {
      if (raw !== undefined) deps.onOther(raw);
      return;
    }
    if (frame.type === 'pong') {
      if (frame.id === outstandingPingId) clearPongTimer();
      return;
    }
    deps.dispatch(frame);
  };

  const handleError = (): void => {
    // A failure before open counts once, whether or not a close event follows. While open, the
    // close event or the pong timeout follows.
    if (current === 'connecting') failed(WS_CLOSE.normal);
  };

  const handleClose = (event: CloseEvent): void => {
    clearConnectTimer();
    clearPingTimer();
    clearPongTimer();
    socket = null;
    deps.onClosed(event.code);
    switch (event.code) {
      case WS_CLOSE.sessionEnded:
        // No reconnect until start() is called again: a session exists again.
        current = 'idle';
        syncPolling();
        deps.onSessionEnded();
        return;
      case WS_CLOSE.replaced:
        // No reconnect until focus is next gained.
        current = 'parked';
        syncPolling();
        return;
      case WS_CLOSE.tooManyFrames:
        scheduleAfter(TOO_MANY_FRAMES_RETRY_MS);
        return;
      case WS_CLOSE.goingAway:
        // A deploy drops every socket at once; spread the reconnects.
        attempt = 0;
        scheduleAfter(deps.random() * RECONNECT_DEPLOY_SPREAD_MS);
        return;
      default:
        scheduleBackoff();
        return;
    }
  };

  // Step 2.
  function connect(): void {
    clearReconnectTimer();
    current = 'connecting';
    syncPolling();
    let opened: WebSocket;
    try {
      opened = deps.openSocket(deps.clientHeader());
    } catch {
      scheduleBackoff();
      return;
    }
    socket = opened;
    opened.onopen = handleOpen;
    opened.onmessage = handleMessage;
    opened.onclose = handleClose;
    opened.onerror = handleError;
    connectTimer = timers.setTimeout(() => {
      connectTimer = null;
      failed(WS_CLOSE.normal);
    }, CLIENT_CONNECT_TIMEOUT_MS);
  }

  return {
    // Step 1.
    start: () => {
      started = true;
      if (current !== 'idle') return;
      attempt = 0;
      isCrowd = false;
      if (focused && online) {
        connect();
      } else {
        current = 'waiting';
        syncPolling();
      }
    },
    // Step 10: sign-out.
    stop: () => {
      started = false;
      drop(WS_CLOSE.normal);
      clearReconnectTimer();
      clearUnfocusedTimer();
      current = 'idle';
      attempt = 0;
      syncPolling();
    },
    // Step 8: the same rule on every platform.
    focusChanged: (value) => {
      focused = value;
      if (!value) {
        if (started && current !== 'idle' && unfocusedTimer === null) {
          unfocusedTimer = timers.setTimeout(() => {
            unfocusedTimer = null;
            drop(WS_CLOSE.normal);
            clearReconnectTimer();
            current = 'parked';
            syncPolling();
          }, CLIENT_UNFOCUSED_CLOSE_MS);
        }
      } else {
        clearUnfocusedTimer();
        if (started && (current === 'waiting' || current === 'parked')) {
          attempt = 0;
          isCrowd = false;
          if (online) {
            connect();
          } else {
            clearReconnectTimer();
            current = 'waiting';
          }
        }
      }
      syncPolling();
    },
    // Step 9.
    onlineChanged: (value) => {
      online = value;
      if (!value) {
        clearReconnectTimer();
        return;
      }
      if (started && focused && current === 'waiting') {
        attempt = 0;
        isCrowd = false;
        connect();
      }
    },
    state: () => current,
    send: (text) => {
      if (socket === null || current !== 'open') return false;
      try {
        socket.send(text);
        return true;
      } catch {
        // The close event or the pong timeout follows.
        return false;
      }
    },
  };
}
