export const OS_EVENTS_CHANNEL = 'os_events'; // D-234
export const WS_PATH = '/v1/ws'; // E-WS-01
export const WS_SERVER_PING_MS = 30_000; // D-233
export const WS_SESSION_RECHECK_MS = 300_000; // L-realtime-hub
export const WS_MAX_SOCKETS_PER_USER = 5; // L-realtime-hub
export const WS_MAX_CLIENT_FRAME_BYTES = 512; // L-ws-protocol
export const WS_MAX_CLIENT_FRAMES_PER_MINUTE = 20; // L-ws-protocol
export const WS_SEND_BUFFER_LIMIT_BYTES = 65_536; // L-realtime-hub
export const WS_COUNT_COALESCE_MS = 250; // L-realtime-hub
export const LISTEN_HEARTBEAT_MS = 15_000; // D-234
export const LISTEN_HEARTBEAT_TIMEOUT_MS = 5_000; // L-realtime-listener
export const LISTEN_DOWN_GRACE_MS = 10_000; // L-realtime-hub
export const RECONNECT_BASE_MS = 1_000; // D-233
export const RECONNECT_MAX_MS = 30_000; // D-233
export const RECONNECT_DEPLOY_SPREAD_MS = 5_000; // L-realtime-client
export const CLIENT_PING_MS = 25_000; // L-realtime-client
export const CLIENT_PONG_TIMEOUT_MS = 10_000; // L-realtime-client
export const CLIENT_CONNECT_TIMEOUT_MS = 10_000; // L-realtime-client
export const CLIENT_UNFOCUSED_CLOSE_MS = 60_000; // L-realtime-client
export const THREAD_POLL_MS = 5_000; // L-poll-fallback
export const UNREAD_POLL_MS = 30_000; // L-poll-fallback
export const TOO_MANY_FRAMES_RETRY_MS = 60_000; // L-realtime-client
export const WS_PING_ID_MAX = 2_147_483_647; // L-ws-protocol

export const WS_CLOSE = {
  normal: 1000,
  goingAway: 1001,
  messageTooBig: 1009,
  internalError: 1011,
  tryAgainLater: 1013,
  pongTimeout: 4000,
  badFrame: 4400,
  sessionEnded: 4401,
  replaced: 4409,
  tooManyFrames: 4429,
} as const; // L-ws-protocol
export type WsCloseCode = (typeof WS_CLOSE)[keyof typeof WS_CLOSE];
