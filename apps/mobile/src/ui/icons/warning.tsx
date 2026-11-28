import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const WarningIcon: IconComponent = (props) =>
  drawIcon({ d: 'M12 4.500 20.500 19h-17zM12 10v4.500M12 16.800v.010', filled: false }, props);
