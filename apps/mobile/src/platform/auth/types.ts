import type { ComponentType } from 'react';

export type AuthFailureCode =
  | 'auth.not_configured' // this build has no client id or Services ID for the provider
  | 'auth.unavailable' // the provider cannot start here (script failed to load, Apple not available on the device, library missing)
  | 'auth.state_mismatch' // the answer was not made for this request: its state, or Google's nonce, is another (D-169, D-1232)
  | 'auth.no_token' // the provider answered without an identity token
  | 'auth.provider_error'; // any other provider error

/** E-AUTH-05's redirect `error` reasons other than `cancelled`. The caller shows `errors:identity_token_invalid`
 *  for `state_invalid` and `token_invalid`, and `errors:<reason>` for every other reason (D-530), including
 *  `provider_not_configured`, the API's answer while its Apple settings are unset (D-416). */
export type AppleCallbackError =
  | 'state_invalid'
  | 'token_invalid'
  | 'nonce_invalid'
  | 'account_deleting'
  | 'account_banned'
  | 'signups_closed'
  | 'signup_limit_reached'
  | 'rate_limited'
  | 'invalid_request'
  | 'unavailable'
  | 'provider_not_configured';

export type AppleSignInResult =
  /** iOS and web: post to E-AUTH-04 with the raw nonce. `name` only on the first authorization (D-169). */
  | {
      kind: 'token';
      idToken: string;
      code: string | null;
      name: { givenName: string | null; familyName: string | null } | null;
    }
  /** Android: the hand-off code of E-AUTH-05's redirect, already checked against `state`; post to E-AUTH-06. */
  | { kind: 'handoff'; code: string }
  /** Android: the API's callback refused (E-AUTH-05). */
  | { kind: 'server_refused'; reason: AppleCallbackError }
  | { kind: 'cancelled' }
  | { kind: 'failed'; code: AuthFailureCode };

export type GoogleSignInResult =
  /** Post to E-AUTH-08 with the raw nonce. */
  | { kind: 'token'; idToken: string }
  | { kind: 'cancelled' }
  | { kind: 'failed'; code: AuthFailureCode };

/** The provider variant a screen chose within each provider's rules. */
export type ProviderButtonAppearance = {
  appleStyle: 'black' | 'white' | 'white_outline';
  googleTheme: 'outline' | 'filled_black' | 'filled_blue';
  googleShape: 'rectangular' | 'pill';
  googleSize: 'large' | 'medium';
  width: number; // points
  height: number; // points; providers that fix their own height ignore it
};

export type ProviderButtonBase = {
  /** E-AUTH-03's nonceHash: what the provider puts in the token's nonce claim (D-241, CTL-13). */
  nonceHash: string;
  appearance: ProviderButtonAppearance;
  disabled: boolean;
  /** Called when the provider's flow opens, so the screen can show its busy state. */
  onStart(): void;
  testID: string;
  accessibilityLabel: string;
};

export type AppleSignInButtonProps = ProviderButtonBase & {
  /** E-AUTH-03's state; used only by Android's browser flow and checked against the redirect (D-169). */
  state: string;
  onResult(result: AppleSignInResult): void;
};

export type GoogleSignInButtonProps = ProviderButtonBase & {
  onResult(result: GoogleSignInResult): void;
};

/** What a sign-in by redirect was started with, and is checked against on the way back. */
export type GoogleRedirect = { nonceHash: string; state: string };

export type ProviderAvailability = { apple: boolean; google: boolean };

/** How high each provider's button is drawn, in points; 0 for one that is not offered. */
export type ProviderRoom = { apple: number; google: number };

export interface Auth {
  /** Loads what the buttons need (the phone Google library's configuration) and
   *  answers which providers this build and device can offer. Idempotent; later calls answer the first result. */
  prepare(): Promise<ProviderAvailability>;
  /** The room to keep for the buttons before prepare() has answered: every provider this build may offer
   *  here, drawn `height` high where the provider takes a height. After the answer, what it offers. */
  room(height: number): ProviderRoom;
  AppleSignInButton: ComponentType<AppleSignInButtonProps>;
  /** On the web a button of the app's own: a press only calls onStart, and `openGoogle` does the rest. */
  GoogleSignInButton: ComponentType<GoogleSignInButtonProps>;
  /** Web: leaves the page for Google's own. `onBack` runs where the browser shows this page again as it
   *  was left. Null on phones, whose Google button answers through onResult. */
  openGoogle: ((request: GoogleRedirect, onBack: () => void) => void) | null;
  /** Web: Google's answer, taken once, checked against what the sign-in was started with (null: nothing
   *  here started one). Null where the page was opened without an answer. Phones: null. */
  takeGoogleReturn(sent: GoogleRedirect | null): GoogleSignInResult | null;
  /** Forgets the provider's remembered account, so the next sign-in asks again. Never rejects. Called by session.endLocal(). */
  clearProviderState(): Promise<void>;
  /** Whether the page has to be loaded anew before it shows what a provider's script in it could read.
   *  False everywhere: no build puts one in a page. */
  leaveScripts(): boolean;
  /** Whether a provider's script is in the page. False everywhere. */
  hasScripts(): boolean;
}
