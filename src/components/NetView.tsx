import { useMemo } from 'react';
import type { PuzzleDef } from '../core/puzzles/types';
import { polyCentroid, type Vec2 } from '../core/geom';
import { UNPAINTED } from '../store/useAppStore';

export type NetViewProps = {
  puzzle: PuzzleDef;
  state: Uint8Array;
  highlight?: number[];
  selected?: number | null;
  onStickerClick?: (index: number) => void;
  /** Colour the whole face background with its solved colour (cleaner look). */
  tintFaces?: boolean;
  showFaceLabels?: boolean;
  className?: string;
  /** Highlight stickers whose colour differs from the solved state (editor helper). */
  markSolved?: boolean;
};

const pts = (poly: Vec2[]) => poly.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');

/**
 * Accessible 2D unfolded-net editor/viewer. Every sticker is a real SVG polygon
 * with its own click target; face outlines sit underneath.
 */
export function NetView({
  puzzle,
  state,
  highlight,
  selected,
  onStickerClick,
  tintFaces = false,
  showFaceLabels = true,
  className,
  markSolved = false,
}: NetViewProps) {
  const net = puzzle.net;
  const hi = useMemo(() => new Set(highlight ?? []), [highlight]);
  const stroke = Math.max(0.025, net.width / 340);
  const labelSize = Math.max(0.35, net.width / 34);
  const faceColor = useMemo(() => new Map(puzzle.faces.map((f, i) => [f.name, i])), [puzzle]);

  return (
    <svg
      viewBox={`0 0 ${net.width} ${net.height}`}
      className={`block h-auto w-full select-none ${className ?? ''}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`${puzzle.name} 2D unfolded net`}
    >
      {tintFaces &&
        net.faces.map((f) => (
          <polygon
            key={`bg-${f.name}`}
            points={pts(f.poly)}
            fill={puzzle.colors[faceColor.get(f.name) ?? 0]?.hex ?? '#0f172a'}
            opacity={0.2}
          />
        ))}
      {net.faces.map((f) => (
        <polygon
          key={`face-${f.name}`}
          points={pts(f.poly)}
          fill="rgba(8, 13, 28, 0.55)"
          stroke="rgba(148, 163, 184, 0.38)"
          strokeWidth={stroke * 1.6}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {net.stickers.map(({ index, poly }) => {
        const c = state[index];
        const unpainted = c === undefined || c >= puzzle.colors.length || c === UNPAINTED;
        const fill = unpainted ? '#263248' : puzzle.colors[c].hex;
        const isSel = selected === index;
        const isHi = hi.has(index);
        const differs = markSolved && !unpainted && c !== puzzle.stickers[index].color;
        return (
          <polygon
            key={index}
            data-sticker={index}
            points={pts(poly)}
            fill={fill}
            opacity={unpainted ? 0.85 : 1}
            stroke={isSel ? '#38bdf8' : isHi ? '#fb7185' : differs ? 'rgba(250, 204, 21, 0.85)' : 'rgba(2, 6, 23, 0.85)'}
            strokeWidth={isSel || isHi ? stroke * 3.2 : stroke * 1.1}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            style={{ cursor: onStickerClick ? 'pointer' : 'default', transition: 'fill 120ms ease' }}
            onClick={onStickerClick ? () => onStickerClick(index) : undefined}
          >
            <title>{`${puzzle.stickers[index].face} sticker · ${unpainted ? 'Unpainted' : puzzle.colors[c].name}`}</title>
          </polygon>
        );
      })}
      {showFaceLabels &&
        net.faces.map((f) => {
          const [cx, cy] = polyCentroid(f.poly);
          return (
            <text
              key={`label-${f.name}`}
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={labelSize}
              fontWeight={800}
              fill="rgba(2, 6, 23, 0.38)"
              pointerEvents="none"
            >
              {f.name}
            </text>
          );
        })}
    </svg>
  );
}
