import type { DeviceStore, PagesHost } from '@citizenrun/messaging/protected/client';
import type { OpenCore } from '@citizenrun/messaging/protected';

/** 'trusted' stays until the person signs out, 'session' only for now. A phone always keeps. */
export type Keep = 'trusted' | 'session';

/** What the private chats of one account run on here. */
export type PrivateParts = {
  /** One engine runs under a name, whatever the tabs. */
  name: string;
  deviceClass: 'ios' | 'android' | 'web';
  openCore: OpenCore;
  openStore: () => Promise<DeviceStore>;
  locks: PagesHost['locks'];
  openChannel: PagesHost['openChannel'];
};

export interface PrivateCoreModule {
  /** False where this version of the app cannot encrypt: it has no private chats then, never open ones. */
  readonly supported: boolean;
  /** Whether this device keeps the private chats of that account already. */
  isKept(account: string): Promise<boolean>;
  /** Nothing is fetched or stored before the engine asks for it. */
  parts(account: string, keep: Keep): PrivateParts;
}
