/** The one environment this may run against. */
const ENVIRONMENT = 'staging';

/** What was asked for, or null: an unknown word, or an environment that is not named and is not the one here. */
export function requestOf(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): 'open' | 'close' | null {
  const rest = args.filter((arg) => arg !== '--close');
  const isNamed = rest.length === 2 && rest[0] === '--environment' && rest[1] === ENVIRONMENT;
  // The app's own setting and the host's have to say the same: either one alone can be a copy.
  const isHere = env.APP_ENV === ENVIRONMENT && env.RAILWAY_ENVIRONMENT_NAME === ENVIRONMENT;
  if (!isNamed || !isHere) {
    return null;
  }
  return args.includes('--close') ? 'close' : 'open';
}
