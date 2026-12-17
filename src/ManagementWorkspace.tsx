import { useMemo } from "react";
import { machines, missions, progression, resources } from "./content";
import type { FactoryGraph } from "./graph/types";
import type { SimulationState } from "./simulation/types";
import type { PowerRuntimeState } from "./power/types";
import { formatCreditBalance, type EconomyState } from "./economy/types";
import { getMarketSellPrice } from "./economy/market";

interface ManagementWorkspaceProps {
  graph: FactoryGraph;
  simulation: SimulationState;
  powerRuntimeState: PowerRuntimeState;
  economyState: EconomyState;
  experience: number;
  claimedMissionIds: string[];
  onClaimMission: (missionId: string, credits: number, xp: number) => void;
}

const machineById = new Map(machines.map((m) => [m.id, m]));
const resourceById = new Map(resources.map((r) => [r.id, r]));

export default function ManagementWorkspace({
  graph,
  simulation,
  powerRuntimeState,
  economyState,
  experience,
  claimedMissionIds,
  onClaimMission
}: ManagementWorkspaceProps) {
  const currentLevelInfo = useMemo(() => {
    let active = progression.levels[0];
    for (const lvl of progression.levels) {
      if (experience >= lvl.experienceRequired) active = lvl;
      else break;
    }
    return active;
  }, [experience]);

  const soldByResource = useMemo(() => {
    const sold: Record<string, number> = {};
    for (const entry of economyState.ledger) {
      if (entry.category === "market-sale" && entry.resourceId && entry.quantity) {
        sold[entry.resourceId] = (sold[entry.resourceId] ?? 0) + entry.quantity;
      }
    }
    return sold;
  }, [economyState.ledger]);

  const totals = useMemo(() => {
    let machineCapEx = 0;
    let maintenancePerMin = 0;
    let totalCycles = 0;
    let factoryNodeCount = 0;
    let powerNodeCount = 0;

    for (const node of graph.nodes) {
      const m = machineById.get(node.machineId);
      if (m) {
        machineCapEx += m.buildCost;
        maintenancePerMin += m.maintenancePerMinute;
        if (m.sector === "power") powerNodeCount += 1;
        else factoryNodeCount += 1;
      }
      totalCycles += simulation.cyclesCompleted[node.id] ?? 0;
    }

    const machineStockByRes: Record<string, number> = {};
    for (const nodeInv of Object.values(simulation.inventory)) {
      for (const [resId, amt] of Object.entries(nodeInv)) {
        if (amt > 0) machineStockByRes[resId] = (machineStockByRes[resId] ?? 0) + amt;
      }
    }

    const activeResourceIds = new Set<string>([
      ...Object.keys(simulation.produced),
      ...Object.keys(simulation.transferred),
      ...Object.keys(machineStockByRes),
      ...Object.keys(economyState.warehouseInventory)
    ]);

    const rows = [...activeResourceIds]
      .map((resId) => {
        const produced = simulation.produced[resId] ?? 0;
        const transferred = simulation.transferred[resId] ?? 0;
        const inMachines = machineStockByRes[resId] ?? 0;
        const inWarehouse = economyState.warehouseInventory[resId] ?? 0;
        const totalStock = inMachines + inWarehouse;
        const unitSell = getMarketSellPrice(economyState, resId);
        const estValueMilli = Math.round(totalStock * unitSell * 1000);
        return {
          resourceId: resId,
          name: resourceById.get(resId)?.name ?? resId,
          produced,
          transferred,
          inMachines,
          inWarehouse,
          totalStock,
          estValueMilli
        };
      })
      .filter((row) => row.produced > 0 || row.transferred > 0 || row.totalStock > 0)
      .sort((a, b) => b.totalStock - a.totalStock || b.produced - a.produced);

    const grand = rows.reduce(
      (acc, r) => ({
        produced: acc.produced + r.produced,
        transferred: acc.transferred + r.transferred,
        inMachines: acc.inMachines + r.inMachines,
        inWarehouse: acc.inWarehouse + r.inWarehouse,
        totalStock: acc.totalStock + r.totalStock,
        estValueMilli: acc.estValueMilli + r.estValueMilli
      }),
      { produced: 0, transferred: 0, inMachines: 0, inWarehouse: 0, totalStock: 0, estValueMilli: 0 }
    );

    const netCashFlowMilli = economyState.lifetimeIncomeMilliCredits - economyState.lifetimeExpenseMilliCredits;
    const siteNetWorthMilli = economyState.balanceMilliCredits + grand.estValueMilli + machineCapEx * 1000;
    const netEnergyMwh = powerRuntimeState.exportedEnergyMwh - powerRuntimeState.importedEnergyMwh;
    const netElectricityMilli = economyState.lifetimeElectricityIncomeMilliCredits - economyState.lifetimeElectricityExpenseMilliCredits;

    return {
      machineCapEx,
      maintenancePerMin,
      totalCycles,
      factoryNodeCount,
      powerNodeCount,
      rows,
      grand,
      netCashFlowMilli,
      siteNetWorthMilli,
      netEnergyMwh,
      netElectricityMilli
    };
  }, [graph.nodes, simulation, economyState, powerRuntimeState]);

  return (
    <section className="management-screen">
      <div className="screen-heading">
        <div>
          <small className="eyebrow">SITE HEADQUARTERS · LEVEL {String(currentLevelInfo.level).padStart(2, "0")}</small>
          <h1>Factory Management</h1>
          <p>Complete production totals, inventory valuation, treasury cash flow, and operational milestones.</p>
        </div>
        <span className="phase-pill">CHAPTER {String(currentLevelInfo.chapter).padStart(2, "0")} · {currentLevelInfo.title.toUpperCase()}</span>
      </div>

      <div className="metric-grid">
        <Metric
          label="Cash balance"
          value={`₡${formatCreditBalance(economyState.balanceMilliCredits)}`}
          detail={`Site net worth ₡${formatCreditBalance(totals.siteNetWorthMilli)}`}
        />
        <Metric
          label="Installed machines"
          value={String(graph.nodes.length)}
          detail={`${totals.factoryNodeCount} production · ${totals.powerNodeCount} power`}
        />
        <Metric
          label="Connections"
          value={String(graph.edges.length)}
          detail={`${totals.grand.transferred.toFixed(1)} total units transferred`}
        />
        <Metric
          label="Lifetime net cash flow"
          value={`${totals.netCashFlowMilli < 0 ? "−" : ""}₡${formatCreditBalance(Math.abs(totals.netCashFlowMilli))}`}
          detail={`+₡${formatCreditBalance(economyState.lifetimeIncomeMilliCredits)} in · −₡${formatCreditBalance(economyState.lifetimeExpenseMilliCredits)} out`}
        />
        <Metric
          label="Total produced"
          value={totals.grand.produced.toFixed(1)}
          detail={`${totals.totalCycles} recipe cycles completed`}
        />
        <Metric
          label="Total stock stored"
          value={totals.grand.totalStock.toFixed(1)}
          detail={`Est. value ₡${formatCreditBalance(totals.grand.estValueMilli)}`}
        />
        <Metric
          label="Installed CapEx"
          value={`₡${totals.machineCapEx.toLocaleString("en-US")}`}
          detail={`Upkeep ₡${totals.maintenancePerMin.toLocaleString("en-US")}/min`}
        />
        <Metric
          label="Net electricity"
          value={`${totals.netEnergyMwh >= 0 ? "+" : ""}${totals.netEnergyMwh.toFixed(3)} MWh`}
          detail={`${totals.netElectricityMilli < 0 ? "−" : "+"}₡${formatCreditBalance(Math.abs(totals.netElectricityMilli))} power net`}
        />
      </div>

      <section className="management-totals-panel">
        <div className="ledger-heading">
          <div>
            <small className="eyebrow">RESOURCE LEDGER</small>
            <h2>Production & inventory totals</h2>
          </div>
          <span>{totals.rows.length} active resources</span>
        </div>

        {totals.rows.length ? (
          <div className="totals-table-wrap">
            <table className="totals-table">
              <thead>
                <tr>
                  <th>Resource</th>
                  <th>Produced</th>
                  <th>Transferred</th>
                  <th>In machines</th>
                  <th>In warehouse</th>
                  <th>Total stock</th>
                  <th>Est. value</th>
                </tr>
              </thead>
              <tbody>
                {totals.rows.map((row) => (
                  <tr key={row.resourceId}>
                    <td><strong>{row.name}</strong></td>
                    <td>{row.produced.toFixed(2)}</td>
                    <td>{row.transferred.toFixed(2)}</td>
                    <td>{row.inMachines.toFixed(2)}</td>
                    <td>{row.inWarehouse.toFixed(2)}</td>
                    <td><strong>{row.totalStock.toFixed(2)}</strong></td>
                    <td>₡{formatCreditBalance(row.estValueMilli)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Grand total</strong></td>
                  <td><strong>{totals.grand.produced.toFixed(2)}</strong></td>
                  <td><strong>{totals.grand.transferred.toFixed(2)}</strong></td>
                  <td><strong>{totals.grand.inMachines.toFixed(2)}</strong></td>
                  <td><strong>{totals.grand.inWarehouse.toFixed(2)}</strong></td>
                  <td><strong>{totals.grand.totalStock.toFixed(2)}</strong></td>
                  <td><strong>₡{formatCreditBalance(totals.grand.estValueMilli)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="ledger-empty">
            No resource activity recorded yet. Place machines in Factory or purchase materials in Market to populate live totals.
          </p>
        )}
      </section>

      <section className="management-totals-panel">
        <div className="ledger-heading">
          <div>
            <small className="eyebrow">OPERATIONAL MILESTONES</small>
            <h2>Missions & progression</h2>
          </div>
          <span>{experience} XP · {claimedMissionIds.length} / {missions.length} claimed</span>
        </div>
        <div className="mission-list">
          {missions.map((mission) => {
            const claimed = claimedMissionIds.includes(mission.id);
            const objective = mission.objectives[0];
            const currentAmount = objective
              ? objective.type === "sell"
                ? (soldByResource[objective.targetId] ?? 0)
                : (simulation.produced[objective.targetId] ?? 0)
              : 0;
            const targetAmount = objective?.amount ?? 1;
            const pct = Math.min(100, (currentAmount / targetAmount) * 100);
            const complete = currentAmount + 1e-9 >= targetAmount;
            return (
              <article className={`mission-card ${claimed ? "claimed" : ""}`} key={mission.id}>
                <div className="mission-card-top">
                  <div>
                    <strong>{mission.name}</strong>
                    <p>{mission.description}</p>
                  </div>
                  <span className="mission-reward">+₡{mission.rewards.credits} · +{mission.rewards.experience} XP</span>
                </div>
                <div className="mission-progress-row">
                  <div className="mission-track"><i style={{ width: `${pct}%` }} /></div>
                  <span>{Math.min(currentAmount, targetAmount).toFixed(1)} / {targetAmount} {objective?.targetId.replaceAll("_", " ")}</span>
                  {claimed ? (
                    <span className="mission-claimed-label">Claimed</span>
                  ) : (
                    <button
                      className="mission-claim-button"
                      disabled={!complete}
                      onClick={() => onClaimMission(mission.id, mission.rewards.credits, mission.rewards.experience)}
                    >
                      {complete ? "Claim reward" : "In progress"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </section>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="metric-card">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </article>
  );
}
