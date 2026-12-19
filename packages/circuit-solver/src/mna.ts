/**
 * Dense MNA solve with scaled partial pivoting. The matrices in teaching
 * circuits are small; dense elimination is deterministic and fast enough while
 * avoiding an extra runtime dependency.
 */
export function solveLinearSystem(
  matrix: Float64Array,
  rhs: Float64Array,
  size: number,
): Float64Array | null {
  if (size === 0) return new Float64Array(0);
  const scale = new Float64Array(size);
  for (let row = 0; row < size; row += 1) {
    let max = 0;
    const base = row * size;
    for (let column = 0; column < size; column += 1) {
      const value = Math.abs(matrix[base + column]);
      if (value > max) max = value;
    }
    if (!(max > 0) || !Number.isFinite(max)) return null;
    scale[row] = max;
  }

  for (let column = 0; column < size; column += 1) {
    let pivotRow = -1;
    let bestRatio = 0;
    for (let row = column; row < size; row += 1) {
      const value = Math.abs(matrix[row * size + column]);
      if (value === 0) continue;
      const ratio = value / scale[row];
      if (ratio > bestRatio) {
        bestRatio = ratio;
        pivotRow = row;
      }
    }
    if (pivotRow < 0 || bestRatio <= 1e-14) return null;
    if (pivotRow !== column) {
      const rowA = column * size;
      const rowB = pivotRow * size;
      for (let index = 0; index < size; index += 1) {
        const temp = matrix[rowA + index];
        matrix[rowA + index] = matrix[rowB + index];
        matrix[rowB + index] = temp;
      }
      const tempB = rhs[column];
      rhs[column] = rhs[pivotRow];
      rhs[pivotRow] = tempB;
      const tempScale = scale[column];
      scale[column] = scale[pivotRow];
      scale[pivotRow] = tempScale;
    }

    const pivot = matrix[column * size + column];
    for (let row = column + 1; row < size; row += 1) {
      const factor = matrix[row * size + column] / pivot;
      if (factor === 0) continue;
      matrix[row * size + column] = 0;
      for (let index = column + 1; index < size; index += 1) {
        matrix[row * size + index] -= factor * matrix[column * size + index];
      }
      rhs[row] -= factor * rhs[column];
    }
  }

  const solution = new Float64Array(size);
  for (let row = size - 1; row >= 0; row -= 1) {
    let sum = rhs[row];
    for (let column = row + 1; column < size; column += 1) {
      sum -= matrix[row * size + column] * solution[column];
    }
    const value = sum / matrix[row * size + row];
    if (!Number.isFinite(value)) return null;
    solution[row] = value;
  }
  return solution;
}
