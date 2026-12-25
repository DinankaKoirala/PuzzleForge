import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppStore, UNPAINTED } from '../store/useAppStore';
import type { PuzzleDef } from '../core/puzzles/types';
import {
  classifySamples,
  getFaceTemplates,
  rgbToHex,
  sampleFaceFromImage,
  templatePointPx,
  type ClassifiedSticker,
  type ClassifyResult,
  type FaceTemplate,
  type RawSample,
  type ScanGuide,
} from '../scanner/scanEngine';
import type { RGB } from '../scanner/color';
import { Icon } from './Icon';

type FaceScan = { result: ClassifyResult; samples: RawSample[]; snapshotUrl?: string };
type Source = { kind: 'video' } | { kind: 'image'; img: HTMLImageElement };
type ScanGuideRect = { x: number; y: number; w: number; h: number; size: number };

const CANVAS_W = 960;

function guideFor(W: number, H: number): ScanGuideRect {
  const size = Math.min(W, H) * 0.7;
  return { x: (W - size) / 2, y: (H - size) / 2, w: size, h: size, size };
}

/** Draw the live alignment overlay + captured colour dots onto the visible canvas. */
function drawGuide(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  puzzle: PuzzleDef,
  tpl: FaceTemplate,
  result: ClassifyResult | undefined,
  selected: number | null,
) {
  const g = guideFor(W, H);
  ctx.save();
  // Guide frame corners.
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.strokeRect(g.x, g.y, g.w, g.h);
  ctx.setLineDash([]);

  // Face hull outline.
  ctx.beginPath();
  tpl.hull.forEach(([nx, ny], i) => {
    const x = g.x + nx * g.w;
    const y = g.y + ny * g.h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = result ? 'rgba(15, 23, 42, 0.10)' : 'rgba(56, 189, 248, 0.12)';
  ctx.fill();
  ctx.strokeStyle = result ? 'rgba(125, 211, 252, 0.5)' : '#38bdf8';
  ctx.lineWidth = 3;
  if (result) ctx.setLineDash([7, 6]);
  ctx.stroke();
  ctx.setLineDash([]);

  const dotR = Math.max(5, g.w * 0.024);
  for (const p of tpl.points) {
    const [px, py] = templatePointPx({ x: g.x, y: g.y, w: g.w, h: g.h }, p);
    if (!result) {
      ctx.beginPath();
      ctx.arc(px, py, dotR * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      continue;
    }
    const r = result.results.find((x) => x.sticker === p.sticker);
    if (!r) continue;
    const hex = puzzle.colors[r.color]?.hex ?? '#64748b';
    // Base swatch.
    ctx.beginPath();
    ctx.arc(px, py, dotR, 0, Math.PI * 2);
    ctx.fillStyle = hex;
    ctx.fill();
    // Confidence ring.
    if (r.uncertain) {
      ctx.lineWidth = Math.max(3, dotR * 0.5);
      ctx.strokeStyle = '#fbbf24';
      ctx.stroke();
      ctx.fillStyle = '#0b1220';
      ctx.font = `900 ${Math.max(11, dotR * 1.5)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', px, py + 1);
      ctx.fillStyle = hex;
    } else {
      ctx.lineWidth = Math.max(1.5, dotR * 0.22);
      ctx.strokeStyle = r.confirmed ? 'rgba(125, 211, 252, 0.95)' : 'rgba(255, 255, 255, 0.85)';
      ctx.stroke();
    }
    if (selected === r.sticker) {
      ctx.beginPath();
      ctx.arc(px, py, dotR * 1.75, 0, Math.PI * 2);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#f0f9ff';
      ctx.stroke();
    }
  }
  ctx.restore();
}

const hexOf = (rgb: RGB) => rgbToHex(rgb);

/**
 * Webcam / photo scanner. The camera stream is mirrored into a canvas so the guide
 * overlay and the captured pixels share one coordinate system. Each face is captured
 * separately against a geometry-derived template; uncertain stickers block applying
 * the scan until a human explicitly resolves them.
 */
export function ScannerTab() {
  const puzzle = useAppStore((s) => s.currentPuzzle());
  const applyExternalState = useAppStore((s) => s.applyExternalState);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const notify = useAppStore((s) => s.notify);
  const templates = useMemo(() => getFaceTemplates(puzzle), [puzzle]);

  const [faceIdx, setFaceIdx] = useState(0);
  const [scans, setScans] = useState<Record<string, FaceScan>>({});
  const [frozen, setFrozen] = useState(false);
  const [selectedSticker, setSelectedSticker] = useState<number | null>(null);
  const [whiteRef, setWhiteRef] = useState<RGB | null>(null);
  const [camState, setCamState] = useState<'idle' | 'starting' | 'live' | 'error'>('idle');
  const [camError, setCamError] = useState<string | null>(null);
  const [sourceLabel, setSourceLabel] = useState('Camera');
  const [hasSource, setHasSource] = useState<'none' | 'video' | 'image'>('none');
  const [tick, setTick] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const sourceRef = useRef<Source | null>(null);
  const snapCache = useRef(new Map<string, HTMLImageElement>());
  const fileRef = useRef<HTMLInputElement>(null);

  const safeIdx = Math.min(faceIdx, Math.max(0, templates.length - 1));
  const tpl = templates[safeIdx];
  const curScan = scans[tpl?.face ?? ''] ?? null;
  const selectedResult = selectedSticker !== null ? curScan?.result.results.find((r) => r.sticker === selectedSticker) ?? null : null;

  // Latest values for the rAF loop (avoids stale closures without restarting the loop).
  const latest = useRef({ tpl, scans, frozen, selectedSticker });
  latest.current = { tpl, scans, frozen, selectedSticker };

  const stopStreamOnly = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const s = streamRef.current;
    if (s) {
      s.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  // Reset everything when the puzzle changes; release the camera on unmount.
  useEffect(() => {
    setFaceIdx(0);
    setScans({});
    setFrozen(false);
    setSelectedSticker(null);
    setWhiteRef(null);
    setCamState('idle');
    setCamError(null);
    setHasSource('none');
    setSourceLabel('Camera');
    sourceRef.current = null;
    snapCache.current.clear();
    return () => {
      stopStreamOnly();
      sourceRef.current = null;
    };
  }, [puzzle.id]);

  // Draw loop for live camera.
  const loop = () => {
    rafRef.current = requestAnimationFrame(loop);
    const cur = latest.current;
    if (cur.frozen) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || sourceRef.current?.kind !== 'video') return;
    if (video.readyState < 2 || !video.videoWidth) return;
    const W = CANVAS_W;
    const H = Math.round((CANVAS_W * video.videoHeight) / video.videoWidth);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, W, H);
    drawGuide(ctx, W, H, puzzle, cur.tpl, undefined, null);
  };

  const drawStillTemplate = () => {
    const canvas = canvasRef.current;
    const src = sourceRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !src) return;
    if (src.kind === 'image') ctx.drawImage(src.img, 0, 0, canvas.width, canvas.height);
    else if (videoRef.current && videoRef.current.readyState >= 2) ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    drawGuide(ctx, canvas.width, canvas.height, puzzle, latest.current.tpl, undefined, null);
  };

  const drawFrozen = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const src = sourceRef.current;
    if (!canvas || !ctx || !src) return;
    const cur = latest.current;
    const scan = cur.scans[cur.tpl.face];
    const snap = scan?.snapshotUrl ? snapCache.current.get(scan.snapshotUrl) : null;
    if (snap && snap.complete && snap.naturalWidth) ctx.drawImage(snap, 0, 0, canvas.width, canvas.height);
    else if (src.kind === 'image') ctx.drawImage(src.img, 0, 0, canvas.width, canvas.height);
    else if (videoRef.current && videoRef.current.readyState >= 2) ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    if (cur.tpl) drawGuide(ctx, canvas.width, canvas.height, puzzle, cur.tpl, scan?.result, cur.selectedSticker);
  };

  // Repaint on frozen / scan / selection changes; load snapshot for review.
  useEffect(() => {
    if (!hasSource) return;
    if (!frozen) {
      if (sourceRef.current?.kind === 'image') drawStillTemplate();
      return;
    }
    drawFrozen();
    const scan = scans[tpl?.face ?? ''];
    const url = scan?.snapshotUrl;
    if (url && !snapCache.current.has(url)) {
      const img = new Image();
      img.onload = () => {
        snapCache.current.set(url, img);
        drawFrozen();
      };
      img.src = url;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frozen, scans, selectedSticker, faceIdx, hasSource, tick, puzzle.id]);

  const startCamera = async () => {
    setCamError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCamState('error');
      setCamError('Camera access is not available in this browser or context (it requires HTTPS or localhost). Use “Upload photo” instead.');
      return;
    }
    stopStreamOnly();
    setCamState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error('Video element unavailable');
      video.srcObject = stream;
      await video.play();
      sourceRef.current = { kind: 'video' };
      // Keep any faces already captured (e.g. from uploaded photos) so a scan can be
      // finished partly with the camera and partly with photos, or resumed later.
      setFrozen(false);
      setHasSource('video');
      setSourceLabel('Camera');
      setCamState('live');
      setTick((t) => t + 1);
      if (!rafRef.current) rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      const err = e as { name?: string; message?: string };
      const name = err?.name ?? '';
      const msg =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Camera permission was denied. Allow camera access in the browser, or use “Upload photo”.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No usable camera was found on this device. Use “Upload photo” to scan a picture instead.'
            : name === 'NotReadableError'
              ? 'The camera is busy in another application. Close it, then try again — or use “Upload photo”.'
              : `Could not start the camera${err?.message ? `: ${err.message}` : ''}. Use “Upload photo” instead.`;
      setCamState('error');
      setCamError(msg);
      stopStreamOnly();
    }
  };

  const stopCamera = () => {
    stopStreamOnly();
    setCamState('idle');
    if (sourceRef.current?.kind === 'video') {
      sourceRef.current = null;
      setHasSource('none');
    }
  };

  const onUpload = (file: File | undefined) => {
    if (!file) return;
    stopStreamOnly();
    setCamState('idle');
    setCamError(null);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const W = CANVAS_W;
      const H = Math.max(240, Math.min(1400, Math.round((CANVAS_W * img.naturalHeight) / Math.max(1, img.naturalWidth))));
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = W;
        canvas.height = H;
      }
      sourceRef.current = { kind: 'image', img };
      // Uploading another photo must NOT discard faces that were already captured:
      // each face can be scanned from its own photo. Snapshots of earlier faces stay
      // cached so the review list and canvas can still show them.
      setFrozen(false);
      setSelectedSticker(null);
      setHasSource('image');
      setSourceLabel(file.name.length > 26 ? `${file.name.slice(0, 22)}…` : file.name);
      setTick((t) => t + 1);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setCamError('That file could not be read as an image. Try a PNG, JPEG or WebP photo.');
    };
    img.src = url;
  };

  const pickFace = (idx: number) => {
    if (idx === safeIdx) return;
    setFaceIdx(idx);
    setSelectedSticker(null);
    setFrozen(!!scans[templates[idx]?.face ?? '']);
  };

  const nextUnscanned = () => {
    for (let k = 1; k <= templates.length; k++) {
      const idx = (safeIdx + k) % templates.length;
      if (!scans[templates[idx].face]) {
        pickFace(idx);
        return;
      }
    }
    notify('Every face has been scanned — review anything uncertain, then apply to the board.', 'info');
  };

  const capture = () => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    const src = sourceRef.current;
    if (!canvas || !src || !tpl) return;
    const W = canvas.width;
    const H = canvas.height;
    if (!W || !H) return;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) return;
    if (src.kind === 'video') {
      if (!video || video.readyState < 2) return;
      octx.drawImage(video, 0, 0, W, H);
    } else {
      octx.drawImage(src.img, 0, 0, W, H);
    }
    const imgData = octx.getImageData(0, 0, W, H);
    const samples = sampleFaceFromImage(puzzle, tpl.face, imgData, guideFor(W, H));
    const preserve = new Map<number, number>();
    const old = scans[tpl.face];
    if (old) for (const r of old.result.results) if (r.confirmed) preserve.set(r.sticker, r.color);
    const result = classifySamples(puzzle, samples, { white: whiteRef, preserve });
    const snapshotUrl = off.toDataURL('image/jpeg', 0.86);
    setScans((prev) => ({ ...prev, [tpl.face]: { result, samples, snapshotUrl } }));
    setFrozen(true);
    setSelectedSticker(result.results.find((r) => r.uncertain)?.sticker ?? null);
  };

  const rescan = () => {
    setFrozen(false);
    setSelectedSticker(null);
    setTick((t) => t + 1);
  };

  const assignColor = (color: number) => {
    if (selectedSticker === null) return;
    setScans((prev) => {
      const fs = prev[tpl.face];
      if (!fs) return prev;
      const results = fs.result.results.map((r) =>
        r.sticker === selectedSticker ? { ...r, color, uncertain: false, confirmed: true, confidence: 1 } : r,
      );
      return { ...prev, [tpl.face]: { ...fs, result: { ...fs.result, results } } };
    });
  };

  const confirmDetected = () => {
    if (selectedSticker === null) return;
    setScans((prev) => {
      const fs = prev[tpl.face];
      if (!fs) return prev;
      const results = fs.result.results.map((r) =>
        r.sticker === selectedSticker ? { ...r, uncertain: false, confirmed: true, confidence: Math.max(r.confidence, 0.56) } : r,
      );
      return { ...prev, [tpl.face]: { ...fs, result: { ...fs.result, results } } };
    });
  };

  const reclassifyAll = (nextWhite: RGB | null) => {
    setWhiteRef(nextWhite);
    setScans((prev) => {
      const out: Record<string, FaceScan> = {};
      for (const [f, fs] of Object.entries(prev)) {
        const preserve = new Map<number, number>();
        for (const r of fs.result.results) if (r.confirmed) preserve.set(r.sticker, r.color);
        const result = classifySamples(puzzle, fs.samples, { white: nextWhite, preserve });
        out[f] = { ...fs, result };
      }
      return out;
    });
  };

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!frozen) return;
    const canvas = canvasRef.current;
    const scan = scans[tpl.face];
    if (!canvas || !scan) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const g = guideFor(canvas.width, canvas.height);
    let best: ClassifiedSticker | null = null;
    let bd = Infinity;
    for (const r of scan.result.results) {
      const [px, py] = templatePointPx({ x: g.x, y: g.y, w: g.w, h: g.h }, r);
      const d = Math.hypot(px - x, py - y);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    if (best && bd <= g.w * 0.09) setSelectedSticker(best.sticker);
  };

  const stats = useMemo(() => {
    let scanned = 0;
    let uncertain = 0;
    let confirmed = 0;
    let stickers = 0;
    for (const t of templates) {
      const fs = scans[t.face];
      if (!fs) continue;
      scanned++;
      for (const r of fs.result.results) {
        stickers++;
        if (r.uncertain) uncertain++;
        if (r.confirmed) confirmed++;
      }
    }
    return { scanned, uncertain, confirmed, stickers };
  }, [scans, templates]);

  const allScanned = templates.length > 0 && stats.scanned === templates.length;
  const canApply = allScanned && stats.uncertain === 0;

  const applyScan = () => {
    if (!canApply) return;
    const next = new Uint8Array(puzzle.stickers.length).fill(UNPAINTED);
    for (const fs of Object.values(scans)) for (const r of fs.result.results) next[r.sticker] = r.color;
    stopStreamOnly();
    setHasSource('none');
    sourceRef.current = null;
    applyExternalState(next, `Applied scan (${stats.stickers} stickers) to ${puzzle.shortName}. Review it in the editor.`);
    setActiveTab('editor');
  };

  const live = camState === 'live';
  const busy = camState === 'starting';

  if (!tpl) {
    return (
      <section className="panel p-6 text-sm text-slate-300">
        This puzzle does not expose paintable face stickers, so the scanner cannot be used with it. Try the manual editor instead.
      </section>
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,1fr)]">
      {/* ---------------- Left: camera / canvas ---------------- */}
      <div className="flex min-w-0 flex-col gap-4">
        <section className="panel overflow-hidden" data-testid="scanner-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-300/25">
                <Icon name="camera" className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-100">Webcam scanner</h2>
                <p className="text-[11px] text-slate-400">
                  {hasSource === 'none' ? 'No image source yet' : hasSource === 'video' ? 'Live camera' : `Photo · ${sourceLabel}`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!live && (
                <button className="btn btn-sm btn-primary" onClick={() => void startCamera()} disabled={busy} data-testid="scanner-start">
                  {busy ? <span className="spin-slow inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-900/30 border-t-slate-900" /> : <Icon name="camera" />}
                  {busy ? 'Starting…' : camState === 'error' ? 'Retry camera' : 'Start camera'}
                </button>
              )}
              {live && (
                <button className="btn btn-sm" onClick={stopCamera} data-testid="scanner-stop">
                  <Icon name="stop" />
                  Stop camera
                </button>
              )}
              <button className="btn btn-sm" onClick={() => fileRef.current?.click()} data-testid="scanner-upload-btn">
                <Icon name="layers" />
                Upload photo
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  onUpload(e.target.files?.[0]);
                  e.currentTarget.value = '';
                }}
                data-testid="scanner-upload"
                aria-label="Upload a photo of a puzzle face"
              />
            </div>
          </div>

          <div className="stage-bg relative">
            <video ref={videoRef} className="hidden" playsInline muted autoPlay aria-hidden />
            <canvas
              ref={canvasRef}
              onClick={onCanvasClick}
              className={`block h-auto max-h-[62vh] w-full bg-slate-950/70 ${frozen ? 'cursor-pointer' : 'cursor-default'}`}
              style={{ display: hasSource === 'none' ? 'none' : 'block' }}
              data-testid="scanner-canvas"
              aria-label="Scanner preview with alignment guide"
            />
            {hasSource === 'none' && (
              <div className="grid min-h-[320px] place-items-center px-6 py-12 text-center">
                <div className="max-w-md">
                  <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-cyan-400/10 text-cyan-300 ring-1 ring-cyan-300/25">
                    <Icon name="scan" className="h-8 w-8" />
                  </div>
                  <h3 className="mt-4 text-base font-bold text-slate-100">Point your camera at one face at a time</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    Start the camera or upload a photo, line up a face of the {puzzle.name} with the glowing guide, and capture it. Each face gets its
                    own guide — square grids for NxN cubes, triangles for Pyraminx, pentagons for Megaminx/Kilominx. Nothing is uploaded; all
                    processing happens in this browser tab.
                  </p>
                  {camError && (
                    <div className="mt-3 rounded-xl border border-amber-400/35 bg-amber-400/10 p-3 text-left text-xs leading-relaxed text-amber-100" role="alert" data-testid="scanner-error">
                      <span className="font-semibold">Camera unavailable. </span>
                      {camError}
                    </div>
                  )}
                </div>
              </div>
            )}
            {hasSource !== 'none' && camState === 'error' && camError && (
              <div className="absolute inset-x-3 bottom-3 rounded-xl border border-amber-400/35 bg-slate-950/90 p-3 text-xs leading-relaxed text-amber-100 backdrop-blur" role="alert" data-testid="scanner-error">
                {camError}
              </div>
            )}
          </div>

          {hasSource !== 'none' && (
            <div className="space-y-3 border-t border-white/5 p-4">
              <div className="flex flex-wrap items-center gap-2">
                {!frozen ? (
                  <button className="btn btn-primary" onClick={capture} disabled={!live && sourceRef.current?.kind !== 'image'} data-testid="scanner-capture">
                    <Icon name="camera" />
                    Capture {tpl.label} face
                  </button>
                ) : (
                  <>
                    <button className="btn" onClick={rescan} data-testid="scanner-rescan" title="Retake this face">
                      <Icon name="reset" />
                      Rescan face
                    </button>
                    <button className="btn btn-primary" onClick={nextUnscanned} data-testid="scanner-next-face">
                      Next unscanned face
                      <Icon name="fwd" />
                    </button>
                  </>
                )}
                <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="rounded-md bg-slate-800 px-2 py-1 font-semibold text-slate-200">Face {tpl.label}</span>
                  <span>
                    {tpl.shape} · {tpl.points.length} stickers
                  </span>
                </span>
              </div>

              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Faces to scan</div>
                <div className="flex flex-wrap gap-1.5" data-testid="scanner-face-chips">
                  {templates.map((t, i) => {
                    const fs = scans[t.face];
                    const unc = fs ? fs.result.results.filter((r) => r.uncertain).length : 0;
                    const active = i === safeIdx;
                    return (
                      <button
                        key={t.face}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                          active
                            ? 'border-cyan-300/70 bg-cyan-400/15 text-cyan-100'
                            : fs
                              ? unc
                                ? 'border-amber-300/50 bg-amber-300/10 text-amber-100 hover:border-amber-200/70'
                                : 'border-emerald-300/40 bg-emerald-400/10 text-emerald-100 hover:border-emerald-200/60'
                              : 'border-white/10 bg-slate-950/40 text-slate-400 hover:border-white/25 hover:text-slate-200'
                        }`}
                        onClick={() => pickFace(i)}
                        data-testid={`scanner-face-${t.face}`}
                      >
                        <span className="grid h-5 min-w-5 place-items-center rounded-md bg-black/25 px-1 text-[11px]">{t.label}</span>
                        {fs ? (
                          unc ? (
                            <span className="inline-flex items-center gap-1">
                              <Icon name="alert" className="h-3.5 w-3.5" />
                              {unc} to check
                            </span>
                          ) : (
                            <Icon name="check" className="h-3.5 w-3.5" />
                          )
                        ) : (
                          <span className="text-[10px] font-medium opacity-70">todo</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                Capture a face, verify the coloured dots, and correct any sticker marked with an amber “?”. Click a dot on the picture or an entry in the
                list to select it, then choose its real colour.
              </p>
            </div>
          )}
        </section>

        <section className="panel p-4 sm:p-5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <Icon name="lightbulb" className="h-4 w-4 text-amber-300" />
            Tips for a clean scan
          </h3>
          <ul className="mt-2 grid gap-1.5 text-xs leading-relaxed text-slate-400 sm:grid-cols-2">
            <li>• Use even, diffuse light and avoid direct glare on glossy stickers.</li>
            <li>• Fill the guide with a single face and keep the puzzle steady while capturing.</li>
            <li>• Scan the white face first so white balance can calibrate automatically.</li>
            <li>• Rotate the puzzle to match the guide outline; the dots follow the real sticker layout.</li>
            <li>• If a colour looks off, select any sticker and use “Use as white reference” to recalibrate.</li>
            <li>• Nothing is applied to the board until every face is scanned and no uncertain sticker remains.</li>
          </ul>
        </section>
      </div>

      {/* ---------------- Right: status, results, correction ---------------- */}
      <div className="flex min-w-0 flex-col gap-4">
        <section className="panel p-4 sm:p-5" data-testid="scanner-status">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
              <Icon name="target" className="h-4 w-4 text-cyan-300" />
              Scan progress
            </h2>
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${canApply ? 'bg-emerald-400/15 text-emerald-200' : 'bg-slate-800 text-slate-300'}`}>
              {stats.scanned}/{templates.length} faces
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-slate-950/45 p-2.5 ring-1 ring-white/5">
              <div className="mono text-lg font-bold text-slate-100">{stats.stickers}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Stickers read</div>
            </div>
            <div className={`rounded-xl p-2.5 ring-1 ${stats.uncertain ? 'bg-amber-400/10 ring-amber-300/30' : 'bg-slate-950/45 ring-white/5'}`}>
              <div className={`mono text-lg font-bold ${stats.uncertain ? 'text-amber-200' : 'text-emerald-200'}`}>{stats.uncertain}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Need review</div>
            </div>
            <div className="rounded-xl bg-slate-950/45 p-2.5 ring-1 ring-white/5">
              <div className="mono text-lg font-bold text-cyan-200">{stats.confirmed}</div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Human-set</div>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-white/8 bg-slate-950/35 p-3 text-xs leading-relaxed text-slate-400">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-200">White balance</span>
              <span className="text-[11px] text-cyan-200">
                {whiteRef
                  ? `Manual · rgb(${whiteRef.map((v) => Math.round(v)).join(', ')})`
                  : curScan
                    ? curScan.result.whiteSource === 'auto'
                      ? 'Auto-detected from this capture'
                      : 'No neutral-white patch found'
                    : 'Auto on capture'}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                className="btn btn-sm"
                disabled={!selectedResult}
                onClick={() => selectedResult && reclassifyAll(selectedResult.rawRgb)}
                data-testid="scanner-use-white"
                title="Treat the selected sticker's sampled colour as the white reference and re-balance all scans"
              >
                Use selected as white ref
              </button>
              <button className="btn btn-sm btn-ghost" disabled={!whiteRef} onClick={() => reclassifyAll(null)} data-testid="scanner-auto-white">
                Back to auto white
              </button>
            </div>
            {whiteRef && selectedResult && (
              <p className="mt-2 text-[11px] text-slate-500">
                Pick a sticker that is truly white (for example the centre of the white face) before using it as the reference.
              </p>
            )}
          </div>

          <button className="btn btn-primary mt-3 w-full !py-2.5" disabled={!canApply} onClick={applyScan} data-testid="scanner-apply">
            <Icon name="check" />
            Apply scan to board
          </button>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500" data-testid="scanner-apply-hint">
            {canApply
              ? 'All faces scanned with no unresolved uncertainty. Applying sends the state to the editor, where it stays fully editable and is the same state used for solving.'
              : stats.uncertain > 0
                ? `${stats.uncertain} sticker${stats.uncertain === 1 ? ' is' : 's are'} uncertain and must be corrected or explicitly confirmed before the scan can be applied.`
                : `${templates.length - stats.scanned} face${templates.length - stats.scanned === 1 ? '' : 's'} still need to be captured.`}
          </p>
        </section>

        <section className="panel p-4 sm:p-5" data-testid="scanner-results">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-slate-100">
              <Icon name="sliders" className="h-4 w-4 text-cyan-300" />
              Face {tpl.label} stickers
            </h2>
            <span className="text-[11px] text-slate-400">{curScan ? `${curScan.result.results.length} sampled` : 'not scanned yet'}</span>
          </div>

          {!curScan ? (
            <p className="mt-3 rounded-xl border border-dashed border-slate-600/50 bg-slate-900/30 p-4 text-xs leading-relaxed text-slate-400">
              Capture the {tpl.label} face to see per-sticker colours and confidences here. Stickers the classifier is not sure about will be marked
              amber and block applying the scan until you resolve them.
            </p>
          ) : (
            <>
              <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {curScan.result.results.map((r) => {
                  const selected = selectedSticker === r.sticker;
                  return (
                    <button
                      key={r.sticker}
                      className={`flex items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition ${
                        selected
                          ? 'border-cyan-300/80 bg-cyan-400/10 ring-1 ring-cyan-300/30'
                          : r.uncertain
                            ? 'border-amber-300/45 bg-amber-300/[0.07] hover:border-amber-200/70'
                            : 'border-white/8 bg-slate-950/35 hover:border-white/20'
                      }`}
                      onClick={() => setSelectedSticker(r.sticker)}
                      data-testid={`scan-result-${r.sticker}`}
                      data-uncertain={r.uncertain ? 'true' : 'false'}
                    >
                      <span className="h-7 w-7 shrink-0 rounded-lg ring-1 ring-white/25" style={{ background: puzzle.colors[r.color]?.hex }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-200">
                          <span className="truncate">{puzzle.colors[r.color]?.name}</span>
                          <span className={r.uncertain ? 'text-amber-300' : r.confirmed ? 'text-cyan-300' : 'text-slate-500'}>
                            {r.uncertain ? 'review' : r.confirmed ? 'human-set' : `${Math.round(r.confidence * 100)}%`}
                          </span>
                        </span>
                        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-slate-700/60">
                          <span
                            className={`block h-full rounded-full ${r.uncertain ? 'bg-amber-300' : r.confirmed ? 'bg-cyan-300' : 'bg-emerald-400'}`}
                            style={{ width: `${Math.round((r.uncertain ? Math.max(0.08, r.confidence) : r.confidence) * 100)}%` }}
                          />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl border border-white/8 bg-slate-950/40 p-3">
                {selectedResult ? (
                  <>
                    <div className="flex items-center gap-3">
                      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl ring-1 ring-white/25" style={{ background: hexOf(selectedResult.correctedRgb) }}>
                        <span className="sr-only">Corrected colour sample</span>
                      </span>
                      <div className="min-w-0 flex-1 text-[11px] leading-relaxed text-slate-400">
                        <div className="text-xs font-bold text-slate-100">
                          Sticker #{selectedResult.sticker}{' '}
                          <span className="font-medium text-slate-400">
                            → detected {puzzle.colors[selectedResult.color]?.name}
                          </span>
                        </div>
                        <div className="mono mt-0.5">
                          raw rgb({selectedResult.rawRgb.map((v) => Math.round(v)).join(', ')})
                        </div>
                        <div className="mono">
                          ΔE {selectedResult.dBest.toFixed(1)} · runner-up +{selectedResult.margin.toFixed(1)} · conf{' '}
                          {Math.round(selectedResult.confidence * 100)}%
                        </div>
                        <div>
                          glare {Math.round(selectedResult.glare * 100)}% · patch spread {Math.round(selectedResult.spread)}
                          {selectedResult.confirmed ? ' · confirmed by you' : ''}
                        </div>
                      </div>
                    </div>

                    {selectedResult.uncertain && (
                      <div className="mt-3 rounded-lg border border-amber-300/35 bg-amber-300/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-100">
                        Uncertain reading — the scanner will not accept this sticker until you either choose its colour below or explicitly confirm the
                        detected colour.
                      </div>
                    )}

                    <div className="mt-3">
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Set the real colour for sticker #{selectedResult.sticker}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {puzzle.colors.map((c, i) => (
                          <button
                            key={c.key}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                              selectedResult.color === i
                                ? 'border-cyan-300/70 bg-cyan-400/10 text-cyan-100'
                                : 'border-white/10 bg-slate-900/50 text-slate-300 hover:border-white/25'
                            }`}
                            onClick={() => assignColor(i)}
                            data-testid={`scan-assign-${i}`}
                          >
                            <span className="h-3.5 w-3.5 rounded ring-1 ring-white/30" style={{ background: c.hex }} />
                            {c.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {selectedResult.uncertain && (
                        <button className="btn btn-sm" onClick={confirmDetected} data-testid="scan-confirm-detected">
                          <Icon name="check" />
                          Confirm detected colour ({puzzle.colors[selectedResult.color]?.name})
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-xs leading-relaxed text-slate-400">
                    Select a sticker on the picture above or from the list to inspect its raw and corrected colour sample, confidence and fix its colour.
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
