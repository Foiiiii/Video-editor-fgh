import React, { useRef } from 'react';
import { RotateCcw } from 'lucide-react';

interface ColorWheelProps {
  label: string;
  r: number; // -40 to 40
  g: number; // -40 to 40
  b: number; // -40 to 40
  onChange: (r: number, g: number, b: number, commit?: boolean) => void;
}

const MAX_SHIFT = 40;

/**
 * DaVinci / Premiere Pro style 3-way RGB tint wheel.
 * Converts polar angle/radius into balanced R/G/B offsets summing near 0.
 */
function rgbToWheelCoords(r: number, g: number, b: number): { x: number; y: number } {
  // Inverse projection of 120-degree RGB axes:
  // R at -90deg (top), G at +30deg (bottom-right), B at +150deg (bottom-left)
  const radR = -Math.PI / 2;
  const radG = Math.PI / 6;
  const radB = (5 * Math.PI) / 6;
  const vx = r * Math.cos(radR) + g * Math.cos(radG) + b * Math.cos(radB);
  const vy = r * Math.sin(radR) + g * Math.sin(radG) + b * Math.sin(radB);
  const scale = 1 / (MAX_SHIFT * 1.45);
  return {
    x: Math.max(-0.92, Math.min(0.92, vx * scale)),
    y: Math.max(-0.92, Math.min(0.92, vy * scale)),
  };
}

function wheelCoordsToRgb(nx: number, ny: number): [number, number, number] {
  const dist = Math.hypot(nx, ny);
  const clamped = dist > 1 ? 1 / dist : 1;
  const x = nx * clamped;
  const y = ny * clamped;
  const r = Math.round((x * Math.cos(-Math.PI / 2) + y * Math.sin(-Math.PI / 2)) * MAX_SHIFT);
  const g = Math.round((x * Math.cos(Math.PI / 6) + y * Math.sin(Math.PI / 6)) * MAX_SHIFT);
  const b = Math.round((x * Math.cos((5 * Math.PI) / 6) + y * Math.sin((5 * Math.PI) / 6)) * MAX_SHIFT);
  return [r, g, b];
}

export const ColorWheel: React.FC<ColorWheelProps> = ({ label, r, g, b, onChange }) => {
  const wheelRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updateFromPointer = (clientX: number, clientY: number, commit: boolean) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width / 2;
    const nx = (clientX - cx) / radius;
    const ny = (clientY - cy) / radius;
    const [nr, ng, nb] = wheelCoordsToRgb(nx, ny);
    onChange(nr, ng, nb, commit);
  };

  const pos = rgbToWheelCoords(r, g, b);
  const hasShift = Math.abs(r) > 0 || Math.abs(g) > 0 || Math.abs(b) > 0;

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex items-center gap-1">
        <span className="text-[10px] font-medium text-zinc-300">{label}</span>
        {hasShift && (
          <button
            type="button"
            onClick={() => onChange(0, 0, 0, true)}
            className="text-zinc-500 hover:text-white"
            aria-label={`Reset ${label}`}
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        )}
      </div>

      <div
        ref={wheelRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromPointer(e.clientX, e.clientY, false);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          updateFromPointer(e.clientX, e.clientY, false);
        }}
        onPointerUp={(e) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          updateFromPointer(e.clientX, e.clientY, true);
        }}
        onDoubleClick={() => onChange(0, 0, 0, true)}
        className="relative h-[86px] w-[86px] touch-none rounded-full border border-white/20 shadow-inner cursor-crosshair"
        style={{
          background:
            'radial-gradient(circle, rgba(28,32,40,0.92) 0%, rgba(28,32,40,0.45) 48%, rgba(28,32,40,0.1) 100%), conic-gradient(from 0deg, #ff3b30, #ffd60a, #34c759, #00e5d9, #0a84ff, #bf5af2, #ff3b30)',
        }}
      >
        {/* Crosshair guides */}
        <div className="pointer-events-none absolute left-1/2 top-2 bottom-2 w-px -translate-x-1/2 bg-white/15" />
        <div className="pointer-events-none absolute top-1/2 left-2 right-2 h-px -translate-y-1/2 bg-white/15" />

        {/* Active Puck */}
        <div
          style={{
            left: `${50 + pos.x * 42}%`,
            top: `${50 + pos.y * 42}%`,
          }}
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/40 shadow-md"
        />
      </div>

      <span className="font-mono-tabular text-[9px] text-zinc-500">
        {r},{g},{b}
      </span>
    </div>
  );
};
