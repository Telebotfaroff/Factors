import { create } from "zustand";
import { machines } from "../content";
import { connectPorts, createEmptyGraph, moveNode, placeMachine, removeEdge, removeNode, setNodeEnabled } from "./engine";
import type { FactoryGraph, GraphError, PortEndpoint } from "./types";

interface GraphStore {
  graph: FactoryGraph;
  lastError: GraphError | null;
  addMachine: (machineId: string, position: { x: number; y: number }) => void;
  connect: (source: PortEndpoint, target: PortEndpoint, resourceId?: string) => void;
  disconnectEdge: (edgeId: string) => void;
  deleteNode: (nodeId: string) => void;
  move: (nodeId: string, position: { x: number; y: number }) => void;
  toggleEnabled: (nodeId: string) => void;
  clearError: () => void;
  reset: () => void;
}

export const useGraphStore = create<GraphStore>((set, get) => ({
  graph: createEmptyGraph(),
  lastError: null,
  addMachine: (machineId, position) => {
    const result = placeMachine(get().graph, machines.find((machine) => machine.id === machineId), position);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value.graph, lastError: null });
  },
  connect: (source, target, resourceId) => {
    const result = connectPorts(get().graph, source, target, machines, resourceId);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value.graph, lastError: null });
  },
  disconnectEdge: (edgeId) => {
    const result = removeEdge(get().graph, edgeId);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value, lastError: null });
  },
  deleteNode: (nodeId) => {
    const result = removeNode(get().graph, nodeId);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value, lastError: null });
  },
  move: (nodeId, position) => {
    const result = moveNode(get().graph, nodeId, position);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value, lastError: null });
  },
  toggleEnabled: (nodeId) => {
    const node = get().graph.nodes.find((item) => item.id === nodeId);
    if (!node) return set({ lastError: { code: "unknown-node", message: `Node "${nodeId}" was not found.` } });
    const result = setNodeEnabled(get().graph, nodeId, !node.enabled);
    if (!result.ok) return set({ lastError: result.error });
    set({ graph: result.value, lastError: null });
  },
  clearError: () => set({ lastError: null }),
  reset: () => set({ graph: createEmptyGraph(), lastError: null })
}));
