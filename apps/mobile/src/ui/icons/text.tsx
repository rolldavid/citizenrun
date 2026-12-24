import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const TextIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4 18l4.2-11h.6L13 18M5.6 14.2h5.8M20 18v-5.2a2.3 2.3 0 0 0-4.3-1.1M20 15.6a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
      filled: false,
    },
    props,
  );
