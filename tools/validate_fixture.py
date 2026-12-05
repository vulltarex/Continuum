#!/usr/bin/env python3
"""Independent stdlib-only V4 arithmetic validator for CarbonClear fixtures.

Usage:
    python tools/validate_fixture.py
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "fixtures"


def load_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def simulate_inventory(
    initial_stock_t: int,
    daily_consumption_t: int,
    horizon_days: int,
    deliveries: list[tuple[int, int]],
) -> tuple[int, list[int], int]:
    """Simulate days 0..horizon_days-1. Arrivals occur at start of day."""
    arrivals_by_day: dict[int, int] = {}
    for eta_day, qty_t in deliveries:
        arrivals_by_day[eta_day] = arrivals_by_day.get(eta_day, 0) + qty_t

    stock = initial_stock_t
    downtime_days: list[int] = []
    min_pre_arrival_buffer = initial_stock_t

    for day in range(horizon_days):
        if day in arrivals_by_day and day > 0:
            min_pre_arrival_buffer = min(min_pre_arrival_buffer, stock)
        stock += arrivals_by_day.get(day, 0)
        served = min(stock, daily_consumption_t)
        if served < daily_consumption_t:
            downtime_days.append(day)
        stock -= served

    return len(downtime_days), downtime_days, min_pre_arrival_buffer


def evaluate_plan(
    lines: list[dict[str, Any]],
    req: dict[str, Any],
    budget_cents: int | None = None,
) -> dict[str, Any]:
    cap = req["budgetCents"] if budget_cents is None else budget_cents
    ex_cbam = sum(line["qtyT"] * line["deliveredPriceCentsPerT"] for line in lines)
    cbam = sum(line["qtyT"] * line["estimatedCbamCentsPerT"] for line in lines)
    landed = ex_cbam + cbam
    dt_count, dt_indices, min_buf = simulate_inventory(
        req["initialStockT"],
        req["dailyConsumptionT"],
        req["horizonDays"],
        [(line["etaDay"], line["qtyT"]) for line in lines],
    )
    economic = landed + dt_count * req["downtimeCostCentsPerDay"]
    return {
        "exCbamCents": ex_cbam,
        "cbamCents": cbam,
        "landedCostCents": landed,
        "downtimeDays": dt_count,
        "downtimeDayIndices": dt_indices,
        "economicCostCents": economic,
        "withinBudget": landed <= cap,
        "continuity": dt_count == 0,
        "minPreArrivalBufferT": min_buf,
    }


def enumerate_two_supplier_plans(
    routes: list[dict[str, Any]],
    req: dict[str, Any],
    budget_cents: int | None = None,
) -> list[dict[str, Any]]:
    required_qty = req["requiredQtyT"]
    step = req["lotStepT"]
    deadline = req["deliveryDeadlineDay"]
    plans: list[dict[str, Any]] = []

    eligible = [r for r in routes if r["open"] and r["etaDay"] <= deadline]

    # Single-supplier plans
    for r in eligible:
        if r["minT"] <= required_qty <= min(r["maxT"], r["lotMaxT"]):
            line = {**r, "qtyT": required_qty}
            plans.append({"key": f"{r['routeId']}", "lines": [line], **evaluate_plan([line], req, budget_cents)})

    # Two-supplier plans (max 1 route per supplier, shared lot guard)
    for i in range(len(eligible)):
        for j in range(i + 1, len(eligible)):
            r1, r2 = eligible[i], eligible[j]
            if r1["supplierId"] == r2["supplierId"] or r1["lotId"] == r2["lotId"]:
                continue
            max1 = min(r1["maxT"], r1["lotMaxT"])
            max2 = min(r2["maxT"], r2["lotMaxT"])
            for q1 in range(r1["minT"], max1 + 1, step):
                q2 = required_qty - q1
                if q2 < r2["minT"] or q2 > max2 or q2 % step != 0:
                    continue
                if r1.get("requiresFullLotT") and q1 != r1["requiresFullLotT"]:
                    continue
                if r2.get("requiresFullLotT") and q2 != r2["requiresFullLotT"]:
                    continue
                l1 = {**r1, "qtyT": q1}
                l2 = {**r2, "qtyT": q2}
                key = f"{r1['routeId']}+{r2['routeId']}"
                if r1["supplierId"] != "B":
                    key = f"{r1['routeId']}+{r2['routeId']}_{q1}_{q2}"
                plans.append({"key": key, "lines": [l1, l2], **evaluate_plan([l1, l2], req, budget_cents)})

    return plans


def build_routes(peers: list[dict[str, Any]], b_price_override: int | None = None, b_max_override: int | None = None) -> list[dict[str, Any]]:
    routes: list[dict[str, Any]] = []
    for p in peers:
        lot_max = b_max_override if (p["supplierId"] == "B" and b_max_override is not None) else p["lotMaxT"]
        for r in p["routes"]:
            price = b_price_override if (p["supplierId"] == "B" and b_price_override is not None) else r["indicativeDeliveredPriceCentsPerT"]
            max_t = min(r["maxT"], lot_max)
            routes.append(
                {
                    "supplierId": p["supplierId"],
                    "lotId": p["lotId"],
                    "lotMaxT": lot_max,
                    "routeId": r["routeId"],
                    "etaDay": r["etaDay"],
                    "minT": r["minT"],
                    "maxT": max_t,
                    "open": r["open"],
                    "deliveredPriceCentsPerT": price,
                    "estimatedCbamCentsPerT": p["estimatedCbamCentsPerT"],
                }
            )
    return routes


def assert_eq(label: str, actual: Any, expected: Any) -> None:
    if actual != expected:
        raise AssertionError(f"MISMATCH [{label}]: actual={actual!r} != expected={expected!r}")


def main() -> None:
    buyer = load_json(FIXTURES / "buyer_fixture.json")
    expected = load_json(FIXTURES / "expected_results.json")
    peers = [
        load_json(FIXTURES / "peers" / "peer_B.json"),
        load_json(FIXTURES / "peers" / "peer_C.json"),
        load_json(FIXTURES / "peers" / "peer_D.json"),
    ]
    req = buyer["request"]

    # 1. Verify Manual Benchmark A
    bench = evaluate_plan([buyer["benchmarkA"]], req)
    for field in ("exCbamCents", "cbamCents", "landedCostCents", "downtimeDays", "downtimeDayIndices", "economicCostCents"):
        assert_eq(f"benchmarkA.{field}", bench[field], expected["benchmarkA"][field])

    # 2. Verify Pre-Bargain Discovery (B = €860/t)
    pre_plans = enumerate_two_supplier_plans(build_routes(peers), req)
    pre_by_key = {p["key"]: p for p in pre_plans}
    affordable_continuity_pre = [p for p in pre_plans if p["withinBudget"] and p["continuity"]]
    assert_eq("preBargain.affordableContinuityPlanCount", len(affordable_continuity_pre), expected["preBargain"]["affordableContinuityPlanCount"])

    for k, exp in expected["preBargain"]["plans"].items():
        actual = pre_by_key[k]
        for f in ("landedCostCents", "downtimeDays", "economicCostCents", "withinBudget", "continuity"):
            assert_eq(f"preBargain.{k}.{f}", actual[f], exp[f])

    # Internal max allowable price for B in B1+C2 to meet €380,000 budget
    c2_total = 300 * (68500 + 2500)
    max_b_price = (req["budgetCents"] - c2_total) // 200
    assert_eq("internalMaxBPriceCentsPerTForB1C2", max_b_price, expected["preBargain"]["internalMaxBPriceCentsPerTForB1C2"])

    # 3. Verify Post-Bargain (B = €820/t)
    post_plans = enumerate_two_supplier_plans(build_routes(peers, b_price_override=82000), req)
    post_by_key = {p["key"]: p for p in post_plans}
    for k, exp in expected["postBargainB820"]["plans"].items():
        actual = post_by_key[k]
        for f in ("exCbamCents", "cbamCents", "landedCostCents", "downtimeDays", "downtimeDayIndices", "economicCostCents", "withinBudget", "continuity"):
            assert_eq(f"postBargainB820.{k}.{f}", actual[f], exp[f])

    winners = sorted(
        [p for p in post_plans if p["withinBudget"] and p["continuity"]],
        key=lambda p: (p["economicCostCents"], p["landedCostCents"]),
    )
    assert_eq("postBargain.winnerCount", len(winners), 1)
    winner = winners[0]
    assert_eq("postBargain.winnerPlanKey", winner["key"], expected["postBargainB820"]["winnerPlanKey"])
    assert_eq(
        "postBargain.negotiatedSavingsCents",
        pre_by_key["B1+C2"]["landedCostCents"] - winner["landedCostCents"],
        expected["postBargainB820"]["negotiatedSavingsCents"],
    )
    assert_eq(
        "postBargain.netEconomicBenefitVsACents",
        bench["economicCostCents"] - winner["economicCostCents"],
        expected["postBargainB820"]["netEconomicBenefitVsACents"],
    )
    assert_eq(
        "postBargain.exCbamAdvantageD1OverC2Cents",
        post_by_key["B1+C2"]["exCbamCents"] - post_by_key["B1+D1"]["exCbamCents"],
        expected["postBargainB820"]["exCbamAdvantageD1OverC2Cents"],
    )
    assert_eq(
        "postBargain.withCbamAdvantageC2OverD1Cents",
        post_by_key["B1+D1"]["landedCostCents"] - post_by_key["B1+C2"]["landedCostCents"],
        expected["postBargainB820"]["withCbamAdvantageC2OverD1Cents"],
    )

    # 4. Q&A Edge Case: Budget = €370,000 -> fallback to B1+C1
    budget_370 = expected["edgeCases"]["budget370k"]["budgetCents"]
    plans_370 = enumerate_two_supplier_plans(build_routes(peers, b_price_override=82000), req, budget_cents=budget_370)
    affordable_370 = sorted(
        [p for p in plans_370 if p["withinBudget"]],
        key=lambda p: (not p["continuity"], p["economicCostCents"], p["landedCostCents"]),
    )
    best_370 = affordable_370[0]
    assert_eq("edgeCases.budget370k.winnerPlanKey", best_370["key"], expected["edgeCases"]["budget370k"]["winnerPlanKey"])
    assert_eq("edgeCases.budget370k.landedCostCents", best_370["landedCostCents"], expected["edgeCases"]["budget370k"]["landedCostCents"])
    assert_eq("edgeCases.budget370k.downtimeDays", best_370["downtimeDays"], expected["edgeCases"]["budget370k"]["downtimeDays"])
    assert_eq("edgeCases.budget370k.economicCostCents", best_370["economicCostCents"], expected["edgeCases"]["budget370k"]["economicCostCents"])
    assert_eq(
        "edgeCases.budget370k.netBenefitVsACents",
        bench["economicCostCents"] - best_370["economicCostCents"],
        expected["edgeCases"]["budget370k"]["netBenefitVsACents"],
    )

    # 5. Q&A Edge Case: Peer B max = 150 t -> 0 continuity plans, fallback C2+D1
    plans_b150 = enumerate_two_supplier_plans(build_routes(peers, b_price_override=82000, b_max_override=150), req)
    continuity_b150 = [p for p in plans_b150 if p["continuity"]]
    assert_eq("edgeCases.peerBMax150t.continuityPlanCount", len(continuity_b150), expected["edgeCases"]["peerBMax150t"]["continuityPlanCount"])
    fallback_b150 = sorted(
        [p for p in plans_b150 if p["withinBudget"]],
        key=lambda p: (p["economicCostCents"], p["landedCostCents"]),
    )[0]
    assert_eq("edgeCases.peerBMax150t.bestFallbackPlanKey", fallback_b150["key"], expected["edgeCases"]["peerBMax150t"]["bestFallbackPlanKey"])
    assert_eq("edgeCases.peerBMax150t.bestFallbackLandedCostCents", fallback_b150["landedCostCents"], expected["edgeCases"]["peerBMax150t"]["bestFallbackLandedCostCents"])
    assert_eq("edgeCases.peerBMax150t.bestFallbackDowntimeDays", fallback_b150["downtimeDays"], expected["edgeCases"]["peerBMax150t"]["bestFallbackDowntimeDays"])
    assert_eq("edgeCases.peerBMax150t.bestFallbackEconomicCostCents", fallback_b150["economicCostCents"], expected["edgeCases"]["peerBMax150t"]["bestFallbackEconomicCostCents"])

    print("OK: All CarbonClear V4 fixture invariants verified (nominal, CBAM flip, €370k fallback, B=150t fallback).")


if __name__ == "__main__":
    main()
