import React, { useEffect, useRef, useState } from 'react';
import type { MediaAsset, TimelineClip } from '../types/editor';

interface VideoTransformOverlayProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  clip: TimelineClip;
  asset: MediaAsset | undefined;
  visible: boolean;
  onUpdateTransform: (
    id: string,
    patch: Partial<Pick<TimelineClip, 'cropScale' | 'panX' | 'panY'>>,
    commit: boolean
  ) => void;
}

interface OverlayBox {
  canvasLeft: number;
  canvasTop: number;
  canvasW: number;
  canvasH: number;
  boxW: number;
  boxH: number;
  cx: number;
  cy: number;
}

const MIN_SCALE = 0.3;
const MAX_SCALE = 3.5;
const MAX_PAN = 0.85;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const VideoTransformOverlay: React.FC<VideoTransformOverlayProps> = ({
  canvasRef,
  clip,
  asset,
  visible,
  onUpdateTransform,
}) => {
  const [box, setBox] = useState<OverlayBox | null>(null);
  const [activeHint, setActiveHint] = useState<string | null>(null);
  const [snapX, setSnapX] = useState(false);
  const [snapY, setSnapY] = useState(false);

  const dragRef = useRef<{
    mode: 'move' | 'scale';
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    startScale: number;
    startDist: number;
    centerClientX: number;
    centerClientY: number;
    canvasW: number;
    canvasH: number;
  } | null>(null);

  useEffect(() => {
    const measure = () => {
      const canvas = canvasRef.current;
      if (!canvas || !visible) {
        setBox(null);
        return;
      }
      const cw = canvas.offsetWidth;
      const ch = canvas.offsetHeight;
      if (cw < 10 || ch < 10) {
        setBox(null);
        return;
      }
      const srcW = Math.max(1, asset?.width || canvas.width || cw);
      const srcH = Math.max(1, asset?.height || canvas.height || ch);
      const isOverlay = clip.trackIndex === 1;
      const scaleFit = isOverlay
        ? Math.min((cw * 0.58) / srcW, (ch * 0.58) / srcH)
        : Math.min(cw / srcW, ch / srcH);
      const boxW = srcW * scaleFit * clip.cropScale;
      const boxH = srcH * scaleFit * clip.cropScale;
      const cx = cw / 2 + clip.panX * cw;
      const cy = ch / 2 + clip.panY * ch;

      setBox({
        canvasLeft: canvas.offsetLeft,
        canvasTop: canvas.offsetTop,
        canvasW: cw,
        canvasH: ch,
        boxW,
        boxH,
        cx,
        cy,
      });
    };

    measure();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [canvasRef, clip.cropScale, clip.panX, clip.panY, clip.trackIndex, asset?.width, asset?.height, visible]);

  if (!visible || !box) return null;

  const startMove = (e: React.PointerEvent) => {
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    dragRef.current = {
      mode: 'move',
      startX: e.clientX,
      startY: e.clientY,
      startPanX: clip.panX,
      startPanY: clip.panY,
      startScale: clip.cropScale,
      startDist: 1,
      centerClientX: rect.left + box.cx,
      centerClientY: rect.top + box.cy,
      canvasW: box.canvasW,
      canvasH: box.canvasH,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const startScale = (e: React.PointerEvent) => {
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const centerClientX = rect.left + box.cx;
    const centerClientY = rect.top + box.cy;
    const dist = Math.max(18, Math.hypot(e.clientX - centerClientX, e.clientY - centerClientY));
    dragRef.current = {
      mode: 'scale',
      startX: e.clientX,
      startY: e.clientY,
      startPanX: clip.panX,
      startPanY: clip.panY,
      startScale: clip.cropScale,
      startDist: dist,
      centerClientX,
      centerClientY,
      canvasW: box.canvasW,
      canvasH: box.canvasH,
    };
    setActiveHint(`${Math.round(clip.cropScale * 100)}%`);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    e.stopPropagation();
    if (d.mode === 'move') {
      let nx = clamp(d.startPanX + (e.clientX - d.startX) / d.canvasW, -MAX_PAN, MAX_PAN);
      let ny = clamp(d.startPanY + (e.clientY - d.startY) / d.canvasH, -MAX_PAN, MAX_PAN);
      const isSnapX = Math.abs(nx) < 0.025;
      const isSnapY = Math.abs(ny) < 0.025;
      if (isSnapX) nx = 0;
      if (isSnapY) ny = 0;
      setSnapX(isSnapX);
      setSnapY(isSnapY);
      onUpdateTransform(
        clip.id,
        { panX: Number(nx.toFixed(3)), panY: Number(ny.toFixed(3)) },
        false
      );
      setActiveHint(`${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%`);
    } else {
      const dist = Math.max(10, Math.hypot(e.clientX - d.centerClientX, e.clientY - d.centerClientY));
      const nextScale = clamp(d.startScale * (dist / d.startDist), MIN_SCALE, MAX_SCALE);
      onUpdateTransform(clip.id, { cropScale: Number(nextScale.toFixed(3)) }, false);
      setActiveHint(`${Math.round(nextScale * 100)}%`);
    }
  };

  const handleEnd = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    dragRef.current = null;
    setSnapX(false);
    setSnapY(false);
    setActiveHint(null);
    onUpdateTransform(clip.id, {}, true);
  };

  const corners: Array<{ id: string; className: string; cursor: string }> = [
    { id: 'tl', className: '-left-2.5 -top-2.5', cursor: 'cursor-nwse-resize' },
    { id: 'tr', className: '-right-2.5 -top-2.5', cursor: 'cursor-nesw-resize' },
    { id: 'bl', className: '-left-2.5 -bottom-2.5', cursor: 'cursor-nesw-resize' },
    { id: 'br', className: '-right-2.5 -bottom-2.5', cursor: 'cursor-nwse-resize' },
  ];

  return (
    <div
      className="pointer-events-none absolute overflow-hidden"
      style={{
        left: box.canvasLeft,
        top: box.canvasTop,
        width: box.canvasW,
        height: box.canvasH,
      }}
    >
      {/* Magnetic Center Snap Guides (shown only when snapped while dragging) */}
      {snapX && (
        <div className="pointer-events-none absolute inset-y-0 left-1/2 w-[1px] -translate-x-1/2 bg-[#00C2B8]/80" />
      )}
      {snapY && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[1px] -translate-y-1/2 bg-[#00C2B8]/80" />
      )}

      {/* Transformed Bounding Box with CapCut Corner Handles */}
      <div
        className="pointer-events-auto absolute touch-none border-[1.5px] border-[#00C2B8]/90 shadow-[0_0_0_1px_rgba(0,0,0,0.45)] cursor-move"
        style={{
          width: box.boxW,
          height: box.boxH,
          left: box.cx - box.boxW / 2,
          top: box.cy - box.boxH / 2,
          transform: `rotate(${clip.rotationDeg || 0}deg)`,
        }}
        onPointerDown={startMove}
        onPointerMove={handleMove}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onUpdateTransform(clip.id, { cropScale: 1, panX: 0, panY: 0 }, true);
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {corners.map((corner) => (
          <button
            key={corner.id}
            type="button"
            aria-label="Resize video"
            onPointerDown={startScale}
            onPointerMove={handleMove}
            onPointerUp={handleEnd}
            onPointerCancel={handleEnd}
            onClick={(e) => e.stopPropagation()}
            className={`absolute flex h-5 w-5 items-center justify-center rounded-full touch-none ${corner.className} ${corner.cursor}`}
          >
            <span className="h-3 w-3 rounded-full border-2 border-[#00C2B8] bg-white shadow-md" />
          </button>
        ))}
      </div>

      {/* Live readout shown ONLY while actively dragging/resizing */}
      {activeHint && (
        <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-md bg-black/75 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-white">
          {activeHint}
        </div>
      )}
    </div>
  );
};
