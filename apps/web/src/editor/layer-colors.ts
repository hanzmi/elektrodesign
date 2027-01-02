import type { HiddenLayer } from '@ed/electrical';

/** Barvy rozvodů ve 3D a v předaném modelu. */
export const LAYER_COLORS: Record<HiddenLayer, string> = {
  sewage: '#8a5a2b',
  radon: '#b04ac0',
  water: '#1f78d1',
  heating: '#d1452b',
  ventilation: '#4fa3a5',
  gas: '#d9b400',
  earthing: '#3c8f3c',
  conduit: '#7a7f87',
  cable: '#df490b',
  lowVoltage: '#5b62d6',
  rebar: '#4b5563',
};
