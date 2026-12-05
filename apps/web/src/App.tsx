import { TopBar } from './components/TopBar.js';
import { IncidentPanel } from './components/IncidentPanel.js';
import { AgentTimelineFeed } from './components/AgentTimelineFeed.js';
import { PlanComparisonTable } from './components/PlanComparisonTable.js';
import { InventoryChart } from './components/InventoryChart.js';
import { HitlApprovalCard } from './components/HitlApprovalCard.js';
import { AuditDrawer } from './components/AuditDrawer.js';
import { useCarbonClearRun } from './state/useCarbonClearRun.js';

/**
 * CarbonClear 1280×720 Projector-First Control Room Shell.
 * Owned by Dev 4 (Issue #5). Consumes useCarbonClearRun (Dev 3 · Issue #4).
 */
export function App() {
  const session = useCarbonClearRun();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <TopBar state={session.state} />
      <main className="grid grid-cols-12 gap-3 p-3 flex-1 max-w-[1280px] w-full mx-auto">
        <section className="col-span-5 flex flex-col gap-3">
          <IncidentPanel onTrigger={session.triggerRecovery} isStreaming={session.isStreaming} />
          <AgentTimelineFeed state={session.state} />
        </section>
        <section className="col-span-7 flex flex-col gap-3">
          <PlanComparisonTable state={session.state} />
          <InventoryChart state={session.state} />
          <HitlApprovalCard
            state={session.state}
            pendingInterrupt={session.pendingInterrupt}
            onDecision={session.submitApproval}
          />
          <AuditDrawer state={session.state} />
        </section>
      </main>
    </div>
  );
}
