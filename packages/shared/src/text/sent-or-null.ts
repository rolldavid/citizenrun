/**
 * A field as it was sent, or null. An answer from a server that does not send the field yet, and an
 * answer kept from before it, say nothing about it: that is null, never a value (D-1111).
 */
export function sentOrNull<T>(value: T | null | undefined): T | null {
  return value ?? null;
}
