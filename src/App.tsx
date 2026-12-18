import { useEffect, useMemo, useRef, useState } from "react";
import { economy as economyConfig, machines, progression, resources } from "./content";
import { useGraphStore } from "./graph/store";
import { createSimulationState } from "./simulation/types";
import { tickSimulation } from "./simulation/engine";
import { dispatchPower } from "./power/engine";
import FactoryWorkspace from "./FactoryWorkspace";
import PowerWorkspace from "./PowerWorkspace";
import MarketWorkspace from "./MarketWorkspace";
import ManagementWorkspace from "./ManagementWorkspace";
import { getPowerNetworkStatus, removePowerNodeConnections } from "./power/network";
import { createPowerRuntimeState, DEFAULT_POWER_SETTINGS } from "./power/types";
import type { PowerSettings } from "./power/types";
import { availableImportCredits, createEconomyState, formatCreditBalance, settleElectricity } from "./economy/types";
import type { EconomyState } from "./economy/types";
import { buyResource, configureAutoSell, deliverWarehouseStock, getSellableMachineInventory, runAutomaticSales, sellResource, setAutoSellEnabled } from "./economy/market";

type Screen = "factory" | "power" | "market" | "management";

const navigation: { id: Screen; label: string; icon: string }[] = [
  { id: "factory", label: "Factory", icon: "⌂" },
  { id: "power", label: "Power House", icon: "ϟ" },
  { id: "market", label: "Market", icon: "¤" },
  { id: "management", label: "Management", icon: "⚗" }
];

const POWER_EQUIPMENT_IDS = new Set(["solar_panel", "solar_farm", "wind_turbine", "battery_bank"]);
const machineById = new Map(machines.map((m) => [m.id, m]));

