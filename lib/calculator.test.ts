/**
 * Tests for the matrix calculator + curve-intersection finder in
 * lib/calculator.ts (Dec 5, job 5):
 *  - matrix add / multiply / determinant / inverse (2×2 and 3×3),
 *    with a singular matrix reported honestly (no inverse) instead
 *    of a faked result.
 *  - findIntersections: y=x² vs y=x → (0,0) and (1,1); parallel lines
 *    → no intersections, stated honestly; identical functions →
 *    infinitely many, stated honestly.
 * Run: npx tsc lib/calculator.test.ts --outDir /tmp/calculator-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/calculator-test/calculator.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  findIntersections,
  matrixAdd,
  matrixDeterminant,
  matrixInverse,
  matrixMultiply,
} from "./calculator";

function approx(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= tol;
}

function approxMatrix(a: number[][], b: number[][], tol = 1e-9): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, r) => row.every((v, c) => approx(v, b[r][c], tol)));
}

// --- matrix add -------------------------------------------------------
{
  const sum = matrixAdd([[1, 2], [3, 4]], [[5, 6], [7, 8]]);
  assert.equal(sum.ok, true);
  if (sum.ok) assert.deepEqual(sum.value, [[6, 8], [10, 12]]);
  const sum3 = matrixAdd(
    [[1, 0, 2], [0, 1, 0], [3, 0, 1]],
    [[1, 1, 1], [1, 1, 1], [1, 1, 1]]
  );
  assert.equal(sum3.ok, true);
  if (sum3.ok) assert.deepEqual(sum3.value, [[2, 1, 3], [1, 2, 1], [4, 1, 2]]);
  const mismatch = matrixAdd([[1, 2], [3, 4]], [[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  assert.equal(mismatch.ok, false);
  if (mismatch.ok === false) assert.match(mismatch.error, /same size/);
}

// --- matrix multiply --------------------------------------------------
{
  const prod = matrixMultiply([[1, 2], [3, 4]], [[2, 0], [1, 2]]);
  assert.equal(prod.ok, true);
  if (prod.ok) assert.deepEqual(prod.value, [[4, 4], [10, 8]]);
  // 3×3: identity leaves the other matrix unchanged.
  const id3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const m3 = [[2, -1, 0], [3, 5, 1], [0, 4, -2]];
  const prod3 = matrixMultiply(m3, id3);
  assert.equal(prod3.ok, true);
  if (prod3.ok) assert.deepEqual(prod3.value, m3);
  // 3×3 multiply, checked by hand: [[1,2,3],[0,1,4],[5,6,0]] × [[1,0,0],[0,1,0],[0,0,1]] is itself;
  // [[1,2],[3,4]] × [[5,6],[7,8]] = [[19,22],[43,50]].
  const prod2 = matrixMultiply([[1, 2], [3, 4]], [[5, 6], [7, 8]]);
  assert.equal(prod2.ok, true);
  if (prod2.ok) assert.deepEqual(prod2.value, [[19, 22], [43, 50]]);
}

// --- determinant ------------------------------------------------------
{
  const d2 = matrixDeterminant([[4, 6], [3, 8]]);
  assert.equal(d2.ok, true);
  if (d2.ok) assert.equal(d2.value, 14);
  // det [[6,1,1],[4,-2,5],[2,8,7]] = 6·(-2·7−5·8) − 1·(4·7−5·2) + 1·(4·8−(−2)·2) = −324 − 18 + 36 = −306.
  const d3 = matrixDeterminant([[6, 1, 1], [4, -2, 5], [2, 8, 7]]);
  assert.equal(d3.ok, true);
  if (d3.ok) assert.equal(d3.value, -306);
  const singular = matrixDeterminant([[1, 2], [2, 4]]);
  assert.equal(singular.ok, true);
  if (singular.ok) assert.equal(singular.value, 0);
}

// --- inverse ----------------------------------------------------------
{
  const inv2 = matrixInverse([[4, 7], [2, 6]]);
  assert.equal(inv2.ok, true);
  if (inv2.ok) {
    // (1/10) · [[6,−7],[−2,4]] = [[0.6,−0.7],[−0.2,0.4]].
    assert.ok(approxMatrix(inv2.value, [[0.6, -0.7], [-0.2, 0.4]]));
    // Inverse times the original is the identity.
    const back = matrixMultiply([[4, 7], [2, 6]], inv2.value);
    assert.equal(back.ok, true);
    if (back.ok) assert.ok(approxMatrix(back.value, [[1, 0], [0, 1]]));
  }
  const inv3 = matrixInverse([[1, 2, 3], [0, 1, 4], [5, 6, 0]]);
  assert.equal(inv3.ok, true);
  if (inv3.ok) {
    const back = matrixMultiply([[1, 2, 3], [0, 1, 4], [5, 6, 0]], inv3.value);
    assert.equal(back.ok, true);
    if (back.ok) assert.ok(approxMatrix(back.value, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 1e-8));
  }
  // Singular matrices have no inverse — reported, not faked.
  const noInv2 = matrixInverse([[1, 2], [2, 4]]);
  assert.equal(noInv2.ok, false);
  if (noInv2.ok === false) assert.match(noInv2.error, /no inverse|singular/i);
  const noInv3 = matrixInverse([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  assert.equal(noInv3.ok, false);
  if (noInv3.ok === false) assert.match(noInv3.error, /no inverse|singular/i);
  const bad = matrixInverse([[1, 2, 3], [4, 5, 6]]);
  assert.equal(bad.ok, false);
}

// --- intersections: y = x² vs y = x → (0,0) and (1,1) ---------------
{
  const r = findIntersections("x^2", "x", -10, 10);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.identical, false);
    assert.equal(r.points.length, 2);
    assert.ok(approx(r.points[0].x, 0, 1e-6));
    assert.ok(approx(r.points[0].y, 0, 1e-6));
    assert.ok(approx(r.points[1].x, 1, 1e-6));
    assert.ok(approx(r.points[1].y, 1, 1e-6));
  }
}

// --- intersections: parallel lines → none, stated honestly -----------
{
  const r = findIntersections("2*x+1", "2*x+5", -10, 10);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.identical, false);
    assert.equal(r.points.length, 0);
  }
  // Distinct parallel lines in the other direction, too.
  const r2 = findIntersections("x+3", "x-2", -5, 5);
  assert.equal(r2.ok, true);
  if (r2.ok) assert.equal(r2.points.length, 0);
}

// --- intersections: identical functions → infinitely many -----------
{
  const r = findIntersections("x^2+2*x+1", "(x+1)^2", -10, 10);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.identical, true);
    assert.equal(r.points.length, 0);
  }
}

// --- intersections: sin(x) vs 0 over [-π, π] → −π, 0, π --------------
{
  const r = findIntersections("sin(x)", "0", -3.2, 3.2);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.identical, false);
    assert.equal(r.points.length, 3);
    assert.ok(approx(r.points[1].x, 0, 1e-6));
    assert.ok(approx(r.points[1].y, 0, 1e-6));
  }
}

// --- intersections: bad expression fails loudly -----------------------
{
  const r = findIntersections("foo(x)", "x", -10, 10);
  assert.equal(r.ok, false);
  const r2 = findIntersections("x^2", "x", 10, -10);
  assert.equal(r2.ok, false);
}

console.log("calculator.test.ts: all matrix + intersection tests passed");
