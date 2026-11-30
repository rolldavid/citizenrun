// The fetcher's refusals: a request it never makes because the caller asked for something wrong.

/** A request the fetcher will not make because the caller asked for something it never does. */
export class FetchRequestError extends Error {
  override readonly name = 'FetchRequestError';
}

/** A request to a forbidden host or path (D-331): a bug in the caller, never a result. */
export class ForbiddenHostError extends Error {
  override readonly name = 'ForbiddenHostError';
  readonly host: string;

  constructor(host: string) {
    super(`forbidden host ${host}`);
    this.host = host;
  }
}
