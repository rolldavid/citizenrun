// Code parsers per host (PIPE-page-selection; code first). A selected page whose
// host has one goes to it, not to the AI. None exists yet: the map is empty.

/** The shape a later code parser extends. */
export type HostParser = { readonly host: string };

export const HOST_PARSERS: ReadonlyMap<string, HostParser> = new Map<string, HostParser>();

/** The parser registered for the host, or null. */
export function parserFor(
  host: string,
  parsers: ReadonlyMap<string, HostParser> = HOST_PARSERS,
): HostParser | null {
  return parsers.get(host.toLowerCase()) ?? null;
}
