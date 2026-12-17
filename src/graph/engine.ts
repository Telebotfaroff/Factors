import type { MachineDefinition } from "../content/types";
import type { FactoryGraph, GraphEdge, GraphError, GraphNode, GraphResult, PortEndpoint } from "./types";

const success = <T,>(value: T): GraphResult<T> => ({ ok: true, value });
const failure = <T,>(code: GraphError["code"], message: string): GraphResult<T> => ({ ok: false, error: { code, message } });

export function createEmptyGraph(): FactoryGraph {
  return { nodes: [], edges: [], nextNodeNumber: 1 };
}

export function placeMachine(
  graph: FactoryGraph,
  machine: MachineDefinition | undefined,
  position: { x: number; y: number }
): GraphResult<{ graph: FactoryGraph; node: GraphNode }> {
  if (!machine) return failure("unknown-machine", "That machine does not exist in the catalogue.");
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return failure("invalid-position", "Node position must use finite coordinates.");
  const node: GraphNode = {
    id: `node-${graph.nextNodeNumber}`,
    machineId: machine.id,
    x: Math.max(0, position.x),
    y: Math.max(0, position.y),
    enabled: true
  };
  return success({
    node,
    graph: { ...graph, nodes: [...graph.nodes, node], nextNodeNumber: graph.nextNodeNumber + 1 }
  });
}

function findPort(graph: FactoryGraph, endpoint: PortEndpoint, machines: MachineDefinition[]): { node: GraphNode; port: MachineDefinition["ports"][number] } | { error: GraphError } {
  const node = graph.nodes.find((item) => item.id === endpoint.nodeId);
  if (!node) return { error: { code: "unknown-node" as const, message: `Node "${endpoint.nodeId}" was not found.` } } as const;
  const machine = machines.find((item) => item.id === node.machineId);
  const port = machine?.ports.find((item) => item.id === endpoint.portId);
  if (!port) return { error: { code: "unknown-port" as const, message: `Port "${endpoint.portId}" was not found on ${node.id}.` } } as const;
  return { node, port } as const;
}

function remainingCapacity(graph: FactoryGraph, endpoint: PortEndpoint, direction: "input" | "output", rate: number): number {
  const used = graph.edges
    .filter((edge) => direction === "output"
      ? edge.fromNodeId === endpoint.nodeId && edge.fromPortId === endpoint.portId
      : edge.toNodeId === endpoint.nodeId && edge.toPortId === endpoint.portId)
    .reduce((total, edge) => total + edge.maxRatePerSecond, 0);
  return Math.max(0, rate - used);
}

export function connectPorts(
  graph: FactoryGraph,
  source: PortEndpoint,
  target: PortEndpoint,
  machines: MachineDefinition[],
  requestedResourceId?: string
): GraphResult<{ graph: FactoryGraph; edge: GraphEdge }> {
  if (source.nodeId === target.nodeId) return failure("self-connection", "A machine cannot connect a port to itself.");
  const from = findPort(graph, source, machines);
  if ("error" in from) return failure(from.error.code, from.error.message);
  const to = findPort(graph, target, machines);
  if ("error" in to) return failure(to.error.code, to.error.message);
  if (from.port.direction !== "output" || to.port.direction !== "input") {
    return failure("wrong-direction", "Connections must run from an output port to an input port.");
  }
  const commonResources = from.port.accepts.filter((resourceId) => to.port.accepts.includes(resourceId));
  const resourceId = requestedResourceId
    ? commonResources.find((id) => id === requestedResourceId)
    : commonResources.length === 1 ? commonResources[0] : undefined;
  if (requestedResourceId && !resourceId) return failure("incompatible-resource", `The selected ports cannot transfer "${requestedResourceId}".`);
  if (!requestedResourceId && commonResources.length > 1) return failure("ambiguous-resource", "Choose which shared resource this connection should carry.");
  if (!resourceId) return failure("incompatible-resource", "These ports do not accept a common resource.");
  const duplicate = graph.edges.some((edge) =>
    edge.fromNodeId === source.nodeId && edge.fromPortId === source.portId &&
    edge.toNodeId === target.nodeId && edge.toPortId === target.portId && edge.resourceId === resourceId
  );
  if (duplicate) return failure("duplicate-connection", "These ports are already connected for this resource.");
  const sourceCapacity = remainingCapacity(graph, source, "output", from.port.ratePerSecond);
  const targetCapacity = remainingCapacity(graph, target, "input", to.port.ratePerSecond);
  const maxRatePerSecond = Math.min(sourceCapacity, targetCapacity);
  if (maxRatePerSecond <= 0) return failure("port-capacity-exceeded", "One of these ports has no remaining transfer capacity.");
  const edge: GraphEdge = {
    id: `edge-${source.nodeId}-${source.portId}-${target.nodeId}-${target.portId}-${resourceId}`,
    fromNodeId: source.nodeId,
    fromPortId: source.portId,
    toNodeId: target.nodeId,
    toPortId: target.portId,
    resourceId,
    maxRatePerSecond
  };
  return success({ edge, graph: { ...graph, edges: [...graph.edges, edge] } });
}

export function removeNode(graph: FactoryGraph, nodeId: string): GraphResult<FactoryGraph> {
  if (!graph.nodes.some((node) => node.id === nodeId)) return failure("unknown-node", `Node "${nodeId}" was not found.`);
  return success({
    ...graph,
    nodes: graph.nodes.filter((node) => node.id !== nodeId),
    edges: graph.edges.filter((edge) => edge.fromNodeId !== nodeId && edge.toNodeId !== nodeId)
  });
}

export function removeEdge(graph: FactoryGraph, edgeId: string): GraphResult<FactoryGraph> {
  if (!graph.edges.some((edge) => edge.id === edgeId)) return failure("unknown-port", `Connection "${edgeId}" was not found.`);
  return success({
    ...graph,
    edges: graph.edges.filter((edge) => edge.id !== edgeId)
  });
}

export function moveNode(graph: FactoryGraph, nodeId: string, position: { x: number; y: number }): GraphResult<FactoryGraph> {
  if (!graph.nodes.some((node) => node.id === nodeId)) return failure("unknown-node", `Node "${nodeId}" was not found.`);
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return failure("invalid-position", "Node position must use finite coordinates.");
  return success({
    ...graph,
    nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, x: Math.max(0, position.x), y: Math.max(0, position.y) } : node)
  });
}

export function setNodeEnabled(graph: FactoryGraph, nodeId: string, enabled: boolean): GraphResult<FactoryGraph> {
  if (!graph.nodes.some((node) => node.id === nodeId)) return failure("unknown-node", `Node "${nodeId}" was not found.`);
  return success({ ...graph, nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, enabled } : node) });
}
