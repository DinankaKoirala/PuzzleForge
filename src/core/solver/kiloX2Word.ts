/**
 * Verified 141-move Kilominx word (in the app's own move names) that reproduces the
 * kilominx solver's whole-puzzle 180-degree rotation (x2). Checked by mapping the
 * resulting sticker state through the own-to-kilosolver isomorphism and comparing it
 * with applying the solver's x2 move to a solved state (and x2 twice = identity).
 */
export const KILO_X2_WORD: readonly string[] = [
  "FL2", "U'", "D2'", "FL'", "L2'", "D2", "L2", "F2", "D2", "F2'", "BR2", "D2'", "BR2'", "D2", "F2'", "L2'", "F2", "L2", "FR", "FL2", "L2'", "D'", "R", "BR2", "D", "L'", "BL", "L", "BR", "R", "B'", "BR2", "R", "DR", "BR'", "DR'", "BR2'", "R2'", "BR2", "BL", "DL'", "BL2'", "FL", "U2", "B2", "BL", "FL2'", "FR2'", "U2", "FL2'", "F'", "FL2", "F", "FL2", "FR2", "FL'", "DL'", "B'", "DL", "FL'", "R2'", "U'", "B2'", "U", "B2", "R", "B2'", "BR", "B", "BR'", "R2", "B'", "U'", "B'", "R'", "FR'", "R", "B2", "R", "U'", "FR", "U2'", "FR2'", "U2", "R2'", "B", "U'", "B'", "U2'", "R'", "U", "FR2", "R2", "FR2'", "U", "FR2'", "R'", "U'", "R", "U", "R2'", "FR2", "R2'", "BR'", "DR'", "FR2'", "DR", "BR", "DR'", "FR", "DR", "R", "FR'", "U", "FR2", "U'", "FR", "R'", "F'", "FR2", "F", "FR", "F'", "FR2", "F", "FL'", "U'", "R", "U", "FL", "U'", "R'", "U", "FR2", "F", "FR2'", "U'", "FR2", "F'", "FR2'", "U",
];
