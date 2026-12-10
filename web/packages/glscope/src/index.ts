// glscope draws time-series data with WebGL2: many traces, live or recorded, with zoom, a hover
// readout and two measurement cursors. The package knows columns, traces, scales and lanes, and
// nothing about where the data comes from.
export { Glscope } from './glscope.ts';
export type {
  GlscopeCursorPlace,
  GlscopeCursors,
  GlscopeDataInfo,
  GlscopeHover,
  GlscopeJoins,
  GlscopeLayout,
  GlscopeLimit,
  GlscopeMemory,
  GlscopeOptions,
  GlscopeScale,
  GlscopeTrace,
} from './glscope.ts';
export type { GlscopeLimitGroups } from './limits.ts';
export { estimateMemory } from './memory.ts';
export type { GlscopeMemorySettings } from './memory.ts';
export type { GlscopeRow } from './rows.ts';
export { DEFAULT_KEYS } from './keys.ts';
export type { GlscopeAction, GlscopeKeys } from './keys.ts';
export { darkTheme, lightTheme } from './theme.ts';
export type { GlscopeTheme } from './theme.ts';
export { fullTickFormat, siTickFormat } from './format.ts';
export type { TickFormat, ValueFormat } from './format.ts';
export type { Ticks } from './ticks.ts';
