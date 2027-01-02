import { ApiError, ERROR_STATUSES, FIELD_CODES } from '../errors.ts';
import type { ErrorCode, FieldCode } from '../errors.ts';

/** What a phone shows of the email addresses proved on it: up to three marks, with commas between them. */
export const MARKS_HEADER = 'X-OS-Marks';

// Opt in independently of the binary version. Earlier clients cannot display a daily rate.
export const DAY_PAY_HEADER = 'X-OS-Pay-Period';

/** The device that a request of private chats comes from. */
export const CHAT_DEVICE_HEADER = 'X-OS-Chat-Device';

/** How the generated client reaches the API (D-032); the `session` platform module supplies it. */
export type ApiClientConfig = {
  /** Absolute on phones; '' on the web, which calls its own origin. */
  origin: string;
  /** The `X-OS-Client` value, `<platform>/<version>`. */
  clientHeader: string;
  /** The `Authorization` value (`Bearer <token>`) on phones; null on the web and when signed out. */
  getAuthorization: () => string | null;
  /** `RequestCredentials`, named through `RequestInit` so Node-only type checks (no DOM lib) resolve it. */
  credentials: NonNullable<RequestInit['credentials']>;
  /** A 401 of the app's own session, with the reason the server gives. */
  onUnauthorized: (code: ErrorCode) => void;
  onUpgradeRequired: () => void;
  /** A number that moves whenever the app's session begins, ends or is replaced; absent, it never does. */
  sessionGeneration?: () => number;
  /** The `X-OS-Marks` value of the sign-in requests of a phone; absent or null, none is sent. */
  getMarks?: () => string | null;
  /** True for a path that is asked without the browser's cookie, whatever `credentials` says. */
  isCookieless?: (path: string) => boolean;
};

/**
 * The error type of every generated hook and query option (D-821). Orval reads this export from the
 * mutator and writes `ErrorType<body>`; apiFetch throws ApiError for every status that is not 2xx,
 * never the response body, so the answer is ApiError whatever the body type (every type extends
 * `unknown`).
 */
export type ErrorType<ErrorBody> = [ErrorBody] extends [unknown] ? ApiError : never;

/** A successful status was received, but the response body could not be read. */
export class ApiResponseBodyError extends Error {
  override readonly name = 'ApiResponseBodyError';

  constructor() {
    super('Could not read a successful API response.');
  }
}

/**
 * The session a request was sent in is over, and what the server answered it is not told: it belongs
 * to nobody who is here now. Its name is that of an abort, and readers take it for one.
 */
export class SessionOverError extends Error {
  override readonly name = 'AbortError';

  constructor() {
    super('The session of this request is over.');
  }
}

// ApiError.status comes from the code registry. Keep the wire status separately for
// non-idempotent clients, even if a proxy supplied a different error envelope.
// The status of a success is kept by its body: an operation may answer 200 or 201.
const responseStatuses = new WeakMap<object, number>();

/** The wire status of a thrown error, or of the object a successful request returned. */
export function apiResponseStatus(answer: object): number | undefined {
  return responseStatuses.get(answer);
}

let clientConfig: ApiClientConfig | null = null;
let requestId: string | null = null;

/** Stores the client's configuration; called once at startup. A later call replaces it. */
export function configureApiClient(config: ApiClientConfig): void {
  clientConfig = config;
}

/** Request options that speak for the session of `token`, not for the app's own (D-1081). */
export function asSession(token: string): RequestInit {
  return { headers: { Authorization: `Bearer ${token}` } };
}

// Kept through the object spread of the generated operations, and unknown to fetch.
const acrossSessions = Symbol('acrossSessions');

/**
 * The same request options for a request whose answer the caller hears in whatever session it comes,
 * because the device has something to finish once the server has acted. A late 401 still ends nothing.
 */
export function acrossSessionsInit(init: RequestInit): RequestInit {
  return { ...init, [acrossSessions]: true } as RequestInit; // RequestInit names no symbol
}

/** The `X-Request-Id` of the last response received, success or error; null before the first. */
export function lastRequestId(): string | null {
  return requestId;
}

// Kept the same way.
const bodyReader = Symbol('bodyReader');
type BodyReader = (response: Response) => Promise<unknown>;

/**
 * The same request options for a request whose answer is read by `read` in place of `response.json()`,
 * an answer of an error included. What it throws on a success reaches the caller unchanged.
 */
export function readingBodyWith(init: RequestInit, read: BodyReader): RequestInit {
  return { ...init, [bodyReader]: read } as RequestInit; // RequestInit names no symbol
}

const readerOf = (init: RequestInit): BodyReader | undefined =>
  (init as { [bodyReader]?: BodyReader })[bodyReader];

const WHOLE_SECONDS = /^\d+$/;
// One `/` and then neither `/` nor `\`: the path stays on the configured origin. On the web the
// origin is empty, and `//host` or `/\host` would name another host.
const API_PATH = /^\/(?![/\\])/;
const SIGN_IN_PATHS = '/v1/auth/';

