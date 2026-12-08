<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from './ui/Icon.svelte';
  import { MAX_LAYERS, MIN_LAYERS, type Box } from '../lib/preview';
  import type { Layer } from '../lib/types';

  interface Props {
    /** The preview's video; its current frame is the picture to draw the areas on. */
    video: HTMLVideoElement;
    srcW: number;
    srcH: number;
    /** The layers being edited, in draw order (bottom to top). */
    layers: Layer[];
    onchange: (layer: Layer) => void;
    onadd: () => void;
    onremove: (id: string) => void;
    onmove?: (id: string, dir: -1 | 1) => void;
    onreset: () => void;
    ondone: () => void;
  }
  let { video, srcW, srcH, layers, onchange, onadd, onremove, onmove, onreset, ondone }: Props = $props();

  let frameEl: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let fw = $state(0);
  let fh = $state(0);

  /** The crop a layer currently uses for drawing; automatic layers show the whole frame. */
  const cropOf = (l: Layer): Box => l.crop ?? [0, 0, 1, 1];
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

  function draw() {
    const ctx = canvas?.getContext('2d');
    if (!ctx || video.readyState < 2) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(fw * dpr));
    canvas.height = Math.max(1, Math.round(fh * dpr));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  }

  onMount(() => {
    video.pause();
    const redraw = () => draw();
    video.addEventListener('seeked', redraw);
    video.addEventListener('loadeddata', redraw);
    return () => {
      video.removeEventListener('seeked', redraw);
      video.removeEventListener('loadeddata', redraw);
    };
  });

  $effect(() => {
    void fw;
    void fh;
    draw();
  });

  /** Grow or shrink a crop from its top-left corner, keeping its shape and staying in the frame. */
  function resized(start: Box, aspect: number, h: number): Box {
    const maxH = Math.min(1 - start[1], ((1 - start[0]) * srcW) / (aspect * srcH));
    const nh = clamp(h, 0.08, Math.max(0.08, maxH));
    return [start[0], start[1], (nh * aspect * srcH) / srcW, nh];
  }

  /** Grow or shrink a crop around its centre, keeping shape and inside the source. */
  function resizedCenter(b: Box, aspect: number, h: number): Box {
    const cx = b[0] + b[2] / 2;
    const cy = b[1] + b[3] / 2;
    const nh = clamp(h, 0.08, 1);
    let w = (nh * aspect * srcH) / srcW;
    if (w > 1) w = 1;
    const hh = (w * srcW) / (aspect * srcH);
    return [clamp(cx - w / 2, 0, 1 - w), clamp(cy - hh / 2, 0, 1 - hh), w, hh];
  }

  function drag(e: PointerEvent, l: Layer, mode: 'move' | 'resize') {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const start = cropOf(l);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / fw;
      const dy = (ev.clientY - y0) / fh;
      if (mode === 'move') {
        onchange({ ...l, crop: [clamp(start[0] + dx, 0, 1 - start[2]), clamp(start[1] + dy, 0, 1 - start[3]), start[2], start[3]] });
      } else {
        const fromX = ((start[2] + dx) * srcW) / (l.aspect * srcH);
        onchange({ ...l, crop: resized(start, l.aspect, Math.max(fromX, start[3] + dy)) });
      }
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  function key(e: KeyboardEvent, l: Layer) {
    const b = cropOf(l);
    const step = e.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      const [dx, dy] = moves[e.key];
      onchange({ ...l, crop: [clamp(b[0] + dx, 0, 1 - b[2]), clamp(b[1] + dy, 0, 1 - b[3]), b[2], b[3]] });
    } else if (e.key === '+' || e.key === '=') {
      onchange({ ...l, crop: resizedCenter(b, l.aspect, b[3] * 1.05) });
    } else if (e.key === '-' || e.key === '_') {
      onchange({ ...l, crop: resizedCenter(b, l.aspect, b[3] / 1.05) });
    } else return;
    e.preventDefault();
  }

  const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
  const canRemove = $derived(layers.length > MIN_LAYERS);
</script>

