export { MOTE } from './definition';
export { MoteBody, unitPx, needlePoint, TUNER_TICKS, GAIT_STYLES, type GaitStyle } from './embodiment/body';
export { renderMote, drawPlan, DEFAULT_PALETTE } from './embodiment/render-canvas';
export { hitPlan, planBounds, HIT_MIN_ALPHA } from './embodiment/hit';
export { planMote, tunerColor, LENS_EINSTEIN, type LensDraw, type MotePlan } from './embodiment/render-plan';
export { MoteGlRenderer, type GlTransform } from './embodiment/render-webgl';
export * from './tuning';
export * from './presets';
export { MOTE_SPATIAL } from './spatial';
