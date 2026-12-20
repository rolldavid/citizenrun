// PM-session-realtime: the socket origin from an HTTP origin.

/** `https://` becomes `wss://` and `http://` becomes `ws://`; any other string is returned unchanged. */
export function toWsOrigin(httpOrigin: string): string {
  if (httpOrigin.startsWith('https://')) {
    return 'wss://' + httpOrigin.slice('https://'.length);
  }
  if (httpOrigin.startsWith('http://')) {
    return 'ws://' + httpOrigin.slice('http://'.length);
  }
  return httpOrigin;
}