<div class="editor">
  <div class="ed-head">
    <span class="ed-title"><Icon name="crop" size={14} /> Atur area layer ({layers.length}/{MAX_LAYERS})</span>
    <span class="ed-hint">Seret kotak pada video untuk memilih area tiap layer</span>
  </div>
  <div class="ed-frame" style:aspect-ratio="{srcW} / {srcH}" bind:this={frameEl} bind:clientWidth={fw} bind:clientHeight={fh}>
    <canvas bind:this={canvas} aria-hidden="true"></canvas>
    {#each layers as l, i (l.id)}
      {@const b = cropOf(l)}
      {@const tone = i % 3 === 0 ? '' : i % 3 === 1 ? 'sec' : 'ter'}
      <div
        class="area {tone}"
        style:left={pct(b[0])}
        style:top={pct(b[1])}
        style:width={pct(b[2])}
        style:height={pct(b[3])}
        role="slider"
        tabindex="0"
        aria-label="Area {l.label}. Panah untuk menggeser, plus atau minus untuk ukuran."
        aria-valuetext="{(Math.round(b[0] * 100))}% dari kiri, {Math.round(b[1] * 100)}% dari atas, tinggi {Math.round(b[3] * 100)}%"
        aria-valuenow={Math.round(b[3] * 100)}
        onpointerdown={(e) => drag(e, l, 'move')}
        onkeydown={(e) => key(e, l)}
      >
        <span class="tag">{l.label}{l.crop ? '' : ' · otomatis'}</span>
        <span class="grip" aria-hidden="true" onpointerdown={(e) => drag(e, l, 'resize')}></span>
      </div>
    {/each}
  </div>
  <div class="ed-list">
    {#each layers as l, i (l.id)}
      <div class="row">
        <button class="row-move" onclick={() => onmove?.(l.id, -1)} disabled={i === 0} aria-label="Naikkan {l.label}">
          <Icon name="arrow-up" size={14} />
        </button>
        <button class="row-move" onclick={() => onmove?.(l.id, 1)} disabled={i === layers.length - 1} aria-label="Turunkan {l.label}">
          <Icon name="arrow-down" size={14} />
        </button>
        <span class="row-label">{l.label}{l.crop ? '' : ' · otomatis'}</span>
        <button class="row-del" onclick={() => onremove(l.id)} disabled={!canRemove} aria-label="Hapus {l.label}">
          <Icon name="trash" size={14} />
        </button>
      </div>
    {/each}
    <button class="small add" onclick={onadd} disabled={layers.length >= MAX_LAYERS}>
      <Icon name="plus" size={14} /> Tambah layer
    </button>
  </div>
  <div class="ed-foot">
    <button class="small" onclick={onreset} disabled={!layers.some((l) => l.crop)}>
      <Icon name="reset" size={14} /> Kembali ke otomatis
    </button>
    <button class="small primary" onclick={ondone}><Icon name="check" size={14} /> Selesai</button>
  </div>
</div>

<style>
  .editor {
    display: grid;
    gap: 10px;
    width: 100%;
  }
  .ed-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 4px 12px;
  }
  .ed-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
  }
  .ed-hint {
    font-size: 12px;
    color: var(--muted);
  }
  .ed-frame {
    position: relative;
    width: 100%;
    overflow: hidden;
    border-radius: var(--radius-md);
    background: #000;
    touch-action: none;
    user-select: none;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .area {
    position: absolute;
    border: 2px solid var(--accent);
    border-radius: 6px;
    background: rgba(249, 115, 22, 0.14);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35), 0 0 22px -6px rgba(249, 115, 22, 0.6);
    cursor: move;
    touch-action: none;
  }
  .area.sec {
    border-color: #fff;
    background: rgba(255, 255, 255, 0.1);
  }
  .area.ter {
    border-color: #fbbf24;
    background: rgba(251, 191, 36, 0.12);
  }
  .area:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
  .tag {
    position: absolute;
    top: 4px;
    left: 4px;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--accent);
    color: #fff;
    font-size: 11px;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
  }
  .area.sec .tag {
    background: #fff;
    color: #111;
  }
  .area.ter .tag {
    background: #fbbf24;
    color: #111;
  }
  .grip {
    position: absolute;
    right: -8px;
    bottom: -8px;
    width: 22px;
    height: 22px;
    cursor: nwse-resize;
  }
  .grip::after {
    content: '';
    position: absolute;
    right: 6px;
    bottom: 6px;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--accent);
    box-shadow: 0 0 0 2px #000;
  }
  .area.sec .grip::after {
    background: #fff;
  }
  .area.ter .grip::after {
    background: #fbbf24;
  }
  .ed-list {
    display: grid;
    gap: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: var(--radius-sm);
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border);
  }
  .row-move,
  .row-del {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
  }
  .row-move:hover:not(:disabled),
  .row-del:hover:not(:disabled) {
    background: var(--raised);
    color: var(--text);
  }
  .row-move:disabled,
  .row-del:disabled {
    opacity: 0.35;
  }
  .row-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
    font-weight: 500;
  }
  button.add {
    justify-self: start;
  }
  .ed-foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
