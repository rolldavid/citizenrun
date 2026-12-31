// Signing in with a passkey (D-1231).

/** Days a removed passkey stays, to open what was sealed to it; it signs in nowhere. */
export const REMOVED_PASSKEY_KEEP_DAYS = 30;

/** How long a challenge for a passkey can be answered. */
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** How long the touch of a passkey counts in its session. */
export const PASSKEY_PROOF_MS = 5 * 60 * 1000;

/** The most passkeys an account signs in with. */
export const PASSKEYS_MAX = 10;

/** The algorithms a passkey may use, the one asked for first in front: ES256, RS256. */
export const PASSKEY_ALGORITHMS = [-7, -257] as const;

/** The names of the password managers, by the number they give themselves (AAGUID). */
export const PASSKEY_MANAGERS: Readonly<Record<string, string>> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple Passwords',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple Passwords',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
  '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
};
