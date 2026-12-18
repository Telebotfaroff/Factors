import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, WheelEvent } from "react";
import { machines, recipes, resources } from "./content";
import type { MachineDefinition } from "./content/types";
import type { FactoryGraph, GraphEdge, GraphError, GraphNode, PortEndpoint } from "./graph/types";
import type { PowerRuntimeState } from "./power/types";
import type { SimulationState } from "./simulation/types";

interface FactoryWorkspaceProps {
  graph: FactoryGraph;
  simulation: SimulationState;
  simulationRunning: boolean;
  powerRuntimeState: PowerRuntimeState;
  lastError: GraphError | null;
  libraryOpen: boolean;
  selectedNodeId: string | null;
  onSetLibraryOpen: (open: boolean) => void;
  onToggleSimulation: () => void;
  onSelectNode: (nodeId: string | null) => void;
  onAddMachine: (machineId: string, position: { x: number; y: number }) => void;
  onConnect: (source: PortEndpoint, target: PortEndpoint, resourceId?: string) => void;
  onDisconnectEdge: (edgeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onToggleEnabled: (nodeId: string) => void;
  onMoveNode: (nodeId: string, position: { x: number; y: number }) => void;
  onClearError: () => void;
  onGoToPowerHouse: () => void;
}

interface WireDragState {
  source: PortEndpoint;
  direction: "input" | "output";
  startClientX: number;
  startClientY: number;
  currentX: number;
  currentY: number;
  hoveredTarget: PortEndpoint | null;
}

const NODE_WIDTH = 228;

const CATEGORIES = [
  { id: "all", label: "All", icon: "⊞" },
  { id: "extraction", label: "Extraction", icon: "⛏" },
  { id: "processing", label: "Processing", icon: "⚙" },
  { id: "metallurgy", label: "Metallurgy", icon: "♨" },
  { id: "chemicals", label: "Chemicals", icon: "⚗" },
  { id: "electronics", label: "Electronics", icon: "▦" },
  { id: "manufacturing", label: "Manufacturing", icon: "🏭" },
  { id: "logistics", label: "Logistics", icon: "⇄" }
] as const;

const SECTOR_ICON: Record<string, string> = {
  extraction: "⛏",
  processing: "⚙",
  metallurgy: "♨",
  chemicals: "⚗",
  electronics: "▦",
  manufacturing: "🏭",
  logistics: "⇄",
  support: "❖",
  power: "ϟ"
};

const machineById = new Map(machines.map((m) => [m.id, m]));
const resourceById = new Map(resources.map((r) => [r.id, r]));
const recipeById = new Map(recipes.map((r) => [r.id, r]));

function wireColorForResource(resourceId: string): string {
  const res = resourceById.get(resourceId);
  if (!res) return "#4ade80";
  if (res.form === "liquid") return "#38bdf8";
  if (res.form === "gas") return "#a78bfa";
  if (res.category === "fuel") return "#f59e0b";
  if (res.category === "metal" || res.category === "component") return "#facc15";
  if (res.category === "advanced") return "#fb923c";
  return "#4ade80";
}

export default function FactoryWorkspace({
  graph,
  simulation,
  simulationRunning,
  powerRuntimeState,
  lastError,
  libraryOpen,
  selectedNodeId,
  onSetLibraryOpen,
  onToggleSimulation,
  onSelectNode,
  onAddMachine,
  onConnect,
  onDisconnectEdge,
  onDeleteNode,
  onToggleEnabled,
  onMoveNode,
  onClearError,
  onGoToPowerHouse
}: FactoryWorkspaceProps) {
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] = useState<string>("all");
  const [libraryView, setLibraryView] = useState<"grid" | "list">("grid");
  const [previewMachineId, setPreviewMachineId] = useState<string>("iron_extractor");
  const [connectionSource, setConnectionSource] = useState<PortEndpoint | null>(null);
  const [pendingConnection, setPendingConnection] = useState<{ source: PortEndpoint; target: PortEndpoint; resources: string[] } | null>(null);
  const [wireDrag, setWireDrag] = useState<WireDragState | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 80, y: 96 });

  const worldRef = useRef<HTMLDivElement | null>(null);
  const portRefs = useRef(new Map<string, HTMLButtonElement>());
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; panX: number; panY: number } | null>(null);
  const dragRef = useRef<{ nodeId: string; pointerId: number; startX: number; startY: number; nodeX: number; nodeY: number } | null>(null);

  const placedMachines = useMemo(
    () =>
      graph.nodes
        .map((node) => ({ node, machine: machineById.get(node.machineId) }))
        .filter((item): item is { node: GraphNode; machine: MachineDefinition } => Boolean(item.machine && item.machine.sector !== "power")),
    [graph.nodes]
  );

  const factoryNodeIds = useMemo(() => new Set(placedMachines.map(({ node }) => node.id)), [placedMachines]);
  const factoryEdges = useMemo(
    () => graph.edges.filter((edge) => factoryNodeIds.has(edge.fromNodeId) && factoryNodeIds.has(edge.toNodeId)),
    [graph.edges, factoryNodeIds]
  );

  const totals = useMemo(() => {
    let active = 0;
    let waiting = 0;
    let noPower = 0;
    let paused = 0;
    let powerDemand = 0;
    let maintenance = 0;
    let storedUnits = 0;
    let cycles = 0;

    for (const { node, machine } of placedMachines) {
      maintenance += machine.maintenancePerMinute;
      if (node.enabled) powerDemand += machine.powerDemandMw;
      const status = simulation.machineStatus[node.id]?.state ?? (node.enabled ? "idle" : "paused");
      if (!node.enabled || status === "paused") paused += 1;
      else if (status === "no-power") noPower += 1;
      else if (status === "waiting-input" || status === "waiting-output") waiting += 1;
      else if (status === "extracting" || status === "processing") active += 1;

      const nodeInv = simulation.inventory[node.id];
      if (nodeInv) {
        for (const amt of Object.values(nodeInv)) storedUnits += amt;
      }
      cycles += simulation.cyclesCompleted[node.id] ?? 0;
    }

    const totalProduced = Object.values(simulation.produced).reduce((sum, val) => sum + val, 0);
    return { active, waiting, noPower, paused, powerDemand, maintenance, storedUnits, cycles, totalProduced };
  }, [placedMachines, simulation]);

  const setPortRef = (nodeId: string, portId: string) => (el: HTMLButtonElement | null) => {
    const key = `${nodeId}:${portId}`;
    if (el) portRefs.current.set(key, el);
    else portRefs.current.delete(key);
  };

  const getPortWorldPos = (nodeId: string, portId: string, direction: "input" | "output"): { x: number; y: number } => {
    const node = graph.nodes.find((n) => n.id === nodeId);
    const machine = node ? machineById.get(node.machineId) : undefined;
    const portIndex = machine ? Math.max(0, machine.ports.findIndex((p) => p.id === portId)) : 0;
    const baseX = node?.x ?? 0;
    const baseY = node?.y ?? 0;

    const portEl = portRefs.current.get(`${nodeId}:${portId}`);
    if (portEl && portEl.offsetHeight > 0) {
      let offsetY = 0;
      let cursor: HTMLElement | null = portEl;
      while (cursor && !cursor.classList.contains("graph-node")) {
        offsetY += cursor.offsetTop;
        cursor = cursor.offsetParent as HTMLElement | null;
      }
      return {
        x: direction === "output" ? baseX + NODE_WIDTH : baseX,
        y: baseY + offsetY + portEl.offsetHeight / 2
      };
    }

    return {
      x: direction === "output" ? baseX + NODE_WIDTH : baseX,
      y: baseY + 68 + portIndex * 32
    };
  };

  const arePortsCompatible = (a: PortEndpoint, aDir: "input" | "output", b: PortEndpoint, bDir: "input" | "output"): string[] => {
    if (a.nodeId === b.nodeId || aDir === bDir) return [];
    const nodeA = graph.nodes.find((n) => n.id === a.nodeId);
    const nodeB = graph.nodes.find((n) => n.id === b.nodeId);
    const portA = machineById.get(nodeA?.machineId ?? "")?.ports.find((p) => p.id === a.portId);
    const portB = machineById.get(nodeB?.machineId ?? "")?.ports.find((p) => p.id === b.portId);
    if (!portA || !portB) return [];
    return portA.accepts.filter((r) => portB.accepts.includes(r));
  };

  const finalizeConnection = (epA: PortEndpoint, dirA: "input" | "output", epB: PortEndpoint, dirB: "input" | "output") => {
    if (dirA === dirB) return;
    const source = dirA === "output" ? epA : epB;
    const target = dirA === "output" ? epB : epA;
    const shared = arePortsCompatible(source, "output", target, "input");
    if (shared.length > 1) {
      setConnectionSource(source);
      setPendingConnection({ source, target, resources: shared });
      return;
    }
    onConnect(source, target, shared[0]);
    setConnectionSource(null);
    setPendingConnection(null);
  };

  const handlePortClick = (endpoint: PortEndpoint, direction: "input" | "output") => {
    if (direction === "output") {
      setConnectionSource(endpoint);
      setPendingConnection(null);
      onClearError();
      return;
    }
    if (!connectionSource) return;
    finalizeConnection(connectionSource, "output", endpoint, "input");
  };

  const handlePortPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, endpoint: PortEndpoint, direction: "input" | "output") => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const pos = getPortWorldPos(endpoint.nodeId, endpoint.portId, direction);
    onClearError();
    setWireDrag({
      source: endpoint,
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
      let hoveredTarget: PortEndpoint | null = null;
      const elements = document.elementsFromPoint(event.clientX, event.clientY);
      for (const el of elements) {
        const portButton = el.closest<HTMLElement>("[data-port-node][data-port-id][data-port-dir]");
        if (!portButton) continue;
        const targetNodeId = portButton.dataset.portNode!;
        const targetPortId = portButton.dataset.portId!;
        const targetDir = portButton.dataset.portDir as "input" | "output";
        const candidate: PortEndpoint = { nodeId: targetNodeId, portId: targetPortId };
        if (arePortsCompatible(wireDrag.source, wireDrag.direction, candidate, targetDir).length > 0) {
          hoveredTarget = candidate;
          const snapPos = getPortWorldPos(targetNodeId, targetPortId, targetDir);
          worldX = snapPos.x;
          worldY = snapPos.y;
        }
        break;
      }
      setWireDrag((prev) => (prev ? { ...prev, currentX: worldX, currentY: worldY, hoveredTarget } : null));
    };

    const onUp = (event: PointerEvent) => {
      const distance = Math.hypot(event.clientX - wireDrag.startClientX, event.clientY - wireDrag.startClientY);
      const target = wireDrag.hoveredTarget;
      const source = wireDrag.source;
      const sourceDir = wireDrag.direction;
      setWireDrag(null);
      if (distance < 6) return;
      if (target) {
        finalizeConnection(source, sourceDir, target, sourceDir === "output" ? "input" : "output");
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

  const chooseConnectionResource = (resourceId: string) => {
    if (!pendingConnection) return;
    onConnect(pendingConnection.source, pendingConnection.target, resourceId);
    setConnectionSource(null);
    setPendingConnection(null);
  };

  const buildMachine = (machineId: string) => {
    const index = placedMachines.length;
    onAddMachine(machineId, { x: 80 + (index % 3) * 280, y: 60 + Math.floor(index / 3) * 230 });
  };

  const handleNodePointerDown = (event: ReactPointerEvent<HTMLDivElement>, node: { id: string; x: number; y: number }) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { nodeId: node.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, nodeX: node.x, nodeY: node.y };
  };

  const handleNodePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    onMoveNode(drag.nodeId, { x: drag.nodeX + (event.clientX - drag.startX) / zoom, y: drag.nodeY + (event.clientY - drag.startY) / zoom });
  };

  const handleNodePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(".graph-node") || (event.target as HTMLElement).closest(".edge-chip")) return;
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

  const selectedNode = graph.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const selectedMachine = selectedNode ? machineById.get(selectedNode.machineId) ?? null : null;
  const selectedRecipes = selectedMachine ? recipes.filter((recipe) => selectedMachine.recipeIds.includes(recipe.id)) : [];
  const selectedConnections = selectedNode ? graph.edges.filter((edge) => edge.fromNodeId === selectedNode.id || edge.toNodeId === selectedNode.id) : [];

  const productionCatalogue = useMemo(
    () => machines.filter((m) => m.sector !== "power"),
    []
  );
  const filteredQuery = libraryQuery.trim().toLowerCase();
  const visibleCatalogue = useMemo(
    () =>
      productionCatalogue.filter(
        (machine) =>
          (libraryCategory === "all" || machine.sector === libraryCategory) &&
          (!filteredQuery ||
            machine.name.toLowerCase().includes(filteredQuery) ||
            machine.description.toLowerCase().includes(filteredQuery))
      ),
    [productionCatalogue, libraryCategory, filteredQuery]
  );
  const previewMachine = machineById.get(previewMachineId) ?? visibleCatalogue[0] ?? productionCatalogue[0]!;

  // Orthogonal stepped circuit-board wire (Upload Labs style)
  const renderCircuitWire = (x1: number, y1: number, x2: number, y2: number) => {
    if (x2 >= x1 + 24) {
      const midX = (x1 + x2) / 2;
      return `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`;
    }
    const offset = 28;
    const midY = (y1 + y2) / 2;
    return `M ${x1} ${y1} L ${x1 + offset} ${y1} L ${x1 + offset} ${midY} L ${x2 - offset} ${midY} L ${x2 - offset} ${y2} L ${x2} ${y2}`;
  };

  const activeSource = wireDrag ? { endpoint: wireDrag.source, direction: wireDrag.direction } : connectionSource ? { endpoint: connectionSource, direction: "output" as const } : null;

  return (
    <section className="workspace blueprint-workspace">
      {/* Floating Alerts / Connection Prompt */}
      <div className="floating-banners">
        {totals.noPower > 0 && (
          <div className="graph-alert" role="status">
            <span>{totals.noPower} machine(s) need electricity</span>
            <button onClick={onGoToPowerHouse}>Open Power House →</button>
          </div>
        )}
        {lastError && (
          <div className="graph-alert" role="alert">
            <span>{lastError.message}</span>
            <button onClick={onClearError} aria-label="Dismiss graph error">×</button>
          </div>
        )}
        {(connectionSource || wireDrag) && (
          <div className="connection-hint" role="status">
            {pendingConnection ? (
              <>
                Choose resource:{" "}
                {pendingConnection.resources.map((resourceId) => (
                  <button key={resourceId} onClick={() => chooseConnectionResource(resourceId)}>
                    {resourceId}
                  </button>
                ))}
              </>
            ) : wireDrag ? (
              <>Drag onto a highlighted compatible port and release to connect.</>
            ) : (
              <>Select a compatible input port for {connectionSource?.nodeId} (or drag between ports).</>
            )}
            <button onClick={() => { setConnectionSource(null); setPendingConnection(null); setWireDrag(null); }}>Cancel</button>
          </div>
        )}
      </div>

      {/* Full-Bleed Infinite Blueprint Canvas */}
      <div
        className="factory-canvas graph-canvas blueprint-canvas"
        aria-label="Factory node canvas"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onWheel={handleCanvasWheel}
      >
        <div ref={worldRef} className="graph-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg className="graph-edges" aria-hidden="true">
            {factoryEdges.map((edge: GraphEdge) => {
              const start = getPortWorldPos(edge.fromNodeId, edge.fromPortId, "output");
              const end = getPortWorldPos(edge.toNodeId, edge.toPortId, "input");
              const d = renderCircuitWire(start.x, start.y, end.x, end.y);
              const color = wireColorForResource(edge.resourceId);
              const sourceActive = (simulation.inventory[edge.fromNodeId]?.[edge.resourceId] ?? 0) > 0;
              return (
                <g key={edge.id} className={simulationRunning && sourceActive ? "edge-flowing" : ""}>
                  <path d={d} style={{ stroke: color }} />
                  <circle cx={start.x} cy={start.y} r={3.5} style={{ fill: color }} />
                  <polygon
                    points={`${end.x - 6},${end.y - 4} ${end.x},${end.y} ${end.x - 6},${end.y + 4}`}
                    style={{ fill: color }}
                  />
                </g>
              );
            })}
            {wireDrag && (() => {
              const start = getPortWorldPos(wireDrag.source.nodeId, wireDrag.source.portId, wireDrag.direction);
              const d = wireDrag.direction === "output"
                ? renderCircuitWire(start.x, start.y, wireDrag.currentX, wireDrag.currentY)
                : renderCircuitWire(wireDrag.currentX, wireDrag.currentY, start.x, start.y);
              return (
                <g className="wire-preview">
                  <path d={d} />
                  <circle cx={wireDrag.currentX} cy={wireDrag.currentY} r={4.5} />
                </g>
              );
            })()}
          </svg>

          {factoryEdges.map((edge) => {
            const start = getPortWorldPos(edge.fromNodeId, edge.fromPortId, "output");
            const end = getPortWorldPos(edge.toNodeId, edge.toPortId, "input");
            const midX = (start.x + end.x) / 2;
            const midY = (start.y + end.y) / 2;
            const resourceName = resourceById.get(edge.resourceId)?.name ?? edge.resourceId;
            return (
              <div className="edge-chip" key={`chip-${edge.id}`} style={{ left: midX, top: midY }}>
                <span>{resourceName} · {edge.maxRatePerSecond.toFixed(1)}/s</span>
                <button
                  type="button"
                  aria-label={`Disconnect ${edge.resourceId} from ${edge.fromNodeId} to ${edge.toNodeId}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDisconnectEdge(edge.id);
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}

          {placedMachines.map(({ node, machine }) => {
            const nodeInventory = simulation.inventory[node.id] ?? {};
            const nodeStockTotal = Object.values(nodeInventory).reduce((sum, amt) => sum + amt, 0);
            const nodeCycles = simulation.cyclesCompleted[node.id] ?? 0;
            const activeRecipe = simulation.activeRecipes[node.id];
            const recipeDef = activeRecipe ? recipeById.get(activeRecipe.recipeId) : undefined;
            const progressPct = activeRecipe && recipeDef
              ? Math.min(100, Math.max(0, ((recipeDef.durationSeconds - activeRecipe.remainingSeconds) / recipeDef.durationSeconds) * 100))
              : 0;
            const statusState = simulation.machineStatus[node.id]?.state ?? (node.enabled ? "idle" : "paused");
            const sectorIcon = SECTOR_ICON[machine.sector] ?? "⚙";

            return (
              <article
                className={`graph-node circuit-node ${node.enabled ? "" : "paused"} ${selectedNodeId === node.id ? "selected" : ""}`}
                key={node.id}
                style={{ left: node.x, top: node.y }}
              >
                <div
                  className="graph-node-heading"
                  onPointerDown={(event) => handleNodePointerDown(event, node)}
                  onPointerMove={handleNodePointerMove}
                  onPointerUp={handleNodePointerUp}
                  onPointerCancel={handleNodePointerUp}
                >
                  <span className="node-sector-icon" aria-hidden="true">{sectorIcon}</span>
                  <div>
                    <strong>{machine.name}</strong>
                    <small>{node.id} · {machine.sector}</small>
                  </div>
                  <span className={`runtime-pill runtime-${statusState}`}>{statusState}</span>
                </div>

                <div className="node-ports">
                  {machine.ports.map((port) => {
                    const endpoint: PortEndpoint = { nodeId: node.id, portId: port.id };
                    const isCompatible = activeSource
                      ? arePortsCompatible(activeSource.endpoint, activeSource.direction, endpoint, port.direction).length > 0
                      : false;
                    const isSnapTarget =
                      wireDrag?.hoveredTarget?.nodeId === node.id && wireDrag?.hoveredTarget?.portId === port.id;
                    const isSelectedSource =
                      (wireDrag?.source.nodeId === node.id && wireDrag?.source.portId === port.id) ||
                      (connectionSource?.nodeId === node.id && connectionSource?.portId === port.id);
                    const pinColor = wireColorForResource(port.accepts[0] ?? "");
                    return (
                      <button
                        key={port.id}
                        ref={setPortRef(node.id, port.id)}
                        data-port-node={node.id}
                        data-port-id={port.id}
                        data-port-dir={port.direction}
                        className={`node-port ${port.direction} ${isCompatible ? "port-compatible" : ""} ${isSnapTarget ? "port-snap-target" : ""} ${isSelectedSource ? "port-source-active" : ""}`}
                        aria-label={`${port.direction === "output" ? "Output" : "Input"} ${port.accepts.join(", ")} from ${node.id}`}
                        onPointerDown={(event) => handlePortPointerDown(event, endpoint, port.direction)}
                        onClick={() => handlePortClick(endpoint, port.direction)}
                        title={`${port.direction}: ${port.accepts.join(", ")} · ${port.ratePerSecond}/s (drag or click to connect)`}
                      >
                        {port.direction === "input" && <i className="port-handle" style={{ background: pinColor }} aria-hidden="true" />}
                        <span>{port.direction === "output" ? "OUT" : "IN"}</span>
                        <b className="port-label">{port.accepts.join(" / ")}</b>
                        <em className="port-rate">{port.ratePerSecond}/s</em>
                        {port.direction === "output" && <i className="port-handle" style={{ background: pinColor }} aria-hidden="true" />}
                      </button>
                    );
                  })}
                  {machine.ports.length === 0 && (
                    <small className="no-ports">Support module — operates site-wide when powered.</small>
                  )}
                </div>

                {activeRecipe && recipeDef && (
                  <div className="node-progress">
                    <div>
                      <span>{recipeDef.name}</span>
                      <b>{Math.round(progressPct)}%</b>
                    </div>
                    <div className="node-progress-track"><i style={{ width: `${progressPct}%` }} /></div>
                  </div>
                )}

                <div className="node-stock-strip">
                  <span>Stock <strong>{nodeStockTotal.toFixed(1)}</strong></span>
                  {nodeCycles > 0 && <span>Cycles <strong>{nodeCycles}</strong></span>}
                  {Object.entries(nodeInventory).slice(0, 2).map(([resId, amt]) => (
                    <span key={resId} className="node-stock-item">{resId.replaceAll("_", " ")} {amt.toFixed(1)}</span>
                  ))}
                </div>

                <div className="graph-node-footer">
                  <span>{machine.powerDemandMw} MW · ₡{machine.buildCost.toLocaleString("en-US")}</span>
                  <div>
                    <button onClick={() => onSelectNode(node.id)}>Inspect</button>
                    <button onClick={() => onToggleEnabled(node.id)}>{node.enabled ? "Pause" : "Resume"}</button>
                    <button
                      className="danger-action"
                      aria-label={`Delete ${machine.name}`}
                      title={`Delete ${machine.name}`}
                      onClick={() => {
                        onDeleteNode(node.id);
                        if (selectedNodeId === node.id) onSelectNode(null);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}

          {placedMachines.length === 0 && (
            <div className="canvas-empty">
              <div className="empty-grid-icon"><span>＋</span></div>
              <h1>Build your first production node.</h1>
              <p>Click Add Node below to place machines, then drag wires between compatible resource ports.</p>
              <button className="primary-button large" onClick={() => onSetLibraryOpen(true)}>
                Open machine library <span>→</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom-Left Floating Canvas Toolbar (Upload Labs style) */}
      <div className="hud-bottom-left" aria-label="Canvas zoom controls">
        <button
          className={`hud-tool-btn ${simulationRunning ? "active-green" : "active-amber"}`}
          onClick={onToggleSimulation}
          aria-label={simulationRunning ? "Pause simulation" : "Run simulation"}
          title={simulationRunning ? "Pause simulation" : "Run simulation"}
        >
          {simulationRunning ? "Ⅱ" : "▶"}
        </button>
        <button className="hud-tool-btn" onClick={() => setZoom((v) => Math.max(0.45, Number((v - 0.1).toFixed(2))))} aria-label="Zoom out" title="Zoom out">−</button>
        <span className="hud-zoom-readout">{Math.round(zoom * 100)}%</span>
        <button className="hud-tool-btn" onClick={() => setZoom((v) => Math.min(1.6, Number((v + 0.1).toFixed(2))))} aria-label="Zoom in" title="Zoom in">＋</button>
        <button className="hud-tool-btn" onClick={() => { setZoom(1); setPan({ x: 80, y: 96 }); }} aria-label="Reset canvas view" title="Reset canvas view">◎</button>
      </div>

      {/* Bottom-Center Floating Add Node Dock Button (Upload Labs style) */}
      <div className="hud-bottom-center">
        <button
          className={`hud-add-node-btn ${libraryOpen ? "open" : ""}`}
          onClick={() => onSetLibraryOpen(!libraryOpen)}
          aria-label="Toggle machine library"
          title="Add Node"
        >
          <span className="hud-add-icon" aria-hidden="true">＋</span>
          <span>Add Node</span>
        </button>
      </div>

      {/* Bottom-Right Floating Coordinates & Inspector Toggle */}
      <div className="hud-bottom-right">
        <span
          className="hud-coord-pill"
          title={`${totals.active} active · ${totals.totalProduced.toFixed(1)} produced · ${totals.storedUnits.toFixed(1)} stored`}
        >
          {placedMachines.length} / 500 · {factoryEdges.length}w · {powerRuntimeState.totalGenerationMw.toFixed(1)}/{totals.powerDemand.toFixed(1)} MW
        </span>
        {selectedNode && (
          <button className="hud-tool-btn active-amber" onClick={() => onSelectNode(null)} title="Close inspector">
            ✕
          </button>
        )}
      </div>

      {/* Centered Bottom "Add Node" Modal Drawer (Upload Labs Screenshot 2 style) */}
      {libraryOpen && (
        <section className="add-node-modal" role="dialog" aria-label="Add Node">
          <div className="add-node-header">
            <div className="add-node-title">
              <span className="add-node-badge" aria-hidden="true">＋</span>
              <h2>Add Node</h2>
            </div>
            <button className="icon-button" onClick={() => onSetLibraryOpen(false)} aria-label="Close machine library">×</button>
          </div>

          <div className="add-node-controls">
            <input
              type="search"
              className="add-node-search"
              placeholder="Search"
              aria-label="Filter machine library"
              value={libraryQuery}
              onChange={(event) => setLibraryQuery(event.target.value)}
            />
            <div className="add-node-view-toggle">
              <button
                className={libraryView === "grid" ? "active" : ""}
                onClick={() => setLibraryView("grid")}
                aria-label="Grid view"
                title="Grid view"
              >
                ⊞
              </button>
              <button
                className={libraryView === "list" ? "active" : ""}
                onClick={() => setLibraryView("list")}
                aria-label="List view"
                title="List view"
              >
                ☰
              </button>
            </div>
            <span className="add-node-counter">{placedMachines.length}/500</span>
          </div>

          <div className="add-node-body" aria-label="Available machine catalogue">
            <div className={`add-node-grid ${libraryView === "list" ? "list-layout" : ""}`}>
              {visibleCatalogue.map((machine) => {
                const isPreviewed = previewMachine?.id === machine.id;
                return (
                  <div className={`add-node-item ${isPreviewed ? "selected" : ""}`} key={machine.id}>
                    <button
                      type="button"
                      className="add-node-select"
                      onClick={() => setPreviewMachineId(machine.id)}
                    >
                      <span className="add-node-item-icon" aria-hidden="true">{SECTOR_ICON[machine.sector] ?? "⚙"}</span>
                      <span className="add-node-item-name">{machine.name}</span>
                    </button>
                    <button
                      type="button"
                      className="add-node-quick-build"
                      aria-label={`Build ${machine.name}`}
                      title={`Build ${machine.name}`}
                      onClick={() => buildMachine(machine.id)}
                    >
                      ＋
                    </button>
                  </div>
                );
              })}
              {visibleCatalogue.length === 0 && (
                <p className="add-node-empty">No machines match your filter.</p>
              )}
            </div>

            {previewMachine && (
              <aside className="add-node-preview">
                <div className="add-node-preview-head">
                  <span className="add-node-preview-icon" aria-hidden="true">{SECTOR_ICON[previewMachine.sector] ?? "⚙"}</span>
                  <div>
                    <strong>{previewMachine.name}</strong>
                    <small>{previewMachine.sector} · Level {String(previewMachine.unlockLevel).padStart(2, "0")}</small>
                  </div>
                </div>
                <p className="add-node-preview-desc">{previewMachine.description}</p>
                <div className="add-node-preview-stats">
                  <div><span>Cost</span><strong>₡{previewMachine.buildCost.toLocaleString("en-US")}</strong></div>
                  <div><span>Power</span><strong>{previewMachine.powerDemandMw} MW</strong></div>
                  <div><span>Ports</span><strong>{previewMachine.ports.filter((p) => p.direction === "input").length} IN / {previewMachine.ports.filter((p) => p.direction === "output").length} OUT</strong></div>
                  <div><span>Total</span><strong>{productionCatalogue.length} machines</strong></div>
                </div>
                <button
                  type="button"
                  className="add-node-build-cta"
                  onClick={() => buildMachine(previewMachine.id)}
                >
                  ＋ Place {previewMachine.name}
                </button>
              </aside>
            )}
          </div>

          <div className="add-node-tabs" role="tablist" aria-label="Machine categories">
            {CATEGORIES.map((category) => (
              <button
                key={category.id}
                role="tab"
                aria-selected={libraryCategory === category.id}
                className={libraryCategory === category.id ? "active" : ""}
                onClick={() => setLibraryCategory(category.id)}
                title={category.label}
              >
                <span aria-hidden="true">{category.icon}</span>
                <small>{category.label}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Right Contextual Node Inspector */}
      {selectedNode && selectedMachine && (
        <aside className="machine-inspector" aria-label="Machine inspector">
          <div className="inspector-heading">
            <div>
              <small className="eyebrow">NODE INSPECTOR</small>
              <h2>{selectedMachine.name}</h2>
              <span>{selectedNode.id} · {selectedMachine.sector}</span>
            </div>
            <button className="icon-button" onClick={() => onSelectNode(null)} aria-label="Close machine inspector">×</button>
          </div>
          <div className="inspector-status">
            <span className={selectedNode.enabled ? "status-enabled" : "status-paused"} />
            {selectedNode.enabled
              ? `Runtime: ${simulation.machineStatus[selectedNode.id]?.state ?? "idle"}`
              : "Operating state: paused"}
          </div>
          <div className="inspector-metrics">
            <div><small>POWER DEMAND</small><strong>{selectedMachine.powerDemandMw} MW</strong></div>
            <div><small>MAINTENANCE</small><strong>₡{selectedMachine.maintenancePerMinute.toLocaleString("en-US")}/min</strong></div>
            <div><small>BUILD COST</small><strong>₡{selectedMachine.buildCost.toLocaleString("en-US")}</strong></div>
            <div>
              <small>TOTAL STORED</small>
              <strong>{Object.values(simulation.inventory[selectedNode.id] ?? {}).reduce((s, v) => s + v, 0).toFixed(2)} units</strong>
            </div>
          </div>
          <section className="inspector-section">
            <h3>Local inventory <span>{Object.keys(simulation.inventory[selectedNode.id] ?? {}).length} types</span></h3>
            {Object.entries(simulation.inventory[selectedNode.id] ?? {}).length ? (
              Object.entries(simulation.inventory[selectedNode.id] ?? {}).map(([resourceId, amount]) => (
                <div className="inventory-row" key={resourceId}>
                  <strong>{resourceId.replaceAll("_", " ")}</strong>
                  <span>{amount.toFixed(2)}</span>
                </div>
              ))
            ) : (
              <p className="inspector-empty">No stored resources yet. Run the simulation to begin production.</p>
            )}
          </section>
          <section className="inspector-section">
            <h3>Production record <span>{simulation.cyclesCompleted[selectedNode.id] ?? 0} cycles</span></h3>
            <p className="inspector-empty">Elapsed factory time: {simulation.elapsedSeconds.toFixed(1)} seconds</p>
          </section>
          <section className="inspector-section">
            <h3>Resource ports <span>{selectedMachine.ports.length}</span></h3>
            {selectedMachine.ports.length ? (
              selectedMachine.ports.map((port) => {
                const connected = selectedConnections.some(
                  (edge) =>
                    (edge.fromNodeId === selectedNode.id && edge.fromPortId === port.id) ||
                    (edge.toNodeId === selectedNode.id && edge.toPortId === port.id)
                );
                return (
                  <div className="inspector-port" key={port.id}>
                    <span className={port.direction}>{port.direction === "input" ? "IN" : "OUT"}</span>
                    <div>
                      <strong>{port.accepts.join(", ")}</strong>
                      <small>{port.ratePerSecond.toFixed(2)} units/s · {connected ? "Connected" : "Not connected"}</small>
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="inspector-empty">This infrastructure node has no resource ports defined yet.</p>
            )}
          </section>
          <section className="inspector-section">
            <h3>Production recipes <span>{selectedRecipes.length}</span></h3>
            {selectedRecipes.length ? (
              selectedRecipes.map((recipe) => (
                <div className="inspector-recipe" key={recipe.id}>
                  <strong>{recipe.name}</strong>
                  <small>{recipe.durationSeconds}s cycle · {recipe.powerDemandMw} MW</small>
                  <p>Inputs: {recipe.inputs.map((item) => `${item.amount} ${item.resourceId}`).join(", ") || "None"}</p>
                  <p>Outputs: {recipe.outputs.map((item) => `${item.amount} ${item.resourceId}`).join(", ") || "None"}</p>
                </div>
              ))
            ) : (
              <p className="inspector-empty">No production recipe assigned to this machine.</p>
            )}
          </section>
          <section className="inspector-section">
            <h3>Connections <span>{selectedConnections.length}</span></h3>
            {selectedConnections.length ? (
              selectedConnections.map((edge) => (
                <div className="inspector-connection inspector-connection-row" key={edge.id}>
                  <div>
                    <strong>{edge.resourceId}</strong>
                    <small>{edge.fromNodeId} → {edge.toNodeId} · {edge.maxRatePerSecond.toFixed(2)}/s</small>
                  </div>
                  <button className="danger-action" onClick={() => onDisconnectEdge(edge.id)}>Disconnect</button>
                </div>
              ))
            ) : (
              <p className="inspector-empty">No active resource connections.</p>
            )}
          </section>
          <div className="inspector-actions">
            <button onClick={() => onToggleEnabled(selectedNode.id)}>
              {selectedNode.enabled ? "Pause machine" : "Resume machine"}
            </button>
            <button
              className="danger-action"
              onClick={() => {
                onDeleteNode(selectedNode.id);
                onSelectNode(null);
              }}
            >
              Delete machine
            </button>
          </div>
        </aside>
      )}
    </section>
  );
}
