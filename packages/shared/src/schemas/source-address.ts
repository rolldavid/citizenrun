import { looksPersonal } from '../bundle/personal-data.ts';

/** A sign of an address, escaped once or more: `%40`, `%2540`. */
const ESCAPED_SIGN = /%(?:25)*([2-7][0-9a-f])/gi;

/**
 * The address of a source as an answer may carry it: null where it holds personal data, written
 * out or escaped (D-084, D-1140).
 */
export function sendableAddress(address: string | null): string | null {
  if (address === null) {
    return null;
  }
  const read = address.replace(ESCAPED_SIGN, (_, code: string) =>
    String.fromCharCode(Number.parseInt(code, 16)),
  );
  // A form writes a space as a plus sign.
  const texts = [address, read, read.replaceAll('+', ' ')];
  return texts.some((text) => looksPersonal(text)) ? null : address;
}
