import { links } from '@/platform/links';

/**
 * Whether the person points with a mouse or a trackpad, which is where a real keyboard is. A touch
 * screen says no at any size: there a field that takes the focus by itself brings a keyboard up over
 * the page, and that keyboard's key only puts it away.
 */
export function hasFinePointer(): boolean {
  return links.hasFinePointer();
}
