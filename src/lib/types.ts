import type { WatermarkSettings } from './watermark';

export type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter';

/** One spoken word with its start/end time in seconds. */
export interface Word {
  s: number;
  e: number;
  t: string;
}

/** A sentence-like run of words. Used for AI selection and for snapping. */
export interface Unit {
  id: number;
  w0: number;
  w1: number;
  s: number;
  e: number;
  text: string;
}

export interface Clip {
  id: string;
  title: string;
  reason: string;
  score: number;
  /** Editable hook text used when generating a thumbnail. */
  thumbnailHook?: string;
  /** Inclusive word range currently used for the clip. */
  w0: number;
  w1: number;
  /** Word range suggested by the AI (for "reset"); null for manual clips. */
  aiW0: number | null;
  aiW1: number | null;
  /**
   * Free-form cut points in seconds for a *word-based* clip, overriding the word-derived
   * bounds so a timeline handle can be dragged to any instant (not snapped to a word).
   * When absent the bounds come from w0/w1. Captions still use w0/w1.
   */
  tlo?: number;
  thi?: number;
  /**
   * Absolute cut points in seconds for a clip with *no transcript*. When present the clip
   * is defined by time alone and edited with a dual-range slider; w0/w1 are ignored.
   * Captions are unavailable for such clips.
   */
  t0?: number;
  t1?: number;
}

export interface VideoInfo {
  id: string;
  title: string;
  channel: string;
  duration: number;
  thumbnail: string;
  url: string;
  language: string | null;
}

export interface Track {
  key: string;
  lang: string;
  kind: 'manual' | 'auto';
  name: string;
}

export type WordTiming = 'exact' | 'estimated';

export interface ProjectMeta {
  id: string;
  video: VideoInfo;
  tracks: Track[];
  track: string;
  wordTiming: WordTiming;
  createdAt: string;
  updatedAt: string;
}

export interface LoadedProject {
  meta: ProjectMeta;
  words: Word[];
  clips: Clip[];
  /** Ids of the clips joined into the highlight compilation, in play order. */
  compilation?: string[];
}

export interface ProjectSummary {
  id: string;
  title: string;
  videoId: string;
  clipCount: number;
  updatedAt: string;
}

export interface Settings {
  helperUrl: string;
  provider: ProviderId;
  apiKeys: Partial<Record<ProviderId, string>>;
  models: Partial<Record<ProviderId, string>>;
  minSec: number;
  maxSec: number;
  maxClips: number;
  instructions: string;
  padStart: number;
  padEnd: number;
  captionEnabled: boolean;
  captionStyle: 'viral' | 'box' | 'classic' | 'neon';
  captionPosition: 'bottom' | 'center' | 'top';
  captionUppercase: boolean;
  /** Source-channel watermark preferences; the text itself comes from each video. */
  watermark: WatermarkSettings;
  aspectRatio: '16:9' | '9:16_blur' | '9:16_crop' | '9:16_gaming' | '9:16_custom';
  /** Gamer mode: the webcam above the gameplay instead of below it. */
  gamingFaceTop: boolean;
  /** Boost the exported audio by +15 dB (applied by the helper when rendering). */
  audioBoost: boolean;
}

/**
 * One region of the source video placed into a slot of the output frame.
 * A multi-layer layout (gamer mode or the custom 9:16 layout) is just a list of these.
 * Both `crop` and `slot` are [x, y, width, height] as shares of their frame.
 */
export interface Layer {
  id: string;
  /** 'face' areas may be picked by face detection instead of by hand. */
  kind: 'game' | 'face' | 'custom';
  label: string;
  /** The region of the source video. null means automatic: face detection for a face area,
   * otherwise the whole frame centred. */
  crop: [number, number, number, number] | null;
  /** Where the cropped picture lands in the 1080x1920 output frame. */
  slot: [number, number, number, number];
  /** Width / height of the target slot, so the crop keeps its shape (like the fixed slots today). */
  aspect: number;
}
