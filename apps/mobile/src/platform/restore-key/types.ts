export type RestoreKeyErrorCode =
  /** The challenge or the relying party id was refused. */
  | 'restore_key.invalid_request'
  /** An earlier clear has not finished, and its retry failed. */
  | 'restore_key.clear_pending'
  /** Play services did not answer within 8 seconds. */
  | 'restore_key.timeout'
  /** Any other failure. */
  | 'restore_key.provider_error';

export type RestoreKeyRequest = {
  /** 32 random bytes as 43 characters of unpadded base64url: the nonce of E-AUTH-03, as issued. */
  challenge: string;
  /** The relying party id, the same value in every call and every variant. */
  rpId: string;
};

type Unavailable = { kind: 'unsupported' } | { kind: 'failed'; code: RestoreKeyErrorCode };

export type RestoreKeyCreateOutcome =
  /**
   * `responseJson` is the WebAuthn registration response. `cloudBackup` is false when only a cable or
   * Wi-Fi transfer can carry the key.
   */
  { kind: 'created'; responseJson: string; cloudBackup: boolean } | Unavailable;

export type RestoreKeyGetOutcome =
  /** `responseJson` is the WebAuthn authentication response. */
  { kind: 'found'; responseJson: string } | { kind: 'none' } | Unavailable;

export type RestoreKeyProbeOutcome = { kind: 'found' } | { kind: 'none' } | Unavailable;

export type RestoreKeyClearOutcome = { kind: 'cleared' } | Unavailable;

/** The Android key that signs a person back in on a new phone (PM-restore-key, D-1078). No member throws or rejects. */
export interface RestoreKey {
  /** True on Android 9 and later; false on iOS and the web, where every method does nothing. */
  readonly supported: boolean;
  /** Whether this device holds a key. Signs a challenge made here, so it needs no network. */
  probe(rpId: string): Promise<RestoreKeyProbeOutcome>;
  /** Makes this device's key and replaces the one it had. */
  create(request: RestoreKeyRequest): Promise<RestoreKeyCreateOutcome>;
  /** Signs the challenge with the key. The key stays. */
  get(request: RestoreKeyRequest): Promise<RestoreKeyGetOutcome>;
  /** Forgets the key and the registered mark. */
  clear(): Promise<RestoreKeyClearOutcome>;
  /** Whether the server holds this device's key. */
  isRegistered(): boolean;
  /** true only after E-AUTH-12 answered 204; false when a new session is adopted. */
  setRegistered(registered: boolean): void;
  /** Whether a clear has started and not finished. */
  isClearPending(): boolean;
  /** Whether this session never gets a key (D-1081), so no later start asks again. */
  isGivenUp(): boolean;
  /** true once the server or the phone answered for good; false when a new session is adopted. */
  setGivenUp(givenUp: boolean): void;
}
