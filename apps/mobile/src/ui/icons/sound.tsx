import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const SoundIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M4.500 10h3L12 6.500v11L7.500 14h-3zM15.500 9.500a3.500 3.500 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
      filled: false,
    },
    props,
  );
