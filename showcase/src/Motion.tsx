import type { ReactNode } from 'react';
import { interpolate, spring, useCurrentFrame } from 'remotion';

export const ease = (f: number, start = 0, duration = 18) =>
  1 -
  Math.pow(
    1 -
      interpolate(f, [start, start + duration], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      }),
    3,
  );

export function Enter({
  children,
  delay = 0,
  x = 0,
  y = 42,
  zoom = 0,
}: {
  children: ReactNode;
  delay?: number;
  x?: number;
  y?: number;
  zoom?: number;
}) {
  const f = useCurrentFrame() - delay;
  const rest = 1 - spring({ frame: f, fps: 30, config: { damping: 19, stiffness: 138 } });
  return (
    <div
      style={{
        opacity: ease(f, 0, 13),
        transform:
          'translate(' + x * rest + 'px,' + y * rest + 'px) scale(' + (1 - rest * zoom) + ')',
      }}
    >
      {children}
    </div>
  );
}

// Geometry from web/src/components/BrandMark.tsx
export function Mark({ size = 60, draw = false }) {
  const f = useCurrentFrame();
  const t = draw ? ease(f, 2, 36) : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <rect width="40" height="40" rx="12" fill="#c2410c" />
      <path
        d="M10 26V16a6 6 0 0 1 6-6h7a5 5 0 0 1 0 10h-4l7 7"
        pathLength="1"
        strokeDasharray="1"
        strokeDashoffset={1 - t}
        stroke="white"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="10" cy="28" r="4" stroke="white" strokeWidth="2.5" />
      <g opacity={draw ? ease(f, 19, 12) : 1}>
        <path d="m28 20 7 4v8l-7 4-7-4v-8Z" fill="#ffcfac" />
        <path d="m24.5 28 2.5 2.5 4.5-5" stroke="#9a3412" strokeWidth="2" />
      </g>
    </svg>
  );
}

export function Engraving({ end }: { end: boolean }) {
  const f = useCurrentFrame();
  return (
    <svg width="1920" height="1080" style={{ position: 'absolute' }} fill="none">
      <defs>
        <linearGradient id="fade">
          <stop offset="0" stopColor="#ed8848" stopOpacity={end ? 0.65 : 0} />
          <stop offset=".35" stopColor="#ed8848" stopOpacity="0" />
          <stop offset="1" stopColor="#ed8848" stopOpacity=".62" />
        </linearGradient>
      </defs>
      <g
        stroke="url(#fade)"
        strokeWidth="1.5"
        transform={'translate(0 ' + 32 * Math.sin(f / 68) + ')'}
      >
        {Array.from({ length: 38 }, (_, i) => (
          <path
            key={i}
            d={
              'M-60 ' +
              (350 + i * 11) +
              ' C520 ' +
              (970 - 9 * i) +
              ' 730 ' +
              (120 + i * 15) +
              ' 1210 ' +
              (625 + 6 * i) +
              ' S1700 ' +
              (220 + i * 15) +
              ' 2060 ' +
              (245 + i * 7)
            }
          />
        ))}
      </g>
    </svg>
  );
}
