import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const TurnRightIcon: IconComponent = (props) =>
  drawIcon({ d: 'M18.5 12a6.5 6.5 0 1 1-2-4.7M17 3.5v4h-4', filled: false }, props);
