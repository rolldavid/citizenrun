import type { ArtRoles } from '../colors.ts';

// CARD-hello: the hello card's literal test strings and the one drawing it shows.

/** The roles a shape of the drawing can take. */
export type HelloRole = Exclude<keyof ArtRoles, 'body'>;

export type HelloShape =
  | { kind: 'rect'; x: number; y: number; width: number; height: number; role: HelloRole }
  | { kind: 'circle'; cx: number; cy: number; r: number; role: HelloRole }
  | { kind: 'path'; d: string; role: HelloRole };

export const HELLO_TEXT = {
  eyebrow: 'SPIKE 7 · FOUR FACES',
  title: 'Treasurer',
  bigNumber: '14',
  caption: 'days to file, regular face',
  sticker: 'OPEN SEAT',
  fact: 'Alder',
  paragraph: ['Three lines broken', 'by hand, each on its', 'own baseline.'],
} as const;

/** The day count the ring shows, of the thirty a full ring stands for. */
export const HELLO_RING = { days: 12, of: 30 } as const;

/** The County Treasurer drawing on the 96-unit grid, whole: a safe on two feet, its spot 7 by 23. */
export const HELLO_TREASURER: { shapes: readonly HelloShape[] } = {
  shapes: [
    {
      kind: 'path',
      d: 'M24 12H72A12 12 0 0 1 84 24V66A12 12 0 0 1 72 78H24A12 12 0 0 1 12 66V24A12 12 0 0 1 24 12ZM22 78H34V84A4 4 0 0 1 30 88H26A4 4 0 0 1 22 84V78ZM62 78H74V84A4 4 0 0 1 70 88H66A4 4 0 0 1 62 84V78Z',
      role: 'ink',
    },
    {
      kind: 'path',
      d: 'M27 20H69A7 7 0 0 1 76 27V63A7 7 0 0 1 69 70H27A7 7 0 0 1 20 63V27A7 7 0 0 1 27 20Z',
      role: 'tone',
    },
    { kind: 'circle', cx: 41, cy: 45, r: 13, role: 'paper' },
    { kind: 'circle', cx: 41, cy: 45, r: 8.5, role: 'ink' },
    { kind: 'circle', cx: 41, cy: 45, r: 3, role: 'paper' },
    {
      kind: 'path',
      d: 'M65 31H65A6 6 0 0 1 71 37V53A6 6 0 0 1 65 59H65A6 6 0 0 1 59 53V37A6 6 0 0 1 65 31Z',
      role: 'paper',
    },
    {
      kind: 'path',
      d: 'M65 33.5H65A3.5 3.5 0 0 1 68.5 37V53A3.5 3.5 0 0 1 65 56.5H65A3.5 3.5 0 0 1 61.5 53V37A3.5 3.5 0 0 1 65 33.5Z',
      role: 'spot',
    },
  ],
};
