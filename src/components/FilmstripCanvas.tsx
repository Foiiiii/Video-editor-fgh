import React, { memo, useCallback, useEffect, useRef } from 'react';
import type { MediaAsset, TimelineClip } from '../types/editor';
import { getClipSourceTime } from '../lib/mediaUtils';
import { filmstripEngine, type FilmstripFrameRequest } from '../lib/filmstripEngine';

// Bounded decoded HTMLImageElement cache so canvas redraws are synchronous with zero flicker
const MAX_IMG_CACHE = 320;
const decodedImgCache = new Map<string, HTMLImageElement>();

function getDecodedImage(url: string, onLoad: () => void): HTMLImageElement | null {
  const cached = decodedImgCache.get(url);
  if (cached) {
    // Refresh recency
    decodedImgCache.delete(url);
    decodedImgCache.set(url, cached);
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    onLoad();
  };
  img.src = url;
  decodedImgCache.set(url, img);
  while (decodedImgCache.size > MAX_IMG_CACHE) {
    const oldest = decodedImgCache.keys().next().value;
    if (!oldest) break;
    decodedImgCache.delete(oldest);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const sw = img.naturalWidth;
  const sh = img.naturalHeight;
  if (!sw || !sh) return;
  const srcRatio = sw / sh;
  const dstRatio = dw / Math.max(1, dh);
  let sx = 0;
  let sy = 0;
  let sWidth = sw;
  let sHeight = sh;

  if (srcRatio > dstRatio) {
    sWidth = sh * dstRatio;
    sx = (sw - sWidth) * 0.5;
  } else {
    sHeight = sw / dstRatio;
    sy = (sh - sHeight) * 0.5;
  }
  ctx.drawImage(img, sx, sy, sWidth, sHeight, dx, dy, dw, dh);
}

export function computeFilmstripTileWidth(asset: MediaAsset | undefined, heightPx: number): number {
  const w = asset?.width || 16;
  const h = asset?.height || 9;
  const ar = w / Math.max(1, h);
  if (ar < 0.85) {
    // Portrait video: crisp tall vertical frames like CapCut / InShot
    return Math.max(28, Math.min(44, Math.round(heightPx * Math.max(0.58, ar * 1.1))));
  }
  if (ar <= 1.15) {
    return Math.max(32, Math.min(54, Math.round(heightPx * 0.96)));
  }
  // Landscape video: balanced wide frames
  return Math.max(44, Math.min(74, Math.round(heightPx * Math.min(1.55, ar * 0.95))));
}

interface FilmstripCanvasProps {
  clip: TimelineClip;
  asset: MediaAsset | undefined;
  clipLeftPx: number;
  clipWidthPx: number;
  viewStartPx: number;
  viewEndPx: number;
  zoomPxPerSec: number;
  heightPx: number;
  compact?: boolean;
}

/**
 * Virtualized CapCut/VN/InShot-style video filmstrip renderer.
 * Draws only the slice of tiles intersecting the visible viewport onto a single lightweight canvas,
 * requests timestamp-accurate frames lazily from filmstripEngine, and updates via rAF with zero React re-renders.
 */
export const FilmstripCanvas = memo<FilmstripCanvasProps>(
  ({
    clip,
    asset,
    clipLeftPx,
    clipWidthPx,
    viewStartPx,
    viewEndPx,
    zoomPxPerSec,
    heightPx,
    compact = false,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const rafRef = useRef<number | null>(null);
    const latestPropsRef = useRef({
      clip,
      asset,
      clipLeftPx,
      clipWidthPx,
      viewStartPx,
      viewEndPx,
      zoomPxPerSec,
      heightPx,
      compact,
    });
    latestPropsRef.current = {
      clip,
      asset,
      clipLeftPx,
      clipWidthPx,
      viewStartPx,
      viewEndPx,
      zoomPxPerSec,
      heightPx,
      compact,
    };

    const drawRef = useRef<() => void>(() => undefined);

    const scheduleDraw = useCallback(() => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        drawRef.current();
      });
    }, []);

    drawRef.current = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const p = latestPropsRef.current;
      const tileW = computeFilmstripTileWidth(p.asset, p.heightPx);
      const totalTiles = Math.max(1, Math.ceil(p.clipWidthPx / tileW));

      const localStart = Math.max(0, p.viewStartPx - p.clipLeftPx);
      const localEnd = Math.min(p.clipWidthPx, p.viewEndPx - p.clipLeftPx);
      const firstTile = Math.max(0, Math.floor(localStart / tileW));
      const lastTile = Math.min(totalTiles - 1, Math.ceil(localEnd / tileW));

      if (lastTile < firstTile) return;

      const canvasLeft = firstTile * tileW;
      const rawCanvasW = Math.min(p.clipWidthPx - canvasLeft, (lastTile - firstTile + 1) * tileW);
      const drawW = Math.max(16, Math.min(2600, Math.ceil(rawCanvasW)));
      const drawH = Math.max(24, p.heightPx);
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      canvas.style.left = `${canvasLeft}px`;
      canvas.style.width = `${drawW}px`;
      canvas.style.height = `${drawH}px`;

      const targetBufW = Math.round(drawW * dpr);
      const targetBufH = Math.round(drawH * dpr);
      if (canvas.width !== targetBufW || canvas.height !== targetBufH) {
        canvas.width = targetBufW;
        canvas.height = targetBufH;
      }

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#181B22';
      ctx.fillRect(0, 0, drawW, drawH);

      const fallbackCover = p.asset?.thumbnailDataUrl || undefined;
      const sourceDur = Math.max(0.2, p.clip.sourceDuration || p.asset?.duration || p.clip.duration);

      if (p.clip.kind === 'image') {
        const img = fallbackCover ? getDecodedImage(fallbackCover, scheduleDraw) : null;
        if (img) {
          for (let idx = firstTile; idx <= lastTile; idx++) {
            const tileX = idx * tileW - canvasLeft;
            const visibleTileW = Math.min(tileW, drawW - tileX);
            if (visibleTileW <= 0) continue;
            drawImageCover(ctx, img, tileX, 0, visibleTileW, drawH);
            if (idx > firstTile) {
              ctx.fillStyle = 'rgba(0,0,0,0.18)';
              ctx.fillRect(tileX, 0, 1, drawH);
            }
          }
        }
        return;
      }

      // Real timestamp-accurate video filmstrip tiles
      const bucketStepMs = filmstripEngine.getBucketStepMs(
        sourceDur,
        p.zoomPxPerSec,
        tileW,
        p.clip.speed
      );
      const viewCenterPx = (p.viewStartPx + p.viewEndPx) * 0.5;
      const missingRequests: FilmstripFrameRequest[] = [];

      for (let idx = firstTile; idx <= lastTile; idx++) {
        const tileAbsLeft = idx * tileW;
        const tileX = tileAbsLeft - canvasLeft;
        const visibleTileW = Math.min(tileW, drawW - tileX);
        if (visibleTileW <= 0) continue;

        // Align first frame near clip start, last frame near clip end, interior at tile center
        let normFrac: number;
        if (totalTiles === 1) {
          normFrac = 0.25;
        } else if (idx === 0) {
          normFrac = 0.02;
        } else if (idx === totalTiles - 1) {
          normFrac = 0.96;
        } else {
          normFrac = Math.min(0.98, Math.max(0.02, (tileAbsLeft + visibleTileW * 0.5) / Math.max(1, p.clipWidthPx)));
        }

        const localTimeSec = normFrac * p.clip.duration;
        const srcTimeSec = getClipSourceTime(
          p.clip.trimStart,
          localTimeSec,
          p.clip.duration,
          p.clip.speed,
          p.clip.speedCurve
        );
        const bucketMs = filmstripEngine.snapToBucketMs(srcTimeSec, bucketStepMs, sourceDur);
        const best = filmstripEngine.getBestFrame(p.clip.mediaId, bucketMs);

        if (!best.isExact) {
          const distFromCenter = Math.abs(p.clipLeftPx + tileAbsLeft + visibleTileW * 0.5 - viewCenterPx);
          missingRequests.push({
            mediaId: p.clip.mediaId,
            srcTimeSec,
            bucketMs,
            priority: distFromCenter + idx * 0.01,
          });
        }

        const frameUrl = best.url || fallbackCover;
        if (frameUrl) {
          const img = getDecodedImage(frameUrl, scheduleDraw);
          if (img) {
            drawImageCover(ctx, img, tileX, 0, visibleTileW, drawH);
            // Slightly dim placeholder/fallback frames so crisp exact frames pop into focus
            if (!best.isExact && !best.url && !p.compact) {
              ctx.fillStyle = 'rgba(0,0,0,0.12)';
              ctx.fillRect(tileX, 0, visibleTileW, drawH);
            }
          }
        } else {
          // Subtle neutral filmstrip slot while first frame decodes (never solid purple)
          ctx.fillStyle = idx % 2 === 0 ? '#1E222B' : '#232833';
          ctx.fillRect(tileX, 0, visibleTileW, drawH);
        }

        // Crisp subtle filmstrip divider line between frames
        if (idx > firstTile) {
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          ctx.fillRect(tileX, 0, 1, drawH);
        }
      }

      if (missingRequests.length > 0) {
        filmstripEngine.requestFrames(p.clip.mediaId, missingRequests);
      }
    };

    // Subscribe to background frame updates for this video asset (zero React re-renders!)
    useEffect(() => {
      if (clip.kind !== 'video') return;
      return filmstripEngine.subscribe(clip.mediaId, scheduleDraw);
    }, [clip.kind, clip.mediaId, scheduleDraw]);

    // Trigger redraw whenever geometry, trim, split, speed, zoom, or viewport changes
    useEffect(() => {
      scheduleDraw();
    }, [
      clip.id,
      clip.mediaId,
      clip.trimStart,
      clip.duration,
      clip.speed,
      clip.speedCurve,
      clip.sourceDuration,
      asset?.thumbnailDataUrl,
      asset?.width,
      asset?.height,
      clipLeftPx,
      clipWidthPx,
      viewStartPx,
      viewEndPx,
      zoomPxPerSec,
      heightPx,
      compact,
      scheduleDraw,
    ]);

    useEffect(() => {
      return () => {
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }, []);

    return (
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute top-0 bottom-0 h-full"
      />
    );
  }
);
FilmstripCanvas.displayName = 'FilmstripCanvas';
