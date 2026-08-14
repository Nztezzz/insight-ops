/** Simple linear regression (least squares) over index-based x values (0..n-1). */
export interface LinearFit {
  slope: number;
  intercept: number;
  r2: number;
}

export function linearRegression(values: number[]): LinearFit {
  const n = values.length;
  if (n < 2) return { slope: 0, intercept: values[0] ?? 0, r2: 0 };

  const xs = Array.from({ length: n }, (_, i) => i);
  const xMean = xs.reduce((a, b) => a + b, 0) / n;
  const yMean = values.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - xMean) * (values[i] - yMean);
    den += (xs[i] - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const predicted = slope * xs[i] + intercept;
    ssRes += (values[i] - predicted) ** 2;
    ssTot += (values[i] - yMean) ** 2;
  }
  const r2 = ssTot === 0 ? 1 : 1 - ssRes / ssTot;

  return { slope, intercept, r2 };
}

/** Projects the fitted line `stepsAhead` indices beyond the last observed point. */
export function projectForward(fit: LinearFit, currentIndex: number, stepsAhead: number): number {
  return fit.slope * (currentIndex + stepsAhead) + fit.intercept;
}
