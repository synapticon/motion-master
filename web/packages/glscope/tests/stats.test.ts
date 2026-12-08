import { describe, expect, it } from 'vitest';
import { DrawStats, formatStats, STATS_WINDOW_MS } from '../src/stats.ts';

describe('DrawStats', () => {
  it('reports nothing before the first draw', () => {
    expect(new DrawStats().summary(0)).toEqual({
      drawsPerSecond: 0,
      cpuMs: undefined,
      gpuMs: undefined,
    });
  });

  it('counts the draws of the last second and averages their times', () => {
    const stats = new DrawStats();
    stats.recordDraw(100, 1);
    stats.recordDraw(200, 3);
    stats.recordGpu(250, 4);
    expect(stats.summary(300)).toEqual({ drawsPerSecond: 2, cpuMs: 2, gpuMs: 4 });
  });

  it('drops a draw exactly one window old', () => {
    const stats = new DrawStats();
    stats.recordDraw(0, 1);
    stats.recordDraw(500, 2);
    expect(stats.summary(STATS_WINDOW_MS).drawsPerSecond).toBe(1);
    expect(stats.summary(STATS_WINDOW_MS + 500)).toEqual({
      drawsPerSecond: 0,
      cpuMs: undefined,
      gpuMs: undefined,
    });
  });

  it('forgets every draw on clear', () => {
    const stats = new DrawStats();
    stats.recordDraw(0, 1);
    stats.recordGpu(0, 1);
    stats.clear();
    expect(stats.summary(1).drawsPerSecond).toBe(0);
    expect(stats.summary(1).gpuMs).toBeUndefined();
  });
});

describe('formatStats', () => {
  it('writes the rate and both times with one decimal', () => {
    expect(formatStats({ drawsPerSecond: 60, cpuMs: 0.42, gpuMs: 3.06 }, 'en-US')).toBe(
      '60 draws/s · CPU 0.4 ms · GPU 3.1 ms',
    );
  });

  it('writes a missing time as a dash', () => {
    expect(formatStats({ drawsPerSecond: 0, cpuMs: undefined, gpuMs: undefined }, 'en-US')).toBe(
      '0 draws/s · CPU – · GPU –',
    );
  });

  it('follows the locale', () => {
    expect(formatStats({ drawsPerSecond: 1200, cpuMs: 1.25, gpuMs: undefined }, 'de-DE')).toBe(
      '1.200 draws/s · CPU 1,3 ms · GPU –',
    );
  });
});
