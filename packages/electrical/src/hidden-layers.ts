/** Vrstvy skrytých rozvodů; zvlášť, aby je mohlo číst i schéma nástroje. */
export const HIDDEN_LAYERS = [
  'sewage',
  'radon',
  'water',
  'heating',
  'ventilation',
  'gas',
  'earthing',
  'conduit',
  'cable',
  'lowVoltage',
  'rebar',
] as const;
export type HiddenLayer = (typeof HIDDEN_LAYERS)[number];
