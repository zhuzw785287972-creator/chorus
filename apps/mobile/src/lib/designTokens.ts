import { isChorus } from "./mobileBranding";
const card = isChorus ? 18 : 24;

export const MOBILE_SHAPE = {
  card,
  group: { ios: card, android: isChorus ? card : 28 },
  toast: 26,
  glass: 32,
} as const;

export const MOBILE_MOTION = {
  adjust: 120,
  enter: 200,
  exit: 150,
} as const;
