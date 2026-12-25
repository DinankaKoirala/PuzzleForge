import type { Vec2, Vec3 } from '../geom';

export type ColorDef = {
  key: string;
  name: string;
  hex: string;
};

export type FaceDef = {
  name: string;
  /** Outward unit normal. */
  normal: Vec3;
  /** Face-local +x axis (2D polygon x). */
  u: Vec3;
  /** Face-local +y axis (2D polygon y). u × v = normal. */
  v: Vec3;
  /** 3D origin of the face-local 2D coordinate system. */
  origin: Vec3;
  /** Sort order for camera-facing helpers. */
  index?: number;
};

export type StickerDef = {
  face: string;
  /** Color index in solved state. */
  color: number;
  /** 2D polygon in face-local coordinates. */
  poly: Vec2[];
  /** 3D center of the sticker (used for hit testing & raycasting). */
  pos: Vec3;
  normal: Vec3;
  /** Piece group id. */
  piece: number;
  /** Optional cubie coordinate for cube-like puzzles. */
  cubie?: Vec3;
};

export type PieceKind = 'corner' | 'edge' | 'center' | 'wing' | 'midge' | 'tip' | 'other';

export type PieceDef = {
  id: number;
  name: string;
  kind: PieceKind;
  /** Indices of the stickers that belong to this piece in the solved state. */
  stickers: number[];
  /** Color indices (sorted) that uniquely identify the piece. */
  colors: number[];
};

export type MoveDef = {
  name: string;
  /** Quantum name without amount suffix, e.g. "R", "Rw", "UFR", "2R". */
  base: string;
  /** Amount in clockwise steps (1..order-1). */
  amount: number;
  /** Order of the move (2, 3, 4, 5...). */
  order: number;
  /** Cancellation group: moves in the same family act on the same layers. */
  family: string;
  /** perm[src] = dst */
  perm: Int32Array;
  /** Rotation axis (unit) of the animation. */
  axis: Vec3;
  /** Total rotation angle in radians (right-hand rule, includes sign). */
  angle: number;
  /**
   * Sticker indices carried by the rotating layer for animation. This includes
   * face-centre caps that spin in place (their `perm` entry is unchanged), so
   * every sticker physically attached to a turning layer animates with it.
   */
  stickers: number[];
  /** True for slice moves that are not outer face turns (used by notation/pruning). */
  slice?: boolean;
  /** Castle move (2 layers) etc. */
  wide?: boolean;
};

export type FaceOutline = {
  name: string;
  poly: Vec2[];
};

export type NetDef = {
  width: number;
  height: number;
  faces: FaceOutline[];
  stickers: { index: number; poly: Vec2[] }[];
};

export type BodyDef = {
  shape: 'box' | 'tetrahedron' | 'dodecahedron' | 'icosahedron' | 'octahedron';
  /** For box: [sx, sy, sz]; for polyhedra: outer radius of the body mesh. */
  size: Vec3 | number;
};

export type PuzzleFamily = 'cube' | 'cuboid' | 'tetra' | 'octa' | 'dodeca';

export type PuzzleDef = {
  id: string;
  name: string;
  shortName: string;
  family: PuzzleFamily;
  size?: number;
  description: string;
  colors: ColorDef[];
  faces: FaceDef[];
  stickers: StickerDef[];
  pieces: PieceDef[];
  moves: MoveDef[];
  moveByName: Record<string, MoveDef>;
  net: NetDef;
  body: BodyDef;
  /** Unit vector of the preferred default camera direction. */
  cameraDir: Vec3;
  cameraDistance: number;
  /** Faces that are considered the "U/D" reference or color scheme notes. */
  meta: Record<string, unknown>;
};

export type StickerState = Uint8Array;

export type SolverMethod =
  | 'kociemba'
  | 'void-kociemba'
  | 'ida-star-table'
  | 'bidirectional-bfs'
  | 'reduction'
  | 'macro-piecewise'
  | 'megaminx-sgs';

export type Solution = {
  moves: string[];
  method: SolverMethod;
  ms: number;
  optimal?: boolean;
  phases?: { name: string; moves: string[] }[];
  notes?: string;
};
