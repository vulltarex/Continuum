import type { DailyStockPoint } from '@carbonclear/shared';

export interface InventorySimulationResult {
  dailyTimeline: DailyStockPoint[];
  downtimeDays: number;
  downtimeDayIndices: number[];
  minPreArrivalBufferT: number;
}

/**
 * Deterministic daily inventory simulator (Days 0..horizonDays-1).
 * Arrivals occur at start of day; deficit counts as a downtime day (never negative stock).
 * Owned by Claude 2 Pro (Optimization & Reliability Engineer).
 */
export function simulateInventory(
  initialStockT: number,
  dailyConsumptionT: number,
  horizonDays: number,
  deliveries: Array<{ etaDay: number; qtyT: number }>,
): InventorySimulationResult {
  assertNonNegativeInt(initialStockT, 'initialStockT');
  assertNonNegativeInt(dailyConsumptionT, 'dailyConsumptionT');
  assertNonNegativeInt(horizonDays, 'horizonDays');
  const arrivalsByDay = new Map<number, number>();
  for (const d of deliveries) {
    assertNonNegativeInt(d.etaDay, 'delivery.etaDay');
    assertNonNegativeInt(d.qtyT, 'delivery.qtyT');
    arrivalsByDay.set(d.etaDay, (arrivalsByDay.get(d.etaDay) ?? 0) + d.qtyT);
  }

  let stock = initialStockT;
  const dailyTimeline: DailyStockPoint[] = [];
  const downtimeDayIndices: number[] = [];
  let minPreArrivalBufferT = initialStockT;

  for (let day = 0; day < horizonDays; day++) {
    const arrivalsT = arrivalsByDay.get(day) ?? 0;
    if (arrivalsT > 0 && day > 0) {
      minPreArrivalBufferT = Math.min(minPreArrivalBufferT, stock);
    }
    const startStockT = stock + arrivalsT;
    const servedT = Math.min(startStockT, dailyConsumptionT);
    const deficitT = dailyConsumptionT - servedT;
    if (deficitT > 0) {
      downtimeDayIndices.push(day);
    }
    const endStockT = startStockT - servedT;
    dailyTimeline.push({ day, arrivalsT, startStockT, servedT, deficitT, endStockT });
    stock = endStockT;
  }

  return {
    dailyTimeline,
    downtimeDays: downtimeDayIndices.length,
    downtimeDayIndices,
    minPreArrivalBufferT,
  };
}

function assertNonNegativeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`INVALID_INVENTORY_INPUT: ${label}=${String(value)} must be a non-negative integer`);
  }
}
