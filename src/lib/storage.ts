import type { Box } from './preview';
import { defaultLayers } from './preview';
import type { Clip, Layer, LoadedProject, ProjectMeta, ProjectSummary, Settings, Word } from './types';
import { DEFAULT_WATERMARK_SETTINGS } from './watermark';

const SETTINGS_KEY = 'autoclip.settings.v1';
const INDEX_KEY = 'autoclip.projects.v1';
const metaKey = (id: string) => `autoclip.project.${id}`;
const wordsKey = (id: string) => `autoclip.words.${id}`;
const layoutKey = (videoId: string) => `autoclip.layout.${videoId}`;

export const DEFAULT_SETTINGS: Settings = {
  helperUrl: 'http://127.0.0.1:8765',
  provider: 'gemini',
  apiKeys: {},
  models: {},
  minSec: 30,
  maxSec: 90,
  maxClips: 8,
  instructions: '',
  padStart: 0.15,
  padEnd: 0.35,
  captionEnabled: true,
  captionStyle: 'viral',
  captionPosition: 'bottom',
  captionUppercase: true,
  watermark: { ...DEFAULT_WATERMARK_SETTINGS },
  aspectRatio: '9:16_blur',
  gamingFaceTop: false,
  audioBoost: true,
};

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Write, evicting the oldest projects when storage is full. */
function write(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      localStorage.setItem(key, raw);
      return;
    } catch {
      const index = listProjects();
      const victim = index.filter((p) => !key.endsWith(p.id)).pop();
      if (!victim) break;
      deleteProject(victim.id);
    }
  }
  throw new Error('Penyimpanan browser penuh. Hapus beberapa proyek lama.');
}

export function loadSettings(): Settings {
  const s = read<Partial<Settings>>(SETTINGS_KEY) ?? {};
  return { ...DEFAULT_SETTINGS, ...s, apiKeys: { ...s.apiKeys }, models: { ...s.models } };
}

export function saveSettings(s: Settings) {
  write(SETTINGS_KEY, s);
}

/** Most recently updated first. */
export function listProjects(): ProjectSummary[] {
  return (read<ProjectSummary[]>(INDEX_KEY) ?? []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function upsertIndex(meta: ProjectMeta, clipCount: number) {
  const index = listProjects().filter((p) => p.id !== meta.id);
  index.unshift({ id: meta.id, title: meta.video.title, videoId: meta.video.id, clipCount, updatedAt: meta.updatedAt });
  write(INDEX_KEY, index);
}

/** Words are large and rarely change, so they live under their own key. */
export function saveWords(id: string, words: Word[]) {
  write(wordsKey(id), words.map((w) => [w.s, w.e, w.t]));
}

export function saveProject(meta: ProjectMeta, clips: Clip[], compilation: string[] = []) {
  const updated = { ...meta, updatedAt: new Date().toISOString() };
  write(metaKey(meta.id), { meta: updated, clips, compilation });
  upsertIndex(updated, clips.length);
}

export function loadProject(id: string): LoadedProject | null {
  const data = read<{ meta: ProjectMeta; clips: Clip[]; compilation?: string[] }>(metaKey(id));
  const words = read<[number, number, string][]>(wordsKey(id));
  if (!data || !words) return null;
  return {
    meta: data.meta,
    clips: data.clips,
    compilation: data.compilation ?? [],
    words: words.map(([s, e, t]) => ({ s, e, t })),
  };
}

/** The multi-layer layout a user picked by hand for one video (gamer mode or the custom
 * layout). A webcam area can be left to face detection instead. */
export interface LayersLayout {
  layers: Layer[];
}

/** The old per-video layout stored before layers existed. */
interface LegacyGamingLayout {
  face: Box | null;
  game: Box | null;
}

function isLegacy(l: unknown): l is LegacyGamingLayout {
  return !!l && typeof l === 'object' && 'face' in l && 'game' in l;
}

function legacyToLayers(legacy: LegacyGamingLayout, faceTop: boolean): Layer[] {
  const [game, face] = defaultLayers(faceTop);
  if (legacy.game) game.crop = [...legacy.game];
  if (legacy.face) face.crop = [...legacy.face];
  return [game, face];
}

/** Layers read from storage, with anything malformed repaired so the editor can use them. */
function sanitizeLayers(raw: unknown, faceTop: boolean): Layer[] {
  if (!Array.isArray(raw)) return defaultLayers(faceTop);
  const ok = raw.filter(
    (x): x is Layer =>
      !!x && typeof x === 'object' && typeof x.id === 'string' && Array.isArray(x.slot) && x.slot.length === 4,
  );
  if (ok.length < 2) return defaultLayers(faceTop);
  for (const l of ok) {
    if (!(Array.isArray(l.crop) && l.crop.length === 4)) l.crop = null;
    l.slot = l.slot.map((v) => Math.min(Math.max(Number(v) || 0, 0), 1)) as [number, number, number, number];
    l.aspect = Number(l.aspect) > 0 ? l.aspect : 16 / 9;
  }
  return ok;
}

export function loadLayout(videoId: string, faceTop = false): LayersLayout {
  const raw = read<unknown>(layoutKey(videoId));
  if (isLegacy(raw)) {
    // One-time migration: the stored face/game boxes become the two default layers.
    saveLayout(videoId, { layers: legacyToLayers(raw, faceTop) });
    return loadLayout(videoId, faceTop);
  }
  const l = (raw as Partial<LayersLayout> | null)?.layers;
  return { layers: sanitizeLayers(l, faceTop) };
}

export function saveLayout(videoId: string, layout: LayersLayout) {
  const ls = layout.layers || [];
  const hasExtra = ls.length > 2;
  const hasCustom = ls.some((l) => l.crop && !(l.crop[0] === 0 && l.crop[1] === 0 && l.crop[2] === 1 && l.crop[3] === 1));
  if (!hasExtra && !hasCustom) localStorage.removeItem(layoutKey(videoId));
  else write(layoutKey(videoId), { layers: ls });
}

export function deleteProject(id: string) {
  localStorage.removeItem(metaKey(id));
  localStorage.removeItem(wordsKey(id));
  const index = (read<ProjectSummary[]>(INDEX_KEY) ?? []).filter((p) => p.id !== id);
  localStorage.setItem(INDEX_KEY, JSON.stringify(index));
}