function retryAfterOf(headers: Headers): number | null {
  const value = headers.get('Retry-After')?.trim();
  return value !== undefined && WHOLE_SECONDS.test(value) ? Number(value) : null;
}

type ErrorParts = { code: ErrorCode; fields: Readonly<Record<string, FieldCode>> };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_STATUSES, value);
}

function isFieldCodes(value: unknown): value is Readonly<Record<string, FieldCode>> {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([name, code]) => name.length <= 200 && FIELD_CODES.some((known) => known === code),
    )
  );
}

/**
 * The parts of a body that is an ErrorEnvelope, else null. ErrorEnvelopeSchema says the same; it is
 * not read here because every page of the app loads this file, and the schemas are heavy.
 */
export function envelopeParts(body: unknown): ErrorParts | null {
  const error = isRecord(body) ? body['error'] : undefined;
  if (!isRecord(error)) {
    return null;
  }
  const { code, message, fields } = error;
  return isErrorCode(code) &&
    typeof message === 'string' &&
    message.length <= 200 &&
    isFieldCodes(fields)
    ? { code, fields }
    : null;
}

async function errorPartsOf(response: Response, read: BodyReader | undefined): Promise<ErrorParts> {
  let body: unknown;
  try {
    body = await (read === undefined ? response.json() : read(response));
  } catch {
    body = undefined;
  }
  const parts = envelopeParts(body);
  if (parts !== null) {
    return parts;
  }
  // A body that is not the envelope: the down body of /readyz, a proxy's error page.
  if (response.status === 429) return { code: 'rate_limited', fields: {} };
  return { code: response.status === 503 ? 'unavailable' : 'internal', fields: {} };
}

/**
 * The generated client's one mutator. Sends `X-OS-Client`, the session credentials and the
 * bearer value, returns the parsed JSON of a 2xx response and throws `ApiError` for any other
 * status. A request with an `Authorization` of its own keeps it: it speaks for another session than
 * the app's (D-1081), so its 401 is not reported as the end of the app's. Every other answer counts
 * only in the session it was asked in: once that is over the request rejects with SessionOverError,
 * whatever came, and a late 401 ends nothing. A network failure is
 * rethrown unchanged. It never logs. `url` is a path that starts with exactly one `/`; anything else
 * is refused before a request is made.
 */
export async function apiFetch<T>(url: string, init: RequestInit): Promise<T> {
  const config = clientConfig;
  if (config === null) {
    throw new Error('API client is not configured');
  }
  if (!API_PATH.test(url)) {
    throw new Error('apiFetch takes a path that starts with exactly one /');
  }

  const headers = new Headers(init.headers);
  headers.set('X-OS-Client', config.clientHeader);
  headers.set(DAY_PAY_HEADER, 'day');
  headers.set('Accept', 'application/json');
  const marks = url.startsWith(SIGN_IN_PATHS) ? (config.getMarks?.() ?? null) : null;
  if (marks !== null) {
    headers.set(MARKS_HEADER, marks);
  }
  const isOwnSession = !headers.has('Authorization');
  const authorization = config.getAuthorization();
  if (isOwnSession && authorization !== null) {
    headers.set('Authorization', authorization);
  }

  const read = readerOf(init);
  const generation = config.sessionGeneration?.();
  const isSameSession = (): boolean => config.sessionGeneration?.() === generation;
  const isBound = isOwnSession && !Object.hasOwn(init, acrossSessions);
  const checkSession = (): void => {
    if (isBound && !isSameSession()) throw new SessionOverError();
  };

  let response: Response;
  try {
    response = await fetch(`${config.origin}${url}`, {
      ...init,
      credentials: config.isCookieless?.(url) === true ? 'omit' : config.credentials,
      headers,
    });
  } catch (error) {
    checkSession();
    throw error;
  }
  requestId = response.headers.get('X-Request-Id');

  if (response.ok) {
    if (response.status === 204) {
      checkSession();
      return undefined as T; // a 204 has no body; the generated type of such an operation is void
    }
    let body: unknown;
    try {
      body = await (read === undefined ? response.json() : read(response));
    } catch (error) {
      checkSession();
      if (read !== undefined) throw error;
      // Retrying a write here can duplicate it. Keep payloads out of errors.
      throw new ApiResponseBodyError();
    }
    checkSession();
    if (typeof body === 'object' && body !== null) {
      responseStatuses.set(body, response.status);
    }
    return body as T;
  }

  const { code, fields } = await errorPartsOf(response, read);
  // The version is the app's and not the session's: a late 426 counts too.
  if (response.status === 426) {
    config.onUpgradeRequired();
  }
  checkSession();
  if (response.status === 401 && isOwnSession && isSameSession()) {
    config.onUnauthorized(code);
  }
  const retryAfterSeconds = retryAfterOf(response.headers);
  const error = new ApiError(code, {
    fields,
    ...(retryAfterSeconds === null ? {} : { retryAfterSeconds }),
  });
  responseStatuses.set(error, response.status);
  throw error;
}
