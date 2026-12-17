export interface PowerConnection {
  id: string;
  from: string;
  to: string;
}

export interface PowerNodePosition {
  x: number;
  y: number;
}

const DEFAULT_VIRTUAL_POSITIONS: Record<string, PowerNodePosition> = {
  "grid-import": { x: 40, y: 40 },
  "power-bus": { x: 360, y: 150 },
  "factory-grid": { x: 690, y: 40 },
  "grid-export": { x: 690, y: 260 }
};

type Listener = () => void;
let connections: PowerConnection[] = [];
let virtualPositions: Record<string, PowerNodePosition> = { ...DEFAULT_VIRTUAL_POSITIONS };
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function getPowerConnections(): PowerConnection[] {
  return connections;
}

export function getPowerNodePositions(): Record<string, PowerNodePosition> {
  return virtualPositions;
}

export function movePowerVirtualNode(nodeId: string, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  virtualPositions = {
    ...virtualPositions,
    [nodeId]: { x: Math.max(0, x), y: Math.max(0, y) }
  };
  notify();
}

export function subscribePowerNetwork(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function connectPowerNodes(from: string, to: string): void {
  if (from === to) return;
  const existing = connections.findIndex((edge) => edge.from === from && edge.to === to);
  if (existing >= 0) {
    connections = connections.filter((_, index) => index !== existing);
  } else {
    connections = [...connections, { id: `power-link-${Date.now()}-${connections.length}`, from, to }];
  }
  notify();
}

export function ensurePowerConnection(from: string, to: string): void {
  if (from === to) return;
  if (connections.some((edge) => edge.from === from && edge.to === to)) return;
  connections = [...connections, { id: `power-link-${Date.now()}-${connections.length}`, from, to }];
  notify();
}

export function disconnectPowerConnection(connectionId: string): void {
  const next = connections.filter((edge) => edge.id !== connectionId);
  if (next.length !== connections.length) {
    connections = next;
    notify();
  }
}

export function removePowerNodeConnections(nodeId: string): void {
  const next = connections.filter((edge) => edge.from !== nodeId && edge.to !== nodeId);
  if (next.length !== connections.length) {
    connections = next;
    notify();
  }
}

export function autoWirePowerNetwork(equipmentNodes: { id: string; machineId: string }[]): void {
  for (const node of equipmentNodes) {
    if (node.machineId === "battery_bank") {
      ensurePowerConnection("power-bus", node.id);
      ensurePowerConnection(node.id, "power-bus");
    } else {
      ensurePowerConnection(node.id, "power-bus");
    }
  }
  ensurePowerConnection("grid-import", "power-bus");
  ensurePowerConnection("power-bus", "factory-grid");
  ensurePowerConnection("power-bus", "grid-export");
  notify();
}

export function getPowerNetworkStatus(equipmentNodeIds: string[]) {
  const adjacency = new Map<string, Set<string>>();
  for (const edge of connections) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, new Set());
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, new Set());
    adjacency.get(edge.from)!.add(edge.to);
    adjacency.get(edge.to)!.add(edge.from);
  }
  const visited = new Set<string>();
  const queue = ["factory-grid"];
  while (queue.length) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }
  return {
    connectedEquipmentIds: equipmentNodeIds.filter((id) => visited.has(id)),
    gridImportConnected: visited.has("grid-import"),
    gridExportConnected: visited.has("grid-export"),
    busConnected: visited.has("power-bus")
  };
}

export function resetPowerNetwork(): void {
  connections = [];
  virtualPositions = { ...DEFAULT_VIRTUAL_POSITIONS };
  notify();
}
