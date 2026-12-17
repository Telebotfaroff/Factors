import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent } from "react";
import type { GraphNode } from "./graph/types";
import type { MachineDefinition } from "./content/types";
import type { PowerRuntimeState, PowerSettings } from "./power/types";
import { formatCreditBalance, type EconomyState } from "./economy/types";
import {
  autoWirePowerNetwork,
  connectPowerNodes,
  disconnectPowerConnection,
  getPowerConnections,
  getPowerNetworkStatus,
  getPowerNodePositions,
  movePowerVirtualNode,
  subscribePowerNetwork,
  type PowerConnection,
  type PowerNodePosition
} from "./power/network";

interface PowerEquipmentNode {
  node: GraphNode;
  machine: MachineDefinition | undefined;
}

interface PowerWorkspaceProps {
  nodes: PowerEquipmentNode[];
  equipment: MachineDefinition[];
  powerRuntimeState: PowerRuntimeState;
  powerSettings: PowerSettings;
  economyState: EconomyState;
  simulationRunning: boolean;
  onToggleSimulation: () => void;
  onUpdatePowerSettings: (updater: (current: PowerSettings) => PowerSettings) => void;
  onInstall: (machineId: string) => void;
  onToggle: (nodeId: string) => void;
  onMoveNode: (nodeId: string, position: { x: number; y: number }) => void;
  onDelete: (nodeId: string) => void;
}

interface PowerWireDrag {
  nodeId: string;
  direction: "input" | "output";
  startClientX: number;
  startClientY: number;
  currentX: number;
  currentY: number;
  hoveredTarget: { nodeId: string; direction: "input" | "output" } | null;
}

const VIRTUAL_NODES = [
  { id: "grid-import", title: "Grid Import", subtitle: "Utility supply", kind: "utility", icon: "⇣", hasInput: false, hasOutput: true },
  { id: "power-bus", title: "Power Bus", subtitle: "Electrical hub", kind: "bus", icon: "ϟ", hasInput: true, hasOutput: true },
  { id: "factory-grid", title: "Factory Grid", subtitle: "Factory load", kind: "factory", icon: "▦", hasInput: true, hasOutput: false },
  { id: "grid-export", title: "Grid Export", subtitle: "Surplus buyer", kind: "utility", icon: "⇡", hasInput: true, hasOutput: false }
] as const;

const POWER_NODE_WIDTH = 224;

function capacityMwFor(machineId: string): number {
  if (machineId === "solar_panel") return 2;
  if (machineId === "solar_farm") return 5;
  if (machineId === "wind_turbine") return 3;
  return 0;
}

