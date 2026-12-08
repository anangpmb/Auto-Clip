import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadLayout, saveLayout } from './storage';
import type { Layer } from './types';

// A tiny localStorage stand-in, since the storage module touches it directly.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

beforeEach(() => store.clear());

describe('layout storage', () => {
  it('defaults to the two gamer layers when nothing is saved', () => {
    const { layers } = loadLayout('abc');
    expect(layers.length).toBe(2);
    expect(layers.map((l) => l.kind)).toEqual(['game', 'face']);
    expect(layers[0].slot).toEqual([0, 0, 1, 2 / 3]);
  });

  it('migrates the legacy face/game boxes into layers', () => {
    store.set(
      'autoclip.layout.abc',
      JSON.stringify({ face: [0.25, 0.1, 0.5, 0.5], game: [0.1, 0.2, 0.8, 0.8] }),
    );
    const { layers } = loadLayout('abc');
    expect(layers).toHaveLength(2);
    const face = layers.find((l) => l.kind === 'face')!;
    const game = layers.find((l) => l.kind === 'game')!;
    expect(face.crop).toEqual([0.25, 0.1, 0.5, 0.5]);
    expect(game.crop).toEqual([0.1, 0.2, 0.8, 0.8]);
  });

  it('round-trips a saved multi-layer layout', () => {
    const extra: Layer = {
      id: 'x1',
      kind: 'custom',
      label: 'Layer 3',
      crop: [0, 0, 0.5, 0.5],
      slot: [0.5, 0.5, 0.5, 0.5],
      aspect: 16 / 9,
    };
    const base = loadLayout('abc').layers;
    saveLayout('abc', { layers: [...base, extra] });
    const { layers } = loadLayout('abc');
    expect(layers).toHaveLength(3);
    expect(layers[2].id).toBe('x1');
  });

  it('removes the stored layout again when everything is back to automatic', () => {
    saveLayout('abc', { layers: loadLayout('abc').layers });
    expect(store.has('autoclip.layout.abc')).toBe(false);
  });
});

describe('default settings', () => {
  it('boosts audio by default', () => {
    expect(DEFAULT_SETTINGS.audioBoost).toBe(true);
  });
});
