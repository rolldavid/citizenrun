// PM-test-seam: the socket session.openRealtimeSocket returns in tests. It never opens itself and starts no timer;
// a test plays the server with serverOpen, serverSend, serverClose and failOpen.

type Handler<E extends Event> = ((this: WebSocket, ev: E) => unknown) | null;
type ReadyState = 0 | 1 | 2 | 3;

function closeEvent(code: number): CloseEvent {
  if (typeof CloseEvent === 'function') {
    return new CloseEvent('close', { code, reason: '', wasClean: true });
  }
  const event = new Event('close');
  Object.defineProperties(event, {
    code: { value: code },
    reason: { value: '' },
    wasClean: { value: true },
  });
  return event as CloseEvent; // the code, reason and wasClean of a CloseEvent are defined on it just above
}

export class FakeWebSocket extends EventTarget implements WebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readonly url: string;
  readyState: ReadyState = FakeWebSocket.CONNECTING;
  readonly protocol = '';
  readonly extensions = '';
  binaryType: BinaryType = 'blob';
  readonly bufferedAmount = 0;

  onopen: Handler<Event> = null;
  onmessage: Handler<MessageEvent> = null;
  onclose: Handler<CloseEvent> = null;
  onerror: Handler<Event> = null;

  /** Every frame the app sent after open, in order. */
  readonly sent: string[] = [];
  /** The code the app passed to close(); null before, and after close() without a code. */
  closedWith: number | null = null;
  closeCalled = false;

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(data: string): void {
    if (this.readyState !== FakeWebSocket.OPEN) {
      throw new Error('InvalidStateError');
    }
    this.sent.push(data);
  }

  close(code?: number): void {
    this.closeCalled = true;
    this.closedWith = code ?? null;
    this.readyState = FakeWebSocket.CLOSED;
    // A browser delivers the close event after a client close, never inside the call.
    queueMicrotask(() => {
      this.deliverClose(code ?? 1005);
    });
  }

  /** The server accepted the upgrade. */
  serverOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    const event = new Event('open');
    this.onopen?.call(this, event);
    this.dispatchEvent(event);
  }

  /** A frame from the server: a string as it is, anything else as its JSON text. */
  serverSend(frame: unknown): void {
    const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
    const event = new MessageEvent('message', { data });
    this.onmessage?.call(this, event);
    this.dispatchEvent(event);
  }

  /** The server closed the socket with this code. */
  serverClose(code: number): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.deliverClose(code);
  }

  /** The connection failed before or after open: an error, then a close with 1006. */
  failOpen(): void {
    const event = new Event('error');
    this.onerror?.call(this, event);
    this.dispatchEvent(event);
    this.readyState = FakeWebSocket.CLOSED;
    this.deliverClose(1006);
  }

  /** React Native's ping frame; the app sends its own `ping` frames with send(), so this does nothing. */
  ping(): void {
    // nothing to record
  }

  private deliverClose(code: number): void {
    const event = closeEvent(code);
    this.onclose?.call(this, event);
    this.dispatchEvent(event);
  }
}
