import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { PuzzleDef } from '../core/puzzles/types';
import { getBodyGeometries, getStickerGeometries, getStickerTileGeometries } from './geometry';
import { UNPAINTED } from '../store/useAppStore';

export type ViewerAnim = {
  move: string;
  dir: 1 | -1;
  token: number;
  duration: number;
  playing?: boolean;
};

export type PuzzleViewerProps = {
  puzzle: PuzzleDef;
  state: Uint8Array;
  anim?: ViewerAnim | null;
  onFinishAnim?: (token: number) => void;
  /** Sticker indices highlighted by diagnostics. */
  highlight?: number[];
  selected?: number | null;
  onStickerClick?: (index: number, event: { shiftKey: boolean; clientX: number; clientY: number }) => void;
  onStickerContext?: (index: number) => void;
  onStickerHover?: (index: number | null) => void;
  paintMode?: boolean;
  /** Render loop is active while playing; used for optional auto-rotate. */
  autoRotate?: boolean;
  className?: string;
  /** Overlay content rendered above the canvas (empty state, hints). */
  overlay?: React.ReactNode;
};

const UNPAINTED_COLOR = '#3f4c66';
const easeInOut = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

function StickerMesh({
  index,
  geometry,
  color,
  emissive,
  emissiveIntensity,
  opacity,
  onDown,
  onUp,
  onOver,
  onOut,
  onContext,
}: {
  index: number;
  geometry: THREE.BufferGeometry;
  color: string;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  onDown: (i: number, e: ThreeEvent<PointerEvent>) => void;
  onUp: (i: number, e: ThreeEvent<PointerEvent>) => void;
  onOver: (i: number) => void;
  onOut: (i: number) => void;
  onContext: (i: number, e: ThreeEvent<MouseEvent>) => void;
}) {
  return (
    <mesh
      geometry={geometry}
      userData={{ sticker: index }}
      onPointerDown={(e) => onDown(index, e)}
      onPointerUp={(e) => onUp(index, e)}
      onContextMenu={(e) => onContext(index, e)}
      onPointerOver={(e) => {
        e.stopPropagation();
        onOver(index);
      }}
      onPointerOut={() => onOut(index)}
    >
      <meshStandardMaterial
        color={color}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        roughness={0.46}
        metalness={0.06}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  );
}

function AnimatedGroup({
  puzzle,
  anim,
  groupRef,
  onFinish,
  children,
}: {
  puzzle: PuzzleDef;
  anim: ViewerAnim | null;
  groupRef: React.RefObject<THREE.Group | null>;
  onFinish?: (token: number) => void;
  children?: React.ReactNode;
}) {
  const tokenRef = useRef(-1);
  const startRef = useRef(0);
  const finishedRef = useRef(-1);
  const axisRef = useRef(new THREE.Vector3(0, 1, 0));
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useFrame(() => {
    const grp = groupRef.current;
    if (!grp || !anim) return;
    const mv = puzzle.moveByName[anim.move];
    if (!mv) return;
    const now = performance.now();
    if (tokenRef.current !== anim.token) {
      // First frame this move is rendered. The clock must start here rather than in a
      // useEffect: effects can run after react-three-fiber has already drawn a frame, in
      // which case the group would briefly show the previous move's stale rotation (or
      // jump straight to the end because the old start time is older than the duration).
      tokenRef.current = anim.token;
      startRef.current = now;
      grp.quaternion.identity();
    }
    const elapsed = Math.max(0, now - startRef.current);
    const t = Math.min(1, elapsed / Math.max(1, anim.duration));
    const e = easeInOut(t);
    const axis = axisRef.current.set(mv.axis[0], mv.axis[1], mv.axis[2]);
    if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0);
    axis.normalize();
    grp.quaternion.setFromAxisAngle(axis, mv.angle * e);
    if (t >= 1 && finishedRef.current !== anim.token) {
      finishedRef.current = anim.token;
      onFinishRef.current?.(anim.token);
    }
  });
  return <group ref={groupRef}>{children}</group>;
}