export default function PowerWorkspace({
  nodes,
  equipment,
  powerRuntimeState,
  powerSettings,
  economyState,
  simulationRunning,
  onToggleSimulation,
  onUpdatePowerSettings,
  onInstall,
  onToggle,
  onMoveNode,
  onDelete
}: PowerWorkspaceProps) {
  const [source, setSource] = useState<string | null>(null);
  const [connections, setConnections] = useState<PowerConnection[]>(getPowerConnections);
  const [virtualPositions, setVirtualPositions] = useState<Record<string, PowerNodePosition>>(getPowerNodePositions);
  const [wireDrag, setWireDrag] = useState<PowerWireDrag | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 80, y: 110 });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [previewEquipmentId, setPreviewEquipmentId] = useState<string>(equipment[0]?.id ?? "solar_panel");
  const [detailsOpen, setDetailsOpen] = useState(false);

  const worldRef = useRef<HTMLDivElement | null>(null);
  const portRefs = useRef(new Map<string, HTMLButtonElement>());
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; panX: number; panY: number } | null>(null);
  const dragRef = useRef<{ kind: "virtual" | "equipment"; id: string; pointerId: number; startX: number; startY: number; nodeX: number; nodeY: number } | null>(null);

  useEffect(() => subscribePowerNetwork(() => {
    setConnections(getPowerConnections());
    setVirtualPositions(getPowerNodePositions());
  }), []);

  const status = useMemo(() => getPowerNetworkStatus(nodes.map(({ node }) => node.id)), [nodes, connections]);
  const connectedSet = useMemo(() => new Set(status.connectedEquipmentIds), [status.connectedEquipmentIds]);

  const totals = useMemo(() => {
    let installedGenerationMw = 0;
    let enabledGenerationMw = 0;
    let batteryBanks = 0;
    let storedMwh = 0;
    for (const { node } of nodes) {
      const cap = capacityMwFor(node.machineId);
      installedGenerationMw += cap;
      if (node.enabled) enabledGenerationMw += cap;
      if (node.machineId === "battery_bank") {
        batteryBanks += 1;
        storedMwh += powerRuntimeState.batteryEnergyMwh[node.id] ?? 0;
      }
    }
    return {
      installedGenerationMw,
      enabledGenerationMw,
      batteryBanks,
      batteryCapacityMwh: batteryBanks * 20,
      storedMwh
    };
  }, [nodes, powerRuntimeState.batteryEnergyMwh]);

  const nameFor = (id: string) =>
    nodes.find(({ node }) => node.id === id)?.machine?.name
    ?? VIRTUAL_NODES.find((node) => node.id === id)?.title
    ?? id;

  const nodeConnectionCount = (id: string) => connections.filter((edge) => edge.from === id || edge.to === id).length;

  const getNodePosition = (id: string): { x: number; y: number } => {
    if (virtualPositions[id]) return virtualPositions[id];
    const eq = nodes.find(({ node }) => node.id === id)?.node;
    if (eq) return { x: eq.x, y: eq.y };
    return { x: 40, y: 40 };
  };

  const setPortRef = (nodeId: string, direction: "input" | "output") => (el: HTMLButtonElement | null) => {
    const key = `${nodeId}:${direction}`;
    if (el) portRefs.current.set(key, el);
    else portRefs.current.delete(key);
  };

  const getPortWorldPos = (nodeId: string, direction: "input" | "output"): { x: number; y: number } => {
    const pos = getNodePosition(nodeId);
    const portEl = portRefs.current.get(`${nodeId}:${direction}`);
    if (portEl && portEl.offsetHeight > 0) {
      let offsetY = 0;
      let cursor: HTMLElement | null = portEl;
      while (cursor && !cursor.classList.contains("power-canvas-node")) {
        offsetY += cursor.offsetTop;
        cursor = cursor.offsetParent as HTMLElement | null;
      }
      return {
        x: direction === "output" ? pos.x + POWER_NODE_WIDTH : pos.x,
        y: pos.y + offsetY + portEl.offsetHeight / 2
      };
    }
    return {
      x: direction === "output" ? pos.x + POWER_NODE_WIDTH : pos.x,
      y: pos.y + (direction === "input" ? 96 : 132)
    };
  };

  const connectTarget = (target: string) => {
    if (!source || source === target) return;
    connectPowerNodes(source, target);
    setConnections(getPowerConnections());
    setSource(null);
  };

  const handlePortPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    nodeId: string,
    direction: "input" | "output"
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const pos = getPortWorldPos(nodeId, direction);
    setWireDrag({
      nodeId,
      direction,
      startClientX: event.clientX,
      startClientY: event.clientY,
      currentX: pos.x,
      currentY: pos.y,
      hoveredTarget: null
    });
  };

  useEffect(() => {
    if (!wireDrag) return;
    const onMove = (event: PointerEvent) => {
      const worldEl = worldRef.current;
      let worldX = wireDrag.currentX;
      let worldY = wireDrag.currentY;
      if (worldEl) {
        const rect = worldEl.getBoundingClientRect();
        worldX = (event.clientX - rect.left) / zoom;
        worldY = (event.clientY - rect.top) / zoom;
      }
      let hoveredTarget: { nodeId: string; direction: "input" | "output" } | null = null;
      const elements = document.elementsFromPoint(event.clientX, event.clientY);
      for (const el of elements) {
        const portBtn = el.closest<HTMLElement>("[data-power-node][data-power-dir]");
        if (!portBtn) continue;
        const targetNodeId = portBtn.dataset.powerNode!;
        const targetDir = portBtn.dataset.powerDir as "input" | "output";
        if (targetNodeId !== wireDrag.nodeId && targetDir !== wireDrag.direction) {
          hoveredTarget = { nodeId: targetNodeId, direction: targetDir };
          const snap = getPortWorldPos(targetNodeId, targetDir);
          worldX = snap.x;
          worldY = snap.y;
        }
        break;
      }
      setWireDrag((prev) => (prev ? { ...prev, currentX: worldX, currentY: worldY, hoveredTarget } : null));
    };

    const onUp = (event: PointerEvent) => {
      const dist = Math.hypot(event.clientX - wireDrag.startClientX, event.clientY - wireDrag.startClientY);
      const dragSource = wireDrag;
      setWireDrag(null);
      if (dist < 6) return;
      if (dragSource.hoveredTarget) {
        const fromId = dragSource.direction === "output" ? dragSource.nodeId : dragSource.hoveredTarget.nodeId;
        const toId = dragSource.direction === "output" ? dragSource.hoveredTarget.nodeId : dragSource.nodeId;
        connectPowerNodes(fromId, toId);
        setConnections(getPowerConnections());
        setSource(null);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  });

  const startNodeDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    kind: "virtual" | "equipment",
    id: string,
    x: number,
    y: number
  ) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { kind, id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, nodeX: x, nodeY: y };
  };

  const moveNodeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const nextX = drag.nodeX + (event.clientX - drag.startX) / zoom;
    const nextY = drag.nodeY + (event.clientY - drag.startY) / zoom;
    if (drag.kind === "virtual") movePowerVirtualNode(drag.id, nextX, nextY);
    else onMoveNode(drag.id, { x: nextX, y: nextY });
  };

  const endNodeDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(".power-network-node") || (event.target as HTMLElement).closest(".edge-chip")) return;
    panRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: pan.x, panY: pan.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPan({ x: drag.panX + event.clientX - drag.startX, y: drag.panY + event.clientY - drag.startY });
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId === event.pointerId) panRef.current = null;
  };

  const handleCanvasWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    event.preventDefault();
    setZoom((current) => Math.min(1.6, Math.max(0.45, current * (event.deltaY < 0 ? 1.08 : 0.92))));
  };

  const renderCircuitCable = (x1: number, y1: number, x2: number, y2: number) => {
    if (x2 >= x1 + 24) {
      const midX = (x1 + x2) / 2;
      return `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
    }
    const offset = 28;
    const midY = (y1 + y2) / 2;
    return `M ${x1} ${y1} L ${x1 + offset} ${y1} L ${x1 + offset} ${midY} L ${x2 - offset} ${midY} L ${x2 - offset} ${y2} L ${x2} ${y2}`;
  };

  const cableColorFor = (fromId: string, toId: string, energized: boolean) => {
    if (toId === "grid-export" || fromId === "grid-import") return "#38bdf8";
    if (toId.includes("battery") || fromId.includes("battery")) return "#a78bfa";
    return energized ? "#facc15" : "#ea7e23";
  };

  const isVirtualActive = (id: string) => {
    if (id === "factory-grid") return status.busConnected || status.connectedEquipmentIds.length > 0;
    if (id === "power-bus") return status.busConnected;
    if (id === "grid-import") return status.gridImportConnected && powerSettings.gridImportEnabled;
    if (id === "grid-export") return status.gridExportConnected && powerSettings.gridExportEnabled;
    return false;
  };

  const previewEquipment = equipment.find((m) => m.id === previewEquipmentId) ?? equipment[0];
  const powerTransactions = economyState.ledger.filter(
    (entry) => entry.category === "electricity-import" || entry.category === "electricity-export"
  );
  const netPowerAccountMilli =
    economyState.lifetimeElectricityIncomeMilliCredits - economyState.lifetimeElectricityExpenseMilliCredits;

  return (
    <section className="workspace blueprint-workspace power-workspace">
      {(source || wireDrag) && (
        <div className="floating-banners">
          <div className="connection-hint" role="status">
            {wireDrag
              ? "Drag onto a highlighted compatible port and release to wire."
              : `OUTPUT SELECTED (${nameFor(source!)}) · Choose an input port`}
            <button onClick={() => { setSource(null); setWireDrag(null); }}>Cancel</button>
          </div>
        </div>
      )}

      {/* Full-Bleed Power Blueprint Canvas */}
      <div
        className="factory-canvas graph-canvas power-graph-canvas blueprint-canvas"
        aria-label="Power House node canvas"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onWheel={handleCanvasWheel}
      >
        <div ref={worldRef} className="graph-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg className="graph-edges power-edges" aria-hidden="true">
            {connections.map((edge) => {
              const start = getPortWorldPos(edge.from, "output");
              const end = getPortWorldPos(edge.to, "input");
              const energized = connectedSet.has(edge.from) || isVirtualActive(edge.from);
              const color = cableColorFor(edge.from, edge.to, energized);
              return (
                <g key={edge.id} className={simulationRunning && energized ? "power-cable-energized" : "power-cable"}>
                  <path d={renderCircuitCable(start.x, start.y, end.x, end.y)} style={{ stroke: color }} />
                  <circle cx={start.x} cy={start.y} r={3.5} style={{ fill: color }} />
                  <polygon
                    points={`${end.x - 6},${end.y - 4} ${end.x},${end.y} ${end.x - 6},${end.y + 4}`}
                    style={{ fill: color }}
                  />
                </g>
              );
            })}
            {wireDrag && (() => {
              const start = getPortWorldPos(wireDrag.nodeId, wireDrag.direction);
              const d = wireDrag.direction === "output"
                ? renderCircuitCable(start.x, start.y, wireDrag.currentX, wireDrag.currentY)
                : renderCircuitCable(wireDrag.currentX, wireDrag.currentY, start.x, start.y);
              return (
                <g className="wire-preview power-wire-preview">
                  <path d={d} />
                  <circle cx={wireDrag.currentX} cy={wireDrag.currentY} r={4.5} />
                </g>
              );
            })()}
          </svg>

          {connections.map((edge) => {
            const start = getPortWorldPos(edge.from, "output");
            const end = getPortWorldPos(edge.to, "input");
            const midX = (start.x + end.x) / 2;
            const midY = (start.y + end.y) / 2;
            return (
              <div className="edge-chip power-edge-chip" key={`chip-${edge.id}`} style={{ left: midX, top: midY }}>
                <span>{nameFor(edge.from)} → {nameFor(edge.to)}</span>
                <button
                  type="button"
                  aria-label={`Disconnect cable ${nameFor(edge.from)} to ${nameFor(edge.to)}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    disconnectPowerConnection(edge.id);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}

          {VIRTUAL_NODES.map((virtual) => {
            const pos = virtualPositions[virtual.id] ?? { x: 40, y: 40 };
            const active = isVirtualActive(virtual.id);
            const canAcceptDragInput = wireDrag ? wireDrag.direction === "output" && wireDrag.nodeId !== virtual.id : Boolean(source && source !== virtual.id);
            const isSnapInput = wireDrag?.hoveredTarget?.nodeId === virtual.id && wireDrag.hoveredTarget.direction === "input";
            const isSnapOutput = wireDrag?.hoveredTarget?.nodeId === virtual.id && wireDrag.hoveredTarget.direction === "output";

            return (
              <article
                className={`power-network-node power-canvas-node circuit-node virtual-node ${virtual.id} ${virtual.kind} ${active ? "network-connected" : ""}`}
                key={virtual.id}
                data-node-id={virtual.id}
                style={{ left: pos.x, top: pos.y }}
              >
                <div
                  className="power-node-drag-handle"
                  onPointerDown={(event) => startNodeDrag(event, "virtual", virtual.id, pos.x, pos.y)}
                  onPointerMove={moveNodeDrag}
                  onPointerUp={endNodeDrag}
                  onPointerCancel={endNodeDrag}
                >
                  <div className="power-network-node-top">
                    <span className="power-node-icon">{virtual.icon}</span>
                    <span className="power-node-kind">
                      {virtual.kind === "bus" ? "DISTRIBUTION" : virtual.kind === "factory" ? "CONSUMER" : "UTILITY"}
                    </span>
                  </div>
                  <strong>{virtual.title}</strong>
                  <small>
                    {virtual.id === "power-bus"
                      ? `${totals.enabledGenerationMw.toFixed(1)} MW gen · ${status.busConnected ? "LINKED" : "UNLINKED"}`
                      : virtual.id === "factory-grid"
                        ? `${powerRuntimeState.servedDemandMw.toFixed(1)} / ${powerRuntimeState.totalDemandMw.toFixed(1)} MW`
                        : virtual.id === "grid-import"
                          ? `Limit ${powerSettings.importLimitMw} MW · ₡${powerSettings.importPricePerMwh}/MWh`
                          : `Limit ${powerSettings.exportLimitMw} MW · ₡${powerSettings.exportPricePerMwh}/MWh`}
                  </small>
                </div>

                {virtual.id === "grid-import" && (
                  <div className="power-node-inline-toggle">
                    <span>Import</span>
                    <button
                      type="button"
                      className={powerSettings.gridImportEnabled ? "power-toggle active" : "power-toggle"}
                      onClick={() => onUpdatePowerSettings((v) => ({ ...v, gridImportEnabled: !v.gridImportEnabled }))}
                    >
                      {powerSettings.gridImportEnabled ? "ON" : "OFF"}
                    </button>
                  </div>
                )}

                {virtual.id === "grid-export" && (
                  <div className="power-node-inline-toggle">
                    <span>Export</span>
                    <button
                      type="button"
                      className={powerSettings.gridExportEnabled ? "power-toggle active" : "power-toggle"}
                      onClick={() => onUpdatePowerSettings((v) => ({ ...v, gridExportEnabled: !v.gridExportEnabled }))}
                    >
                      {powerSettings.gridExportEnabled ? "ON" : "OFF"}
                    </button>
                  </div>
                )}

                {virtual.hasInput && (
                  <button
                    ref={setPortRef(virtual.id, "input")}
                    data-power-node={virtual.id}
                    data-power-dir="input"
                    className={`power-port input-port ${canAcceptDragInput ? "connect-ready" : ""} ${isSnapInput ? "port-snap-target" : ""}`}
                    aria-label={`Connect input on ${virtual.title}`}
                    onPointerDown={(event) => handlePortPointerDown(event, virtual.id, "input")}
                    onClick={() => connectTarget(virtual.id)}
                  >
                    ＋ INPUT
                  </button>
                )}
                {virtual.hasOutput && (
                  <button
                    ref={setPortRef(virtual.id, "output")}
                    data-power-node={virtual.id}
                    data-power-dir="output"
                    className={`power-port output-port ${source === virtual.id ? "selected" : ""} ${wireDrag?.direction === "input" && wireDrag.nodeId !== virtual.id ? "connect-ready" : ""} ${isSnapOutput ? "port-snap-target" : ""}`}
                    aria-label={`Connect output from ${virtual.title}`}
                    onPointerDown={(event) => handlePortPointerDown(event, virtual.id, "output")}
                    onClick={() => setSource(virtual.id)}
                  >
                    OUTPUT →
                  </button>
                )}
                <span className="power-node-connections">{nodeConnectionCount(virtual.id)} links</span>
              </article>
            );
          })}

          {nodes.map(({ node, machine }) => {
            const isBattery = node.machineId === "battery_bank";
            const outputReady = source === node.id;
            const connected = connectedSet.has(node.id);
            const canAcceptDragInput = wireDrag ? wireDrag.direction === "output" && wireDrag.nodeId !== node.id : Boolean(source && source !== node.id);
            const isSnapInput = wireDrag?.hoveredTarget?.nodeId === node.id && wireDrag.hoveredTarget.direction === "input";
            const isSnapOutput = wireDrag?.hoveredTarget?.nodeId === node.id && wireDrag.hoveredTarget.direction === "output";
            const capMw = capacityMwFor(node.machineId);
            const batteryEnergy = powerRuntimeState.batteryEnergyMwh[node.id] ?? 0;

            return (
              <article
                className={`power-network-node power-canvas-node circuit-node equipment-node ${connected ? "network-connected" : ""} ${node.enabled ? "" : "paused"}`}
                key={node.id}
                style={{ left: node.x, top: node.y }}
              >
                <div
                  className="power-node-drag-handle"
                  onPointerDown={(event) => startNodeDrag(event, "equipment", node.id, node.x, node.y)}
                  onPointerMove={moveNodeDrag}
                  onPointerUp={endNodeDrag}
                  onPointerCancel={endNodeDrag}
                >
                  <div className="power-network-node-top">
                    <span className="power-node-icon">{isBattery ? "🔋" : "ϟ"}</span>
                    <span className={node.enabled ? "node-state-on" : "node-state-off"}>{node.enabled ? "ONLINE" : "PAUSED"}</span>
                  </div>
                  <strong>{machine?.name ?? node.machineId}</strong>
                  <small>
                    {node.id} · {isBattery ? `${batteryEnergy.toFixed(2)} / 20 MWh` : `${capMw} MW`}
                  </small>
                </div>

                {isBattery && (
                  <div className="battery-track">
                    <i style={{ width: `${Math.min(100, (batteryEnergy / 20) * 100)}%` }} />
                  </div>
                )}

                <div className="power-node-ports">
                  {isBattery && (
                    <button
                      ref={setPortRef(node.id, "input")}
                      data-power-node={node.id}
                      data-power-dir="input"
                      className={`power-port input-port ${canAcceptDragInput ? "connect-ready" : ""} ${isSnapInput ? "port-snap-target" : ""}`}
                      aria-label={`Connect charge input on ${machine?.name ?? node.machineId}`}
                      onPointerDown={(event) => handlePortPointerDown(event, node.id, "input")}
                      onClick={() => connectTarget(node.id)}
                    >
                      ＋ CHARGE INPUT
                    </button>
                  )}
                  <button
                    ref={setPortRef(node.id, "output")}
                    data-power-node={node.id}
                    data-power-dir="output"
                    className={`power-port output-port ${outputReady ? "selected" : ""} ${wireDrag?.direction === "input" && wireDrag.nodeId !== node.id ? "connect-ready" : ""} ${isSnapOutput ? "port-snap-target" : ""}`}
                    aria-label={`Connect output from ${machine?.name ?? node.machineId}`}
                    onPointerDown={(event) => handlePortPointerDown(event, node.id, "output")}
                    onClick={() => setSource(node.id)}
                  >
                    {isBattery ? "DISCHARGE OUTPUT →" : "GENERATION OUTPUT →"}
                  </button>
                </div>
                <div className="power-node-actions">
                  <span>{nodeConnectionCount(node.id)} links</span>
                  <button onClick={() => onToggle(node.id)}>{node.enabled ? "Pause" : "Resume"}</button>
                  <button onClick={() => onDelete(node.id)} aria-label={`Remove ${machine?.name ?? node.machineId}`}>Remove</button>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Bottom-Left Canvas Controls */}
      <div className="hud-bottom-left" aria-label="Power canvas zoom controls">
        <button
          className={`hud-tool-btn ${simulationRunning ? "active-green" : "active-amber"}`}
          onClick={onToggleSimulation}
          aria-label={simulationRunning ? "Pause simulation" : "Run simulation"}
          title={simulationRunning ? "Pause simulation" : "Run simulation"}
        >
          {simulationRunning ? "Ⅱ" : "▶"}
        </button>
        <button className="hud-tool-btn" onClick={() => setZoom((v) => Math.max(0.45, Number((v - 0.1).toFixed(2))))} aria-label="Power zoom out" title="Zoom out">−</button>
        <span className="hud-zoom-readout">{Math.round(zoom * 100)}%</span>
        <button className="hud-tool-btn" onClick={() => setZoom((v) => Math.min(1.6, Number((v + 0.1).toFixed(2))))} aria-label="Power zoom in" title="Zoom in">＋</button>
        <button className="hud-tool-btn" onClick={() => { setZoom(1); setPan({ x: 80, y: 110 }); }} aria-label="Reset power view" title="Reset view">◎</button>
      </div>

      {/* Bottom-Center Power Actions Dock */}
      <div className="hud-bottom-center power-dock-actions">
        <button
          className={`hud-add-node-btn ${pickerOpen ? "open" : ""}`}
          onClick={() => { setPickerOpen((v) => !v); setDetailsOpen(false); }}
          aria-label="Open power equipment picker"
        >
          <span className="hud-add-icon" aria-hidden="true">＋</span>
          <span>Add Equipment</span>
        </button>
        <button
          className="hud-autowire-btn"
          onClick={() => autoWirePowerNetwork(nodes.map(({ node }) => ({ id: node.id, machineId: node.machineId })))}
        >
          ⚡ Auto-wire grid
        </button>
      </div>

      {/* Bottom-Right Power Status & Grid Account Drawer Toggle */}
      <div className="hud-bottom-right">
        <span className="hud-coord-pill">
          {totals.enabledGenerationMw.toFixed(1)} MW · {status.connectedEquipmentIds.length}/{nodes.length}
        </span>
        <button
          className={`hud-tool-btn ${detailsOpen ? "active-amber" : ""}`}
          onClick={() => { setDetailsOpen((v) => !v); setPickerOpen(false); }}
          aria-label="Toggle grid and treasury drawer"
          title="Grid settings & electricity ledger"
        >
          ⚙
        </button>
      </div>

      {/* Centered Bottom "Add Power Equipment" Modal */}
      {pickerOpen && (
        <section className="add-node-modal power-equipment-modal" role="dialog" aria-label="Add Power Equipment">
          <div className="add-node-header">
            <div className="add-node-title">
              <span className="add-node-badge" aria-hidden="true">ϟ</span>
              <h2>Add Equipment</h2>
            </div>
            <button className="icon-button" onClick={() => setPickerOpen(false)} aria-label="Close equipment picker">×</button>
          </div>
          <div className="add-node-body">
            <div className="add-node-grid">
              {equipment.map((machine) => {
                const isSelected = previewEquipment?.id === machine.id;
                const isBattery = machine.id === "battery_bank";
                return (
                  <div className={`add-node-item ${isSelected ? "selected" : ""}`} key={machine.id}>
                    <button
                      type="button"
                      className="add-node-select"
                      onClick={() => setPreviewEquipmentId(machine.id)}
                    >
                      <span className="add-node-item-icon" aria-hidden="true">{isBattery ? "🔋" : "ϟ"}</span>
                      <span className="add-node-item-name">{machine.name}</span>
                    </button>
                    <button
                      type="button"
                      className="add-node-quick-build"
                      aria-label={`Install ${machine.name}`}
                      onClick={() => onInstall(machine.id)}
                    >
                      ＋
                    </button>
                  </div>
                );
              })}
            </div>
            {previewEquipment && (
              <aside className="add-node-preview">
                <div className="add-node-preview-head">
                  <span className="add-node-preview-icon" aria-hidden="true">{previewEquipment.id === "battery_bank" ? "🔋" : "ϟ"}</span>
                  <div>
                    <strong>{previewEquipment.name}</strong>
                    <small>LEVEL {String(previewEquipment.unlockLevel).padStart(2, "0")}</small>
                  </div>
                </div>
                <p className="add-node-preview-desc">{previewEquipment.description}</p>
                <div className="add-node-preview-stats">
                  <div><span>Cost</span><strong>₡{previewEquipment.buildCost.toLocaleString("en-US")}</strong></div>
                  <div>
                    <span>Output</span>
                    <strong>{previewEquipment.id === "battery_bank" ? "20 MWh" : `${capacityMwFor(previewEquipment.id)} MW`}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  className="add-node-build-cta"
                  onClick={() => onInstall(previewEquipment.id)}
                >
                  ＋ Place {previewEquipment.name}
                </button>
              </aside>
            )}
          </div>
        </section>
      )}

      {/* Optional Floating Grid Settings & Electricity Ledger Drawer */}
      {detailsOpen && (
        <aside className="machine-inspector" aria-label="Grid and electricity ledger">
          <div className="inspector-heading">
            <div>
              <small className="eyebrow">POWER HOUSE</small>
              <h2>Grid &amp; Treasury</h2>
              <span>{connections.length} cables · {status.busConnected ? "Bus linked" : "Bus unlinked"}</span>
            </div>
            <button className="icon-button" onClick={() => setDetailsOpen(false)} aria-label="Close grid drawer">×</button>
          </div>

          <div className="inspector-metrics">
            <div><small>RENEWABLE GEN</small><strong>{powerRuntimeState.totalGenerationMw.toFixed(1)} MW</strong></div>
            <div><small>DEMAND</small><strong>{powerRuntimeState.servedDemandMw.toFixed(1)} / {powerRuntimeState.totalDemandMw.toFixed(1)} MW</strong></div>
            <div><small>STORAGE</small><strong>{totals.storedMwh.toFixed(2)} / {totals.batteryCapacityMwh.toFixed(0)} MWh</strong></div>
            <div><small>NET POWER</small><strong>{netPowerAccountMilli < 0 ? "−" : "+"}₡{formatCreditBalance(Math.abs(netPowerAccountMilli))}</strong></div>
          </div>

          <section className="inspector-section">
            <h3>Battery reserve <span>{powerSettings.batteryReservePercent}%</span></h3>
            <div className="power-setting-row">
              <div><strong>Minimum charge floor</strong><small>Protects stored backup</small></div>
              <div className="power-stepper">
                <button onClick={() => onUpdatePowerSettings((v) => ({ ...v, batteryReservePercent: Math.max(0, v.batteryReservePercent - 5) }))} aria-label="Lower battery reserve">−</button>
                <button onClick={() => onUpdatePowerSettings((v) => ({ ...v, batteryReservePercent: Math.min(100, v.batteryReservePercent + 5) }))} aria-label="Raise battery reserve">＋</button>
              </div>
            </div>
          </section>

          <section className="inspector-section">
            <h3>Electricity ledger <span>{powerTransactions.length} entries</span></h3>
            {powerTransactions.length ? (
              powerTransactions.slice(0, 6).map((entry) => (
                <div className="ledger-row" key={entry.id}>
                  <div>
                    <strong>{entry.category === "electricity-import" ? "Grid import" : "Grid export"}</strong>
                    <small>{entry.energyMwh.toFixed(5)} MWh · ₡{entry.unitPriceCreditsPerMwh}/MWh</small>
                  </div>
                  <strong className={entry.amountMilliCredits < 0 ? "ledger-expense" : "ledger-income"}>
                    {entry.amountMilliCredits < 0 ? "−" : "+"}₡{formatCreditBalance(Math.abs(entry.amountMilliCredits))}
                  </strong>
                </div>
              ))
            ) : (
              <p className="inspector-empty">No electricity settlements recorded yet.</p>
            )}
          </section>
        </aside>
      )}
    </section>
  );
}
