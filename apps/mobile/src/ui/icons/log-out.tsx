import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const LogOutIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M14 4.500h3.500a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H14M10.500 8 6.500 12l4 4M6.500 12h9',
      filled: false,
    },
    props,
  );
