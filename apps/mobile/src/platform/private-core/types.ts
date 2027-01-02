import type { OpenCore, PasskeySecret } from '@citizenrun/messaging/protected';
import type {
  DeviceStore,
  PagesHost,
  PostRequest,
  TabSession,
} from '@citizenrun/messaging/protected/client';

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
  /**
   * Opens what this device keeps of them. In a browser that takes the server's part of their key, or a passkey
   * that was touched in its place. It fails with `part_aside` or `part_over` where the server gives its part no
   * more, and with `part_wrong` or `part_missing` where the passkey is none of theirs.
   */
  openStore: (touched?: PasskeySecret) => Promise<DeviceStore>;
  locks: PagesHost['locks'];
  openChannel: PagesHost['openChannel'];
  /** What a tab of an earlier version hands on: the key to chats that were kept for now alone. */
  shared?: Pick<TabSession, 'give' | 'take'>;
};

/** `passkeys`: those on the person's list that open them without the server. */
export type KeptStore = { store: string; version: number; passkeys: readonly string[] };

export interface PrivateCoreModule {
  /** False where this version of the app cannot encrypt: it has no private chats then, never open ones. */
  readonly supported: boolean;
  /** Whether this device has private chats of that account. */
  kept(account: string): Promise<boolean>;
  /** The number by which the server knows the chats this browser keeps; null where it needs no part of their key. */
  storeOf(account: string): Promise<KeptStore | null>;
  /** Takes what this browser keeps of them away, for a fresh start. Nobody has them open. */
  forget(account: string): Promise<void>;
  /** Nothing is fetched or stored before the engine asks for it. `ask` asks the server for its part of the key. */
  parts(account: string, ask: (request: PostRequest) => Promise<unknown>): PrivateParts;
}
