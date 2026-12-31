import type { DeviceStore, PagesHost, TabSession } from '@citizenrun/messaging/protected/client';
import type { OpenCore } from '@citizenrun/messaging/protected';

/** 'trusted' stays until the person signs out, 'session' only for now. A phone always keeps. */
export type Keep = 'trusted' | 'session';

/** A browser by the names a person knows: "Chrome" and "Mac". */
export type RunsIn = { browser: string; system: string };

/** What the private chats of one account run on here. */
export type PrivateParts = {
  /** One engine runs under a name, whatever the tabs. */
  name: string;
  deviceClass: 'ios' | 'android' | 'web';
  /** For the name the person's other devices show; null where it is not known. */
  runsIn: RunsIn | null;
  openCore: OpenCore;
  openStore: () => Promise<DeviceStore>;
  locks: PagesHost['locks'];
  openChannel: PagesHost['openChannel'];
  /** What every tab has to have to go on with chats that are kept for now alone. */
  shared?: Pick<TabSession, 'give' | 'take'>;
};

export interface PrivateCoreModule {
  /** False where this version of the app cannot encrypt: it has no private chats then, never open ones. */
  readonly supported: boolean;
  /** How this device keeps the private chats of that account already; null where it has none. */
  kept(account: string): Promise<Keep | null>;
  /** Nothing is fetched or stored before the engine asks for it. */
  parts(account: string, keep: Keep): PrivateParts;
}
