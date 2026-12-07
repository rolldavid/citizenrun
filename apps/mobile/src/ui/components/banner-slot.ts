import { createContext } from 'react';

/**
 * True where C-Screen draws the shell's banner. A banner anywhere else is a screen's own, and
 * draws nothing while the shell has one: a screen shows one banner, the shell's. Its own module, so
 * C-Screen carries the flag and not C-Banner (D-164).
 */
export const BannerSlotContext = createContext(false);
