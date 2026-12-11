import { FORMAT_ORDER } from '../formats/registry.ts';
import { LIMITS } from '../io/limits.ts';
import type { OutputSettings } from './types.ts';

const FORMATS = ['auto', ...FORMAT_ORDER] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isOneOf<T extends string | number>(value: unknown, options: readonly T[]): value is T {
  return options.some((option) => option === value);
}

export function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function isDimension(value: unknown): value is number {
  return inRange(value, 1, LIMITS.maxOutputSide) && Number.isInteger(value);
}

export function readOutputSettings(value: unknown): OutputSettings | null {
  if (!isRecord(value)) return null;
  const { target, customWidth, customHeight, fit, background, colorMode, autoTone, brightness, contrast, invert, levels, dither, format, jpegQuality } = value;
  if (
    !isOneOf(target, ['device', 'original', 'custom'] as const)
    || !isDimension(customWidth) || !isDimension(customHeight)
    || !isOneOf(fit, ['fit', 'fill', 'stretch'] as const)
    || typeof background !== 'string' || !/^#[\da-f]{6}$/i.test(background)
    || !isOneOf(colorMode, ['auto', 'grayscale', 'color'] as const)
    || typeof autoTone !== 'boolean' || typeof invert !== 'boolean'
    || !inRange(brightness, -100, 100) || !Number.isInteger(brightness)
    || !inRange(contrast, -100, 100) || !Number.isInteger(contrast)
    || !isOneOf(levels, [256, 16, 4, 2] as const)
    || !isOneOf(dither, ['none', 'floyd-steinberg', 'atkinson'] as const)
    || !isOneOf(format, FORMATS) || !inRange(jpegQuality, 0.5, 1)
  ) return null;
  return { target, customWidth, customHeight, fit, background, colorMode, autoTone, brightness, contrast, invert, levels, dither, format, jpegQuality };
}
