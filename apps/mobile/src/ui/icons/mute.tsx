import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const MuteIcon: IconComponent = (props) =>
  drawIcon(
    { d: 'M4.500 10h3L12 6.500v11L7.500 14h-3zM16 9.500l4 5M20 9.500l-4 5', filled: false },
    props,
  );
