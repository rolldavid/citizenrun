import type { DeviceStore, PagesHost, TabSession } from '@citizenrun/messaging/protected/client';
import type { OpenCore } from '@citizenrun/messaging/protected';

/** A browser by the names a person knows: "Chrome" and "Mac". */
export type RunsIn = { browser: string; system: string };

/** What the private chats of one account run on here. */
export type PrivateParts = {
  /** One engine runs under a name, whatever the tabs. */
  name: string;
  deviceClass: 'ios' | 'android' | 'web';
  /** For the name the person's other devices show; null where it is not known, and on a phone. */
  runsIn: RunsIn | null;
  openCore: OpenCore;
  openStore: () => Promise<DeviceStore>;
  locks: PagesHost['locks'];
  openChannel: PagesHost['openChannel'];
  /** What a tab of an earlier version hands on: the key to chats that were kept for now alone. */
  shared?: Pick<TabSession, 'give' | 'take'>;
};

export interface PrivateCoreModule {
  /** False where this version of the app cannot encrypt: it has no private chats then, never open ones. */
  readonly supported: boolean;
  /** Whether this device has private chats of that account. */
  kept(account: string): Promise<boolean>;
  /** Nothing is fetched or stored before the engine asks for it. */
  parts(account: string): PrivateParts;
}
