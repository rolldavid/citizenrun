import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const MapIcon: IconComponent = (props) =>
  drawIcon(
    {
      d: 'M9 5 4.500 6.700v12.300L9 17.300l6 1.700 4.500-1.700V5L15 6.700zM9 5v12.300M15 6.700V19',
      filled: false,
    },
    props,
  );