function App() {
  const [screen, setScreen] = useState<Screen>("factory");
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [simulation, setSimulation] = useState(createSimulationState);
  const [powerSettings, setPowerSettings] = useState<PowerSettings>(DEFAULT_POWER_SETTINGS);
  const [powerRuntimeState, setPowerRuntimeState] = useState(createPowerRuntimeState);
  const [economyState, setEconomyState] = useState(() => createEconomyState(economyConfig.startingBalance));
  const [experience, setExperience] = useState(0);
  const [claimedMissionIds, setClaimedMissionIds] = useState<string[]>([]);
  const [marketResourceId, setMarketResourceId] = useState("iron_ore");
  const [marketQuantity, setMarketQuantity] = useState("10");
  const [marketSource, setMarketSource] = useState("warehouse");
  const [marketTargetNode, setMarketTargetNode] = useState("");
  const [marketNotice, setMarketNotice] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [buildNotice, setBuildNotice] = useState<{ kind: "success" | "error"; message: string } | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const graph = useGraphStore((state) => state.graph);
  const lastError = useGraphStore((state) => state.lastError);
  const addMachine = useGraphStore((state) => state.addMachine);
  const connect = useGraphStore((state) => state.connect);
  const disconnectEdge = useGraphStore((state) => state.disconnectEdge);
  const deleteNode = useGraphStore((state) => state.deleteNode);
  const toggleEnabled = useGraphStore((state) => state.toggleEnabled);
  const moveNode = useGraphStore((state) => state.move);
  const clearError = useGraphStore((state) => state.clearError);

  const graphRef = useRef(graph);
  const simulationRef = useRef(simulation);
  const powerRef = useRef(powerRuntimeState);
  const economyRef = useRef<EconomyState>(economyState);
  const powerSettingsRef = useRef(powerSettings);
  graphRef.current = graph;
  simulationRef.current = simulation;
  powerRef.current = powerRuntimeState;
  economyRef.current = economyState;
  powerSettingsRef.current = powerSettings;

  useEffect(() => {
    if (!simulationRunning) return;
    const timer = window.setInterval(() => {
      const currentGraph = graphRef.current;
      const previousPower = powerRef.current;
      const account = economyRef.current;
      const settings = powerSettingsRef.current;
      const powerNodeIds = currentGraph.nodes
        .filter((node) => POWER_EQUIPMENT_IDS.has(node.machineId))
        .map((node) => node.id);
      const network = getPowerNetworkStatus(powerNodeIds);
      const dispatchSettings = {
        ...settings,
        gridImportEnabled: settings.gridImportEnabled && network.gridImportConnected,
        gridExportEnabled: settings.gridExportEnabled && network.gridExportConnected
      };
      const dispatch = dispatchPower(currentGraph, simulationRef.current, previousPower, 0.25, dispatchSettings, {
        availableImportCredits: availableImportCredits(account),
        connectedPowerNodeIds: network.connectedEquipmentIds
      });
      const importedDelta = Math.max(0, dispatch.state.importedEnergyMwh - previousPower.importedEnergyMwh);
      const exportedDelta = Math.max(0, dispatch.state.exportedEnergyMwh - previousPower.exportedEnergyMwh);
      const tick = Math.round(dispatch.state.elapsedSeconds * 4);
      const settlement = settleElectricity(
        account,
        importedDelta,
        exportedDelta,
        settings.importPricePerMwh,
        settings.exportPricePerMwh,
        tick
      );
      economyRef.current = settlement.state;
      powerRef.current = dispatch.state;
      const nextSimulation = tickSimulation(currentGraph, simulationRef.current, 0.25, { poweredNodeIds: dispatch.poweredNodeIds });
      const automaticSales = runAutomaticSales(settlement.state, currentGraph, nextSimulation, tick);
      simulationRef.current = automaticSales.simulation;
      economyRef.current = automaticSales.state;
      setEconomyState(automaticSales.state);
      setPowerRuntimeState(dispatch.state);
      setSimulation(automaticSales.simulation);
    }, 250);
    return () => window.clearInterval(timer);
  }, [simulationRunning]);

  const placedMachines = useMemo(
    () => graph.nodes.map((node) => ({ node, machine: machineById.get(node.machineId) })).filter((item) => item.machine),
    [graph.nodes]
  );
  const powerEquipment = useMemo(
    () => machines.filter((machine) => POWER_EQUIPMENT_IDS.has(machine.id)),
    []
  );
  const powerNodes = useMemo(
    () => placedMachines.filter(({ machine }) => machine?.sector === "power"),
    [placedMachines]
  );

  const totalProducedUnits = useMemo(
    () => Object.values(simulation.produced).reduce((sum, val) => sum + val, 0),
    [simulation.produced]
  );
  const totalSiteStock = useMemo(() => {
    let total = 0;
    for (const amt of Object.values(economyState.warehouseInventory)) total += amt;
    for (const nodeInv of Object.values(simulation.inventory)) {
      for (const amt of Object.values(nodeInv)) total += amt;
    }
    return total;
  }, [economyState.warehouseInventory, simulation.inventory]);

  const currentLevel = useMemo(() => {
    let active = progression.levels[0];
    for (const lvl of progression.levels) {
      if (experience >= lvl.experienceRequired) active = lvl;
      else break;
    }
    return active;
  }, [experience]);

  const purchaseAndPlaceMachine = (machineId: string, position: { x: number; y: number }) => {
    const machine = machineById.get(machineId);
    if (!machine) return;

    const account = economyRef.current;
    const costMilliCredits = Math.round(machine.buildCost * 1000);
    if (account.balanceMilliCredits < costMilliCredits) {
      setBuildNotice({ kind: "error", message: `Not installed: ${machine.name} needs ₡${machine.buildCost.toLocaleString("en-US")} and your balance is too low.` });
      return;
    }

    const previousNodeCount = useGraphStore.getState().graph.nodes.length;
    addMachine(machineId, position);
    const nextNodeCount = useGraphStore.getState().graph.nodes.length;
    if (nextNodeCount <= previousNodeCount) return;

    const nextAccount: EconomyState = {
      ...account,
      balanceMilliCredits: account.balanceMilliCredits - costMilliCredits,
      lifetimeExpenseMilliCredits: account.lifetimeExpenseMilliCredits + costMilliCredits
    };
    economyRef.current = nextAccount;
    setEconomyState(nextAccount);
    setBuildNotice({ kind: "success", message: `${machine.name} installed successfully. ₡${machine.buildCost.toLocaleString("en-US")} deducted.` });
  };

  const buildPowerEquipment = (machineId: string) => {
    const index = powerNodes.length;
    const isBattery = machineId === "battery_bank";
    const position = isBattery
      ? { x: 360, y: 360 + (index % 3) * 190 }
      : { x: 40 + (index % 2) * 240, y: 230 + Math.floor(index / 2) * 210 };
    purchaseAndPlaceMachine(machineId, position);
  };

  const marketResource = resources.find((resource) => resource.id === marketResourceId) ?? resources[0]!;
  const marketAmount = Number(marketQuantity);

  const updateAutoSellPolicy = (resourceId: string, patch: { enabled?: boolean; reserveQuantity?: number; minimumPrice?: number }) => {
    const updated = configureAutoSell(economyRef.current, resourceId, patch);
    economyRef.current = updated;
    setEconomyState(updated);
  };

  const toggleAutomaticSelling = () => {
    const updated = setAutoSellEnabled(economyRef.current, !economyRef.current.autoSellEnabled);
    economyRef.current = updated;
    setEconomyState(updated);
  };

  const performMarketBuy = () => {
    const tick = Math.floor(simulation.elapsedSeconds * 4) + economyState.ledger.length + 1;
    const result = buyResource(economyRef.current, marketResourceId, marketAmount, tick);
    if (!result.ok) {
      setMarketNotice({ kind: "error", message: result.error });
      return;
    }
    economyRef.current = result.state;
    setEconomyState(result.state);
    setMarketNotice({
      kind: "success",
      message: `Purchased ${marketAmount.toFixed(2)} ${marketResource.name} for ₡${result.totalCredits.toFixed(2)}. Stock is now in the central warehouse.`
    });
  };

  const performMarketSell = () => {
    const tick = Math.floor(simulation.elapsedSeconds * 4) + economyState.ledger.length + 1;
    const liveAvailable = marketSource === "warehouse"
      ? (economyRef.current.warehouseInventory[marketResourceId] ?? 0)
      : getSellableMachineInventory(
        { ...graph, nodes: graph.nodes.filter((node) => node.id === marketSource) },
        simulationRef.current,
        marketResourceId
      );
    const result = sellResource(economyRef.current, marketResourceId, marketAmount, liveAvailable, tick, marketSource);
    if (!result.ok) {
      setMarketNotice({ kind: "error", message: result.error });
      return;
    }
    if (marketSource !== "warehouse") {
      const nodeInventory = { ...(simulationRef.current.inventory[marketSource] ?? {}) };
      nodeInventory[marketResourceId] = Math.max(0, (nodeInventory[marketResourceId] ?? 0) - marketAmount);
      if (nodeInventory[marketResourceId] <= 1e-9) delete nodeInventory[marketResourceId];
      const nextSimulation = {
        ...simulationRef.current,
        inventory: { ...simulationRef.current.inventory, [marketSource]: nodeInventory }
      };
      simulationRef.current = nextSimulation;
      setSimulation(nextSimulation);
    }
    economyRef.current = result.state;
    setEconomyState(result.state);
    setMarketNotice({
      kind: "success",
      message: `Sold ${marketAmount.toFixed(2)} ${marketResource.name} for ₡${result.totalCredits.toFixed(2)}.`
    });
  };

  const performWarehouseDelivery = () => {
    const target = graph.nodes.find((node) => node.id === marketTargetNode);
    const machine = target ? machineById.get(target.machineId) : undefined;
    if (!target || !machine || !machine.ports.some((port) => port.direction === "input" && port.accepts.includes(marketResourceId))) {
      setMarketNotice({ kind: "error", message: "Choose a machine with a compatible input port for this resource." });
      return;
    }
    const current = simulationRef.current.inventory[target.id]?.[marketResourceId] ?? 0;
    if (current + marketAmount > 1000 + 1e-9) {
      setMarketNotice({ kind: "error", message: "The machine's local storage cannot fit that delivery." });
      return;
    }
    const delivery = deliverWarehouseStock(economyRef.current, marketResourceId, marketAmount, target.id);
    if (!delivery.ok) {
      setMarketNotice({ kind: "error", message: delivery.error });
      return;
    }
    const nextSimulation = {
      ...simulationRef.current,
      inventory: {
        ...simulationRef.current.inventory,
        [target.id]: { ...(simulationRef.current.inventory[target.id] ?? {}), [marketResourceId]: current + marketAmount }
      }
    };
    economyRef.current = delivery.state;
    simulationRef.current = nextSimulation;
    setEconomyState(delivery.state);
    setSimulation(nextSimulation);
    setMarketNotice({
      kind: "success",
      message: `Delivered ${marketAmount.toFixed(2)} ${marketResource.name} to ${machine.name} (${target.id}).`
    });
  };

  const handleClaimMission = (missionId: string, credits: number, xp: number) => {
    if (claimedMissionIds.includes(missionId)) return;
    const rewardMilli = Math.round(credits * 1000);
    const nextEconomy: EconomyState = {
      ...economyRef.current,
      balanceMilliCredits: economyRef.current.balanceMilliCredits + rewardMilli,
      lifetimeIncomeMilliCredits: economyRef.current.lifetimeIncomeMilliCredits + rewardMilli
    };
    economyRef.current = nextEconomy;
    setEconomyState(nextEconomy);
    setExperience((prev) => prev + xp);
    setClaimedMissionIds((prev) => [...prev, missionId]);
  };

  const netIncomeRate = economyState.lifetimeIncomeMilliCredits - economyState.lifetimeExpenseMilliCredits;
  const elapsedFormatted = `${Math.floor(simulation.elapsedSeconds)}s`;
  const clockFraction = ((simulation.elapsedSeconds % 10) / 10) * 100;
  const isCanvasScreen = screen === "factory" || screen === "power";

  const hudLeft = (
    <aside className="hud-top-left" aria-label="Factory status">
      <div className="hud-card hud-metrics-card">
        <div className="hud-stat-row">
          <span className="hud-stat-icon accent-amber">₡</span>
          <strong className="hud-stat-value">{formatCreditBalance(economyState.balanceMilliCredits)}</strong>
          <span className="hud-stat-rate">{netIncomeRate >= 0 ? "+" : "−"}₡{formatCreditBalance(Math.abs(netIncomeRate))}</span>
        </div>
        <div className="hud-stat-row">
          <span className="hud-stat-icon accent-cyan">Σ</span>
          <strong className="hud-stat-value">{totalProducedUnits.toFixed(0)}</strong>
          <span className="hud-stat-rate">{totalSiteStock.toFixed(1)} stock</span>
        </div>
      </div>

      <div className="hud-card hud-timer-card">
        <button
          className={`hud-timer-toggle ${simulationRunning ? "running" : ""}`}
          onClick={() => setSimulationRunning((r) => !r)}
          aria-label={simulationRunning ? "Pause simulation" : "Run simulation"}
          title={simulationRunning ? "Pause simulation" : "Run simulation"}
        >
          {simulationRunning ? "⏸" : "▶"}
        </button>
        <div className="hud-timer-body">
          <div className="hud-timer-row">
            <strong>{elapsedFormatted}</strong>
            <span>{powerRuntimeState.servedDemandMw.toFixed(1)}/{powerRuntimeState.totalDemandMw.toFixed(1)} MW</span>
          </div>
          <div className="hud-timer-track">
            <i style={{ width: `${simulationRunning ? Math.max(12, clockFraction) : 0}%` }} />
          </div>
        </div>
      </div>
    </aside>
  );

  const hudCenter = (
    <nav className="hud-top-center" aria-label="Main workspaces">
      {navigation.map((item) => (
        <button
          key={item.id}
          className={`hud-nav-btn ${screen === item.id ? "active" : ""}`}
          onClick={() => { setScreen(item.id); setLibraryOpen(false); }}
          aria-current={screen === item.id ? "page" : undefined}
          title={item.label}
        >
          <span className="hud-nav-icon" aria-hidden="true">{item.icon}</span>
          <span className="hud-nav-label">{item.label}</span>
        </button>
      ))}
    </nav>
  );

  const hudRight = (
    <aside className="hud-top-right" aria-label="Quick site actions">
      <button
        className={`hud-rail-btn ${screen === "factory" ? "active-amber" : ""}`}
        onClick={() => setScreen("factory")}
        aria-label="Center factory workspace"
        title="NODEWORKS Factory Canvas"
      >
        <span>N</span>
      </button>
      <button
        className="hud-rail-btn"
        onClick={() => setScreen("management")}
        title={`Level ${currentLevel.level} · ${currentLevel.title}`}
        aria-label="View progression and milestones"
      >
        <span>🏆</span>
      </button>
      <button
        className="hud-rail-btn"
        onClick={() => setScreen("power")}
        title={`Power Gen ${powerRuntimeState.totalGenerationMw.toFixed(1)} MW`}
        aria-label="Quick electrical grid"
      >
        <span>ϟ</span>
      </button>
      <button
        className="hud-rail-btn"
        onClick={() => setScreen("market")}
        title="Industrial Market"
        aria-label="Quick commodity desk"
      >
        <span>¤</span>
      </button>
    </aside>
  );

  return (
    <main className={`app-shell blueprint-shell ${isCanvasScreen ? "canvas-mode" : "panel-mode"}`}>
      {isCanvasScreen ? (
        <header className="canvas-topbar" aria-label="Factory controls">
          {hudLeft}
          {hudCenter}
          {hudRight}
        </header>
      ) : (
        <header className="panel-topbar">
          {hudLeft}
          {hudCenter}
          {hudRight}
        </header>
      )}

      {buildNotice && (
        <div className={`build-notice ${buildNotice.kind}`} role={buildNotice.kind === "success" ? "status" : "alert"}>
          <span aria-hidden="true">{buildNotice.kind === "success" ? "✓" : "!"}</span>
          <p>{buildNotice.message}</p>
          <button type="button" onClick={() => setBuildNotice(null)} aria-label="Dismiss installation notice">×</button>
        </div>
      )}

      {screen === "factory" ? (
        <FactoryWorkspace
          graph={graph}
          simulation={simulation}
          simulationRunning={simulationRunning}
          powerRuntimeState={powerRuntimeState}
          lastError={lastError}
          libraryOpen={libraryOpen}
          selectedNodeId={selectedNodeId}
          onSetLibraryOpen={setLibraryOpen}
          onToggleSimulation={() => setSimulationRunning((running) => !running)}
          onSelectNode={setSelectedNodeId}
          onAddMachine={purchaseAndPlaceMachine}
          onConnect={connect}
          onDisconnectEdge={disconnectEdge}
          onDeleteNode={deleteNode}
          onToggleEnabled={toggleEnabled}
          onMoveNode={moveNode}
          onClearError={clearError}
          onGoToPowerHouse={() => setScreen("power")}
        />
      ) : screen === "power" ? (
        <PowerWorkspace
          nodes={powerNodes}
          equipment={powerEquipment}
          powerRuntimeState={powerRuntimeState}
          powerSettings={powerSettings}
          economyState={economyState}
          simulationRunning={simulationRunning}
          onToggleSimulation={() => setSimulationRunning((running) => !running)}
          onUpdatePowerSettings={setPowerSettings}
          onInstall={buildPowerEquipment}
          onToggle={toggleEnabled}
          onMoveNode={moveNode}
          onDelete={(nodeId) => { removePowerNodeConnections(nodeId); deleteNode(nodeId); }}
        />
      ) : screen === "market" ? (
        <div className="blueprint-panel-page">
          <MarketWorkspace
            economyState={economyState}
            graph={graph}
            simulation={simulation}
            marketResourceId={marketResourceId}
            marketQuantity={marketQuantity}
            marketSource={marketSource}
            marketTargetNode={marketTargetNode}
            marketNotice={marketNotice}
            onChangeResourceId={(id) => { setMarketResourceId(id); setMarketNotice(null); }}
            onChangeQuantity={setMarketQuantity}
            onChangeSource={setMarketSource}
            onChangeTargetNode={setMarketTargetNode}
            onBuy={performMarketBuy}
            onSell={performMarketSell}
            onDeliver={performWarehouseDelivery}
            onToggleAutoSell={toggleAutomaticSelling}
            onUpdateAutoSellPolicy={updateAutoSellPolicy}
          />
        </div>
      ) : (
        <div className="blueprint-panel-page">
          <ManagementWorkspace
            graph={graph}
            simulation={simulation}
            powerRuntimeState={powerRuntimeState}
            economyState={economyState}
            experience={experience}
            claimedMissionIds={claimedMissionIds}
            onClaimMission={handleClaimMission}
          />
        </div>
      )}
    </main>
  );
}

export default App;
