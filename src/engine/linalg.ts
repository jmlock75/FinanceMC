/**
 * Cholesky decomposition: returns lower-triangular L with L * L^T = matrix.
 * Used to turn independent normal draws into correlated asset returns.
 * Throws if the matrix is not symmetric positive definite (i.e. the
 * correlations entered are not internally consistent).
 */
export function cholesky(matrix: number[][]): number[][] {
  const n = matrix.length;
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      if (Math.abs(matrix[i][j] - matrix[j][i]) > 1e-9) {
        throw new Error('Correlation matrix must be symmetric.');
      }
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        // Allow a perfectly uncorrelated zero-variance case (sum ~ 0) with a tiny floor.
        if (sum < -1e-9) throw new Error('Correlations are inconsistent (matrix is not positive definite).');
        L[i][i] = Math.sqrt(Math.max(sum, 0));
      } else {
        L[i][j] = L[j][j] > 1e-12 ? sum / L[j][j] : 0;
      }
    }
  }
  return L;
}
