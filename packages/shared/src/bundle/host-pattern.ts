/** True when `host` equals the pattern, or, for a `*.<domain>` pattern, ends in `.<domain>`; `<domain>` itself matches only when it is listed as its own pattern. The one matcher for official_hosts. */
export function hostMatchesPattern(pattern: string, host: string): boolean {
  return pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) : host === pattern;
}
