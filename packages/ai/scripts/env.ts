/** The recorder's one environment read: the provider key, or null when it is unset or empty. */
export function recorderApiKey(): string | null {
  const key = process.env.ANTHROPIC_API_KEY;
  return key === undefined || key === '' ? null : key;
}
