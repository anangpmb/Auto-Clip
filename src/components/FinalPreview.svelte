<script lang="ts">
  import AreaEditor from './AreaEditor.svelte';
  import CaptionOverlay from './CaptionOverlay.svelte';
  import SourceWatermark from './SourceWatermark.svelte';
  import Icon from './ui/Icon.svelte';
  import type { AspectRatio, CaptionCue, CaptionPosition, CaptionStyle } from '../lib/captions';
  import type { WatermarkPayload } from '../lib/watermark';
  import { sceneIndexAt, sceneStarts } from '../lib/compilation';
  import { checkPreviewStatus, previewVideoUrl, startPreview, type PreviewStatus } from '../lib/helper';
  import {
    centerCropX,
    cropXAt,
    fitBox,
    FULL_FRAME,
    gamingCaptionArea,
    layoutFor,
    MAX_LAYERS,
    MIN_LAYERS,
    type Box,
  } from '../lib/preview';
  import type { Layer } from '../lib/types';
  import { fmtTime } from '../lib/transcript';

  interface Props {
    helperUrl: string;
    videoUrl: string;
    /** What plays, in seconds of the source video: one clip, or a compilation's scenes in order. */
    scenes: { start: number; end: number; title?: string }[];
    /** Captions timed from the start of the final video: the same cues the export burns in. */
    cues: CaptionCue[];
    /** Source-channel watermark, shown in the frame exactly where the export burns it. */
    watermark?: WatermarkPayload | null;
    aspect: AspectRatio;
    captionEnabled: boolean;
    captionStyle: CaptionStyle;
    captionPosition: CaptionPosition;
    /** The helper's id for this preview; the export reuses its face path. */
    previewId?: string;
    /** The multi-layer layout for gamer/custom previews, edited with "Atur area". */
    layers?: Layer[];
    /** Gamer mode: the webcam the helper found, so an automatic face layer uses the same one. */
    detectedFace?: Box | null;
  }
  let {
    helperUrl,
    videoUrl,
    scenes,
    cues,
    watermark = null,
    aspect,
    captionEnabled,
    captionStyle,
    captionPosition,
    previewId = $bindable(''),
    layers = $bindable([] as Layer[]),
    detectedFace = $bindable(null),
  }: Props = $props();

  let status = $state<PreviewStatus | null>(null);
  let error = $state('');
  let attempt = $state(0);
  let elapsed = $state(0);

  let video = $state<HTMLVideoElement | null>(null);
  let backdrop = $state<HTMLCanvasElement | null>(null);
  let frameH = $state(0);
  let frameW = $state(0);
  let time = $state(0);
  let playing = $state(false);
  /** The big play button shows until the first play and after the end, so it never hides a caption mid-clip. */
  let started = $state(false);
  let mediaDuration = $state(0);
  let editing = $state(false);

  const ready = $derived(status?.status === 'ready');
  const src = $derived(ready && previewId ? `${previewVideoUrl(helperUrl, previewId)}#t=0.001` : '');
  const srcW = $derived(status?.width || 16);
  const srcH = $derived(status?.height || 9);
  const vertical = $derived(aspect !== '16:9');
  const layout = $derived(layoutFor(aspect, status?.width, status?.height));
  const crop = $derived(status?.crop ?? null);
  const starts = $derived(sceneStarts(scenes));
  const many = $derived(scenes.length > 1);
  const total = $derived(mediaDuration || status?.duration || starts[starts.length - 1]);
  const sceneNow = $derived(sceneIndexAt(starts, time));
  /** Cut points, so only a real change of scenes asks the helper for a new preview. */
  const sceneKey = $derived(JSON.stringify(scenes.map((s) => [+s.start.toFixed(2), +s.end.toFixed(2)])));
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Multi-layer layouts (gamer mode, custom): each layer crops a region of the source into
  // a slot. An automatic face layer uses the webcam the helper found.
  const layered = $derived(layout === 'gaming' || layout === 'custom');
  $effect(() => {
    detectedFace = status?.facecam?.box ?? null;
  });

  /** One layer's video placings: the source is scaled so its `crop` fills the layer's slot. */
  function layerView(l: Layer) {
    const crop = l.crop ?? (l.kind === 'face' ? detectedFace ?? FULL_FRAME : FULL_FRAME);
    const slot = l.slot;
    const paneW = frameW * slot[2];
    const paneH = frameH * slot[3];
    const w = paneW / (crop[2] || 1);
    const h = paneH / (crop[3] || 1);
    return { w, h, x: slot[0] * frameW - crop[0] * w, y: slot[1] * frameH - crop[1] * h };
  }

  const note = $derived.by(() => {
    if (!ready) return null;
    const scan = status?.crop_state;
    if (aspect === '9:16_gaming' || aspect === '9:16_custom') {
      if (scan === 'pending' || scan === 'running')
        return { busy: true, text: `Mencari kamera wajah… ${status?.crop_progress ?? 0}%.` };
      const faceLayer = layers.find((l) => l.kind === 'face');
      if (faceLayer?.crop) return { busy: false, text: 'Area kamera diatur manual.' };
      if (detectedFace) return { busy: false, text: 'Kamera wajah ditemukan otomatis. Geser lewat "Atur area" kalau kurang pas.' };
      if (scan === 'unavailable') return { busy: false, text: 'Deteksi wajah belum terpasang di helper. Atur area kamera secara manual.' };
      return { busy: false, text: 'Kamera wajah tidak terdeteksi. Atur area kamera secara manual.' };
    }
    if (aspect !== '9:16_crop') return null;
    switch (scan) {
      case 'pending':
      case 'running':
        return { busy: true, text: `Mendeteksi wajah… ${status?.crop_progress ?? 0}%. Sementara ini potongan tengah.` };
      case 'done':
        return status?.crop?.faces
          ? { busy: false, text: 'Kamera mengikuti wajah, persis seperti hasil ekspor.' }
          : { busy: false, text: 'Tidak ada wajah terdeteksi, jadi dipakai potongan tengah.' };
      case 'none':
        return { busy: false, text: 'Video sumber sudah vertikal, jadi dipakai latar blur.' };
      case 'unavailable':
        return { busy: false, text: 'Deteksi wajah belum terpasang di helper, jadi dipakai potongan tengah.' };
      case 'error':
        return { busy: false, text: 'Deteksi wajah gagal di pratinjau; ekspor akan mencobanya lagi.' };
    }
    return null;
  });

  // Ask the helper for a light copy of the clip, then poll until the video and the face scan are in.
  let lastKey = '';
  $effect(() => {
    const base = helperUrl;
    const key = sceneKey;
    const spans = JSON.parse(key) as [number, number][];
    const params =
      spans.length === 1
        ? { url: videoUrl, start: spans[0][0], end: spans[0][1] }
        : { url: videoUrl, segments: spans.map(([start, end]) => ({ start, end })) };
    void attempt;
    // Reordering scenes is often a few clicks in a row; ask once they settle.
    const delay = lastKey && lastKey !== key ? 500 : 0;
    lastKey = key;
    let stopped = false;
    let timer = 0;
    status = null;
    error = '';
    previewId = '';
    editing = false;
    elapsed = 0;
    const began = Date.now();
    const clock = window.setInterval(() => (elapsed = Math.round((Date.now() - began) / 1000)), 1000);
    const fail = (e: unknown) => {
      if (stopped) return;
      error = e instanceof Error ? e.message : String(e);
      clearInterval(clock);
    };
    const poll = async (id: string) => {
      try {
        const s = await checkPreviewStatus(base, id);
        if (stopped) return;
        status = s;
        if (s.status === 'error') return fail(new Error(s.error || 'Pratinjau gagal disiapkan.'));
        if (s.status === 'ready') clearInterval(clock);
        const settled = s.status === 'ready' && s.crop_state !== 'pending' && s.crop_state !== 'running';
        if (!settled) timer = window.setTimeout(() => poll(id), s.status === 'ready' ? 600 : 1000);
      } catch (e) {
        fail(e);
      }
    };
    const ask = window.setTimeout(
      () =>
        startPreview(base, params).then((id) => {
          if (stopped) return;
          previewId = id;
          poll(id);
        }, fail),
      delay,
    );
    return () => {
      stopped = true;
      clearTimeout(ask);
      clearTimeout(timer);
      clearInterval(clock);
    };
  });

  /** Lays out one frame the way the export renders it. */
  function paint(t: number) {
    const v = video;
    if (!v) return;
    time = t;
    if (layout === 'crop') {
      // The 9:16 window slides along the face path; the video is as tall as the frame.
      const x = crop?.keys.length ? cropXAt(crop.keys, t) : centerCropX(srcW, srcH);
      v.style.transform = `translate3d(${((-x * frameH * srcW) / srcH).toFixed(2)}px, 0, 0)`;
    } else if (layered) {
      // The video is positioned per layer; the draw functions move it for each layer's crop.
      v.style.transform = 'translate3d(0, 0, 0)';
    } else {
      v.style.transform = '';
    }
    if (v.readyState < 2) return;
    if (layout === 'blur' && backdrop) drawBackdrop(v, backdrop);
    if (layered) drawLayers(v);
  }

  /** The source scaled to cover the frame, as ffmpeg does before blurring it; CSS adds the blur. */
  function drawBackdrop(v: HTMLVideoElement, c: HTMLCanvasElement) {
    const ctx = c.getContext('2d');
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!ctx || !vw || !vh) return;
    const scale = Math.max(c.width / vw, c.height / vh);
    const sw = c.width / scale;
    const sh = c.height / scale;
    ctx.drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, c.width, c.height);
  }

  /** Redraw every layer's slot from the video's current frame, the way the export frames it.
   * A custom layer keeps its own crop ratio and is letterboxed (contain); game/face fill
   * their slot (cover). */
  function drawLayers(v: HTMLVideoElement) {
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    if (!vw || !vh) return;
    for (const l of layers) {
      const c = layerPanes.get(l.id);
      if (!c) continue;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const cw = Math.max(1, Math.round(frameW * l.slot[2] * dpr));
      const ch = Math.max(1, Math.round(frameH * l.slot[3] * dpr));
      if (c.width !== cw || c.height !== ch) [c.width, c.height] = [cw, ch];
      const ctx = c.getContext('2d');
      if (!ctx) continue;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, cw, ch);
      const crop = l.crop ?? (l.kind === 'face' ? detectedFace ?? FULL_FRAME : FULL_FRAME);
      const [x, y, w, h] = crop;
      const cropW = w * vw;
      const cropH = h * vh;
      // contain: keep the picture's own aspect inside the slot (no distortion)
      const scale = Math.min(cw / cropW, ch / cropH);
      const dw = cropW * scale;
      const dh = cropH * scale;
      ctx.drawImage(v, x * vw, y * vh, cropW, cropH, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    }
  }

  const layerPanes = new Map<string, HTMLCanvasElement>();
  /** Registers a layer's preview canvas; keeps the map in sync when a layer id changes. */
  function paneAction(node: HTMLCanvasElement, l: Layer) {
    layerPanes.set(l.id, node);
    return {
      update: (nl: Layer) => {
        if (nl.id !== l.id) {
          layerPanes.delete(l.id);
          layerPanes.set(nl.id, node);
        }
      },
      destroy: () => layerPanes.delete(l.id),
    };
  }
  // Repaint when the layout, the face path, the layers or the frame size change, also while paused.
  $effect(() => {
    void layers;
    void detectedFace;
    if (video) paint(video.currentTime);
  });

  // While playing, repaint for every video frame so the crop moves exactly with the picture.
  let loopId = 0;
  function startLoop() {
    const id = ++loopId;
    const v = video;
    if (!v) return;
    const next = () => {
      if (id !== loopId || v.paused || v.ended) return;
      if (typeof v.requestVideoFrameCallback === 'function') {
        v.requestVideoFrameCallback(() => {
          if (id !== loopId) return;
          paint(v.currentTime);
          next();
        });
      } else {
        requestAnimationFrame(() => {
          if (id !== loopId) return;
          paint(v.currentTime);
          next();
        });
      }
    };
    next();
  }

  function toggle() {
    const v = video;
    if (!v) return;
    if (v.paused || v.ended) {
      editing = false;
      if (v.ended || v.currentTime >= total - 0.05) v.currentTime = 0;
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }

  function seek(t: number) {
    const v = video;
    if (!v) return;
    v.currentTime = t;
    paint(t);
  }
  /** The webcam slot on top means the gameplay area is the lower two thirds. */
  function faceTopOf(ls: Layer[]) {
    const face = ls.find((l) => l.kind === 'face');
    return face ? face.slot[1] < 0.5 : false;
  }

  const pct = (v: number) => `${(v * 100).toFixed(3)}%`;

  // Editing the layers.
  function editLayer(l: Layer) {
    const i = layers.findIndex((x) => x.id === l.id);
    if (i >= 0) layers[i] = l;
    layers = [...layers];
  }
  function addLayer() {
    if (layers.length >= MAX_LAYERS) return;
    const id = `layer-${Date.now().toString(36)}`;
    const n = layers.length + 1;
    const cols = Math.ceil(n / 2);
    const rows = Math.ceil(n / cols);
    const i = layers.length;
    const cw = 1 / cols;
    const ch = 1 / rows;
    layers = [
      ...layers,
      {
        id,
        kind: 'custom',
        label: `Layer ${n}`,
        crop: [0, 0, 1, 1],
        slot: [(i % cols) * cw, Math.floor(i / cols) * ch, cw, ch],
        aspect: 9 / 16,
      },
    ];
  }
  function removeLayer(id: string) {
    if (layers.length <= MIN_LAYERS) return;
    layers = layers.filter((l) => l.id !== id);
  }
  function moveLayer(id: string, dir: -1 | 1) {
    const i = layers.findIndex((l) => l.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layers.length) return;
    const next = [...layers];
    [next[i], next[j]] = [next[j], next[i]];
    layers = next;
  }
</script>

<div class="preview">
  <div class="stage">
    <div class="frame" class:v={vertical} class:h={!vertical} class:hidden={editing} bind:clientHeight={frameH} bind:clientWidth={frameW}>
      {#if src}
        {#if layout === 'blur'}
          <canvas class="backdrop" bind:this={backdrop} width="72" height="128" aria-hidden="true"></canvas>
        {/if}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          bind:this={video}
          class="media {layout}"
          style:width={layout === 'crop' ? `${(frameH * srcW) / srcH}px` : layered ? `${layerView(layers[0]).w}px` : undefined}
          style:height={layered ? `${layerView(layers[0]).h}px` : undefined}
          {src}
          preload="auto"
          playsinline
          onloadedmetadata={(e) => (mediaDuration = e.currentTarget.duration || 0)}
          onloadeddata={(e) => paint(e.currentTarget.currentTime)}
          onplay={() => {
            playing = true;
            started = true;
            startLoop();
          }}
          onpause={(e) => {
            playing = false;
            paint(e.currentTarget.currentTime);
          }}
          onended={() => {
            playing = false;
            started = false;
          }}
          onseeked={(e) => paint(e.currentTarget.currentTime)}
          ontimeupdate={(e) => e.currentTarget.paused && paint(e.currentTarget.currentTime)}
          onerror={() => (error = 'Video pratinjau tidak bisa diputar. Coba siapkan ulang.')}
        ></video>
        {#if layered}
          {#each layers as l (l.id)}
            <canvas
              class="layer-pane"
              style:left={pct(l.slot[0])}
              style:top={pct(l.slot[1])}
              style:width={pct(l.slot[2])}
              style:height={pct(l.slot[3])}
              use:paneAction={l}
              aria-hidden="true"
            ></canvas>
          {/each}
        {/if}
        <CaptionOverlay
          {cues}
          clipStart={0}
          clipEnd={total}
          currentTime={time}
          enabled={captionEnabled}
          style={captionStyle}
          position={captionPosition}
          exact
          {vertical}
          area={aspect === '9:16_gaming' ? gamingCaptionArea(faceTopOf(layers)) : null}
        />
        <SourceWatermark {watermark} />
        <button class="hit" onclick={toggle} aria-label={playing ? 'Jeda pratinjau' : 'Putar pratinjau'}>
          {#if !playing && !started}
            <span class="big-play" aria-hidden="true"><Icon name="play" size={26} /></span>
          {/if}
        </button>
      {/if}

      {#if error || !src}
        <div class="state" role="status" aria-live="polite">
          {#if error}
            <Icon name="alert" size={20} class="state-icon bad" />
            <p class="err">{error}</p>
            <button onclick={() => attempt++}><Icon name="reset" /> Siapkan ulang</button>
          {:else}
            <Icon name="loader" size={20} class="state-icon spin" />
            <p>{status?.message || 'Menyiapkan pratinjau…'}</p>
            <div class="bar" class:still={reduceMotion} aria-hidden="true"><i></i></div>
            <p class="muted">{elapsed} dtk · {many ? 'biasanya ±5 dtk per adegan' : 'biasanya 5–20 dtk'}</p>
          {/if}
        </div>
      {/if}
    </div>

    {#if editing && video}
      <AreaEditor
        {video}
        {srcW}
        {srcH}
        {layers}
        onchange={editLayer}
        onadd={addLayer}
        onremove={removeLayer}
        onmove={moveLayer}
        onreset={() => {
          layers = layers.map((l) => ({ ...l, crop: l.kind === 'face' ? null : [0, 0, 1, 1] }));
        }}
        ondone={() => (editing = false)}
      />
    {/if}
  </div>

  <div class="controls">
    <button class="icon-btn ctl" onclick={toggle} disabled={!src || !!error} aria-label={playing ? 'Jeda' : 'Putar'}>
      <Icon name={playing ? 'pause' : 'play'} />
    </button>
    <div class="scrub-wrap">
      <input
        class="scrub"
        type="range"
        min="0"
        max={total}
        step="0.01"
        value={time}
        oninput={(e) => seek(+e.currentTarget.value)}
        disabled={!src || !!error}
        aria-label="Posisi pratinjau"
        aria-valuetext={many ? `${fmtTime(time)}, adegan ${sceneNow + 1} dari ${scenes.length}` : fmtTime(time)}
      />
      {#if many}
        <!-- Where one scene cuts to the next -->
        <div class="cuts" aria-hidden="true">
          {#each starts.slice(1, -1) as at, i (i)}
            <i style:left="{(100 * at) / total}%"></i>
          {/each}
        </div>
      {/if}
    </div>
    <span class="time">{fmtTime(time)} / {fmtTime(total)}</span>
    {#if layered}
      <button class="small area-btn" class:on={editing} onclick={() => (editing = !editing)} disabled={!src || !!error} aria-pressed={editing}>
        <Icon name="crop" size={14} /> Atur area
      </button>
    {/if}
  </div>

  <p class="foot">
    {#if many}
      <span class="scene-now">Adegan {sceneNow + 1} dari {scenes.length}{scenes[sceneNow]?.title ? ` · ${scenes[sceneNow].title}` : ''}</span>
    {/if}
    {#if note}
      <span class="note" class:busy={note.busy}>{note.text}</span>
    {/if}
    <span class="muted">Pratinjau 480p; video ekspor 1080p.</span>
  </p>
</div>

<style>
  .preview {
    display: grid;
    gap: 10px;
    min-width: 0;
  }
  /* Same size for every aspect ratio, so switching formats never shifts the page. */
  .stage {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: var(--preview-stage-h, min(62vh, 600px));
    min-height: 300px;
    padding: 10px;
    border-radius: var(--radius-xl);
    background: #0c0a0a;
    box-shadow: inset 0 0 0 1px var(--border);
    container-type: size;
  }
  .frame {
    position: relative;
    flex: none;
    overflow: hidden;
    background: #000;
    border-radius: var(--radius-md);
    container-type: size;
  }
  .frame.hidden {
    position: absolute;
    visibility: hidden;
  }
  .frame.v {
    height: min(100cqh, 100cqw * 16 / 9);
    aspect-ratio: 9 / 16;
  }
  .frame.h {
    width: min(100cqw, 100cqh * 16 / 9);
    aspect-ratio: 16 / 9;
  }
  .stage :global(.editor) {
    max-height: 100%;
    overflow: auto;
  }
  .media {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .media.crop,
  .media.gaming,
  .media.custom {
    inset: 0 auto auto 0;
    max-width: none;
    object-fit: fill;
    will-change: transform;
  }
  /* In layered layouts the source video only feeds the layer canvases; hide it so no raw
     frame shows through the gaps between slots. */
  .media.gaming,
  .media.custom {
    opacity: 0;
    pointer-events: none;
  }
  .media.crop {
    bottom: 0;
  }
  .layer-pane {
    position: absolute;
    z-index: 1;
    background: #000;
  }
  .backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    filter: blur(3cqw);
    transform: scale(1.15);
  }
  .media.blur {
    inset: 16.6667% 0 auto;
    width: 100%;
    height: 66.6667%;
    object-fit: cover;
  }
  .hit {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
  }
  .hit:hover:not(:disabled) {
    background: transparent;
  }
  .hit:active:not(:disabled) {
    transform: none;
  }
  .hit:focus-visible {
    outline-offset: -3px;
  }
  .big-play {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    /* A play triangle looks centred a little toward its point. */
    padding-left: 3px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 50%;
    background: rgba(24, 16, 12, 0.55);
    backdrop-filter: blur(8px);
    color: #fff;
    box-shadow: 0 10px 30px -12px rgba(0, 0, 0, 0.9);
    transition: transform 0.15s ease-out;
  }
  .big-play :global(.icon) {
    fill: currentColor;
  }
  .hit:hover .big-play {
    transform: scale(1.06);
  }
  .state {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 10px;
    padding: 18px;
    text-align: center;
    font-size: 13px;
    background: #0c0a0a;
  }
  .state p {
    margin: 0;
  }
  .state :global(.state-icon) {
    color: var(--accent-text);
  }
  .state :global(.state-icon.bad) {
    color: var(--bad-text);
  }
  .err {
    color: #fecaca;
  }
  .bar {
    width: 140px;
    height: 4px;
    border-radius: 2px;
    background: var(--ink-3);
    overflow: hidden;
  }
  .bar i {
    display: block;
    width: 40%;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
    animation: slide 1.3s ease-in-out infinite;
  }
  .bar.still i {
    width: 100%;
    opacity: 0.5;
    animation: none;
  }
  @keyframes slide {
    from {
      transform: translateX(-100%);
    }
    to {
      transform: translateX(250%);
    }
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .ctl {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
  }
  .ctl :global(.icon) {
    color: var(--text);
    fill: currentColor;
  }
  .scrub-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
  }
  .scrub {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
    accent-color: var(--accent);
  }
  /* Inset by about half a thumb, where the range track starts and ends. */
  .cuts {
    position: absolute;
    inset: 0 8px;
    pointer-events: none;
  }
  .cuts i {
    position: absolute;
    top: 50%;
    width: 2px;
    height: 12px;
    margin: -6px 0 0 -1px;
    border-radius: 1px;
    background: var(--text);
    opacity: 0.7;
  }
  .time {
    flex: none;
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .area-btn {
    flex: none;
  }
  .area-btn.on {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .foot {
    display: grid;
    gap: 2px;
    margin: 0;
    font-size: 12px;
  }
  .scene-now {
    color: var(--text);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .note {
    color: var(--text);
  }
  .note.busy {
    color: var(--warn-text);
  }
  @media (max-width: 860px) {
    .stage {
      height: var(--preview-stage-h, min(52vh, 520px));
    }
  }
</style>
