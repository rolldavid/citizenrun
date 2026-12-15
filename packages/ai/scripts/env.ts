// The recorder's environment reads.

/** The provider key, or null when it is unset or empty. */
export function recorderApiKey(): string | null {
  const key = process.env.ANTHROPIC_API_KEY;
  return key === undefined || key === '' ? null : key;
}

/** The folder pnpm was run in (pnpm sets INIT_CWD), or undefined when unset or empty. */
export function invokedFrom(): string | undefined {
  const folder = process.env.INIT_CWD;
  return folder === undefined || folder === '' ? undefined : folder;
}
