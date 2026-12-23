import type { ShellViewer } from './viewer';

const noop = (): void => undefined;

export const UNKNOWN_VIEWER = { kind: 'unknown' } as const satisfies ShellViewer;

export const VISITOR = {
  kind: 'visitor',
  onMethodPage: false,
  onHowWeCount: noop,
  onSignUp: noop,
  onLogIn: noop,
} as const satisfies ShellViewer;

export const ACCOUNT = {
  kind: 'account',
  account: { name: 'Carol Wynn', handle: 'carol_wynn', image: null },
  themeChoice: 'system',
  inSettings: false,
  onSettings: noop,
  onAppearance: noop,
  onLogOut: noop,
} as const satisfies ShellViewer;

/** Signed in, while the person's own record still loads. */
export const ACCOUNT_LOADING = { ...ACCOUNT, account: null } as const satisfies ShellViewer;

export const ACCOUNT_LONG_NAME = {
  ...ACCOUNT,
  account: {
    name: 'Fixture Maximiliana Featherstonehaugh-Montgomery',
    handle: 'fixture_long_handle_of_30_char',
    image: null,
  },
} as const satisfies ShellViewer;