function PuzzleScene({
  puzzle,
  state,
  anim,
  onFinishAnim,
  highlightSet,
  selected,
  onStickerClick,
  onStickerContext,
  onStickerHover,
  autoRotate,
}: {
  puzzle: PuzzleDef;
  state: Uint8Array;
  anim: ViewerAnim | null;
  onFinishAnim?: (token: number) => void;
  highlightSet: Set<number>;
  selected: number | null;
  onStickerClick?: PuzzleViewerProps['onStickerClick'];
  onStickerContext?: (index: number) => void;
  onStickerHover?: (i: number | null) => void;
  autoRotate?: boolean;
}) {
  const stickerGeos = useMemo(() => getStickerGeometries(puzzle), [puzzle]);
  const tileGeos = useMemo(() => getStickerTileGeometries(puzzle), [puzzle]);
  const bodyGeos = useMemo(() => getBodyGeometries(puzzle), [puzzle]);
  const hasTiles = tileGeos.length > 0;
  const bodyMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#0c1224', roughness: 0.52, metalness: 0.28 }),
    [puzzle],
  );
  const animGroupRef = useRef<THREE.Group>(null);
  const downRef = useRef<{ x: number; y: number; btn: number } | null>(null);

  const animMove = anim ? puzzle.moveByName[anim.move] : null;
  const movingSet = useMemo(() => new Set<number>(animMove ? animMove.stickers : []), [animMove]);

  const handleDown = (i: number, e: ThreeEvent<PointerEvent>) => {
    downRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, btn: e.nativeEvent.button };
  };
  const handleUp = (i: number, e: ThreeEvent<PointerEvent>) => {
    const d = downRef.current;
    downRef.current = null;
    if (!d) return;
    if (Math.hypot(e.nativeEvent.clientX - d.x, e.nativeEvent.clientY - d.y) > 7) return;
    if (d.btn !== 0) return;
    onStickerClick?.(i, { shiftKey: e.nativeEvent.shiftKey, clientX: e.nativeEvent.clientX, clientY: e.nativeEvent.clientY });
  };
  const handleOver = (i: number) => onStickerHover?.(i);
  const handleOut = (i: number) => onStickerHover?.(null);
  const handleContext = (i: number, e: ThreeEvent<MouseEvent>) => {
    if (!onStickerContext) return;
    e.stopPropagation();
    e.nativeEvent.preventDefault();
    onStickerContext(i);
  };

  const renderSticker = (i: number, keyPrefix: string) => {
    const c = state[i];
    const unpainted = c === undefined || c >= puzzle.colors.length || c === UNPAINTED;
    const hex = unpainted ? UNPAINTED_COLOR : puzzle.colors[c].hex;
    const isSel = selected === i;
    const isHi = highlightSet.has(i);
    const emissive = isSel ? '#38bdf8' : isHi ? '#fb7185' : unpainted ? '#0f172a' : '#000000';
    const intensity = isSel ? 0.85 : isHi ? 0.75 : unpainted ? 0.35 : 0;
    return (
      <StickerMesh
        key={`${keyPrefix}-${i}`}
        index={i}
        geometry={stickerGeos[i]}
        color={hex}
        emissive={emissive}
        emissiveIntensity={intensity}
        opacity={unpainted ? 0.82 : 1}
        onDown={handleDown}
        onUp={handleUp}
        onOver={handleOver}
        onOut={handleOut}
        onContext={handleContext}
      />
    );
  };

  // Every sticker has its own dark backing tile (exact footprint): it must move with its sticker.
  const renderTile = (i: number, keyPrefix: string) =>
    hasTiles ? <mesh key={`${keyPrefix}-tile-${i}`} geometry={tileGeos[i]} material={bodyMat} /> : null;

  const staticIndices: number[] = [];
  const movingIndices: number[] = [];
  for (let i = 0; i < puzzle.stickers.length; i++) {
    if (movingSet.has(i)) movingIndices.push(i);
    else staticIndices.push(i);
  }
  // Stickers on the turning layer (including centre caps spinning in place) render
  // inside the animated group; everything else stays outside.
  void animMove;

  return (
    <>
      <ambientLight intensity={0.85} />
      <hemisphereLight args={['#dbeafe', '#0b1020', 0.55]} />
      <directionalLight position={[7, 11, 9]} intensity={2.1} />
      <directionalLight position={[-8, -5, -7]} intensity={0.55} color="#93c5fd" />
      <directionalLight position={[-4, 3, 8]} intensity={0.5} color="#c4b5fd" />

      {bodyGeos.map((g, i) => (
        <mesh key={`body-${i}`} geometry={g} material={bodyMat} />
      ))}

      <AnimatedGroup puzzle={puzzle} anim={anim} groupRef={animGroupRef} onFinish={onFinishAnim}>
        {movingIndices.map((i) => renderTile(i, 'a'))}
        {movingIndices.map((i) => renderSticker(i, 'a'))}
      </AnimatedGroup>
      <group>
        {staticIndices.map((i) => renderTile(i, 's'))}
        {staticIndices.map((i) => renderSticker(i, 's'))}
      </group>

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.09}
        enablePan={false}
        rotateSpeed={0.82}
        zoomSpeed={0.85}
        minDistance={2.2}
        maxDistance={60}
        autoRotate={!!autoRotate && !anim}
        autoRotateSpeed={1.1}
      />
    </>
  );
}

export function PuzzleViewer(props: PuzzleViewerProps) {
  const { puzzle, state, anim, onFinishAnim, highlight, selected, onStickerClick, onStickerContext, onStickerHover, paintMode, autoRotate, className, overlay } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const highlightSet = useMemo(() => new Set(highlight ?? []), [highlight]);

  const camera = useMemo(() => {
    const d = puzzle.cameraDir;
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    const dist = puzzle.cameraDistance * 0.82;
    return {
      position: [(d[0] / l) * dist, (d[1] / l) * dist, (d[2] / l) * dist] as [number, number, number],
      fov: 40,
      near: 0.1,
      far: 200,
    };
  }, [puzzle]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (hover !== null) el.style.cursor = paintMode || onStickerClick ? 'pointer' : 'default';
    else el.style.cursor = 'grab';
  }, [hover, paintMode, onStickerClick]);

  const hoverCb = (i: number | null) => {
    setHover(i);
    onStickerHover?.(i);
  };

  return (
    <div
      ref={wrapRef}
      className={`viewer-canvas relative overflow-hidden ${className ?? ''}`}
      style={{ touchAction: 'none', cursor: 'grab' }}
    >
      {overlay && <div className="pointer-events-none absolute inset-0 z-10">{overlay}</div>}
      <Canvas
        frameloop={anim || autoRotate ? 'always' : 'demand'}
        key={puzzle.id}
        dpr={[1, 2]}
        camera={camera}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.05;
        }}
        style={{ position: 'absolute', inset: 0 }}
      >
        <PuzzleScene
          puzzle={puzzle}
          state={state}
          anim={anim ?? null}
          onFinishAnim={onFinishAnim}
          highlightSet={highlightSet}
          selected={selected ?? null}
          onStickerClick={onStickerClick}
          onStickerContext={onStickerContext}
          onStickerHover={hoverCb}
          autoRotate={autoRotate}
        />
      </Canvas>
    </div>
  );
}
