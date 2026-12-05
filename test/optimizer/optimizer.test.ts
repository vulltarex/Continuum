import { describe, it, expect } from 'vitest';
import { simulateInventory } from '@carbonclear/optimizer';

describe('Optimizer & CBAM Engine (Issue #4 · Dev 3)', () => {
  it('simulates Baseline A (500 t Day 6) with exactly 4 downtime days (Days 2–5)', () => {
    const res = simulateInventory(100, 50, 12, [{ etaDay: 6, qtyT: 500 }]);
    expect(res.downtimeDays).toBe(4);
    expect(res.downtimeDayIndices).toEqual([2, 3, 4, 5]);
  });

  it('simulates B+C2 (200 t Day 1 + 300 t Day 5) with 0 downtime days and 50 t buffer before Day 5', () => {
    const res = simulateInventory(100, 50, 12, [
      { etaDay: 1, qtyT: 200 },
      { etaDay: 5, qtyT: 300 },
    ]);
    expect(res.downtimeDays).toBe(0);
    expect(res.minPreArrivalBufferT).toBe(50);
  });

  it.todo('reproduces all fixtures/expected_results.json nominal, CBAM flip, €370k and B=150t invariants');
  it.todo('prevents doubling shared C-LOT-EAF-2026 (300 t max) across C1 and C2');
});
