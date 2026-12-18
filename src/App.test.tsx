import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "./App";
import { machines } from "./content";
import { useGraphStore } from "./graph/store";
import { resetPowerNetwork } from "./power/network";

afterEach(() => { useGraphStore.getState().reset(); resetPowerNetwork(); });

describe("NODEWORKS graph workspace", () => {
  it("starts on an empty factory canvas", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Build your first production node." })).toBeInTheDocument();
  });

  it("opens the machine library and places a machine node", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    expect(screen.getByLabelText("Available machine catalogue")).toBeInTheDocument();
    expect(screen.getByText(`${machines.filter((machine) => machine.sector !== "power").length} machines`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Build Iron Ore Extractor" }));
    expect(screen.getByText("node-1 · extraction")).toBeInTheDocument();
    expect(useGraphStore.getState().graph.nodes).toHaveLength(1);
    expect(screen.getByText("8,800.00")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Iron Ore Extractor installed successfully.");
  });

  it("connects an extractor output to a compatible smelter input", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Iron Ore Extractor" }));
    fireEvent.click(screen.getByRole("button", { name: "Build Smelter" }));
    fireEvent.click(screen.getByRole("button", { name: "Output iron_ore from node-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Input iron_ore, copper_ore from node-2" }));
    expect(useGraphStore.getState().graph.edges).toHaveLength(1);
  });

  it("asks which resource to carry when ports share multiple resources", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Crusher" }));
    fireEvent.click(screen.getByRole("button", { name: "Build Smelter" }));
    fireEvent.click(screen.getByRole("button", { name: "Output iron_ore, copper_ore, bauxite, quartz from node-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Input iron_ore, copper_ore from node-2" }));
    fireEvent.click(screen.getByRole("button", { name: "copper_ore" }));
    expect(useGraphStore.getState().graph.edges[0]?.resourceId).toBe("copper_ore");
  });

  it("installs power generators inside the Power House, not on the factory canvas", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Power House/ }));
    expect(screen.getByLabelText("Power House node canvas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open power equipment picker" }));
    fireEvent.click(screen.getByRole("button", { name: "Install Solar Array" }));
    expect(screen.getAllByText("Solar Array").length).toBeGreaterThan(0);
    expect(screen.getByText("node-1 · Enabled")).toBeInTheDocument();
    expect(screen.getByText("External grid")).toBeInTheDocument();
    expect(screen.getByText("Electricity account")).toBeInTheDocument();
    expect(screen.getAllByText("9,100.00").length).toBeGreaterThan(0);
    expect(screen.getByText(/No electricity transactions yet/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /Factory/ })[0]!);
    expect(screen.queryByText("Solar Array")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Build your first production node." })).toBeInTheDocument();
  });

  it("connects power equipment through the Power Bus to the Factory Grid", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Power House/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open power equipment picker" }));
    fireEvent.click(screen.getByRole("button", { name: "Install Solar Array" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect output from Solar Array" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect input on Power Bus" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect output from Power Bus" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect input on Factory Grid" }));
    expect(screen.getByText("2.0 MW gen · LINKED")).toBeInTheDocument();
    expect(screen.getByText("2 cables · Bus linked")).toBeInTheDocument();
  });

  it("auto-wires Power House nodes and displays installed capacity totals", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Power House/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open power equipment picker" }));
    fireEvent.click(screen.getByRole("button", { name: "Install Solar Array" }));
    fireEvent.click(screen.getByRole("button", { name: /Auto-wire grid/ }));
    expect(screen.getByText("2.0 MW · 1/1")).toBeInTheDocument();
    expect(screen.getByText("2.0 MW gen · LINKED")).toBeInTheDocument();
  });

  it("allows disconnecting an edge directly from the Factory canvas", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Iron Ore Extractor" }));
    fireEvent.click(screen.getByRole("button", { name: "Build Smelter" }));
    fireEvent.click(screen.getByRole("button", { name: "Output iron_ore from node-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Input iron_ore, copper_ore from node-2" }));
    expect(useGraphStore.getState().graph.edges).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Disconnect iron_ore from node-1 to node-2" }));
    expect(useGraphStore.getState().graph.edges).toHaveLength(0);
  });

  it("switches to Factory Management and reads shared graph and production totals", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Iron Ore Extractor" }));
    fireEvent.click(screen.getByRole("button", { name: /Management/ }));
    expect(screen.getByRole("heading", { name: "Factory Management" })).toBeInTheDocument();
    expect(screen.getByText("Production & inventory totals")).toBeInTheDocument();
    expect(screen.getByText("Missions & progression")).toBeInTheDocument();
    expect(screen.getByText("₡1,200")).toBeInTheDocument();
  });
  it("provides canvas zoom controls and resets the view", () => {
    render(<App />);
    expect(screen.getByText("100%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("110%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reset canvas view" }));
    expect(screen.getByText("100%")).toBeInTheDocument();
  });

  it("opens the machine inspector with ports, recipes and connections", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Iron Ore Extractor" }));
    fireEvent.click(screen.getByRole("button", { name: "Inspect" }));
    expect(screen.getByRole("complementary", { name: "Machine inspector" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Iron Ore Extractor" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete machine" })).toBeInTheDocument();
    expect(screen.getByText("Resource ports")).toBeInTheDocument();
    expect(screen.getByText("Production recipes")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete machine" }));
    expect(useGraphStore.getState().graph.nodes).toHaveLength(0);
    expect(screen.queryByRole("complementary", { name: "Machine inspector" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    expect(screen.queryByRole("complementary", { name: "Machine inspector" })).not.toBeInTheDocument();
  });


  it("buys materials into the warehouse and delivers them to a compatible machine", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /Open machine library/ }));
    fireEvent.click(screen.getByRole("button", { name: "Build Smelter" }));
    fireEvent.click(screen.getAllByRole("button", { name: /Market/ })[0]);
    expect(screen.getByRole("heading", { name: "Industrial Market" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Market quantity" }), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Buy into warehouse" }));
    expect(screen.getByText("₡8,174.32")).toBeInTheDocument();
    expect(screen.getAllByText("3.00").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("combobox", { name: "Destination machine" }), { target: { value: "node-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Deliver Iron Ore to selected machine" }));
    expect(screen.getByText(/Delivered 3.00 Iron Ore to Smelter/)).toBeInTheDocument();
    expect(screen.getByText(/Your central warehouse is empty/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Factory$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Inspect" }));
    expect(screen.getByText("iron ore")).toBeInTheDocument();
    expect(screen.getAllByText("3.00").length).toBeGreaterThan(0);
  });

  it("configures automatic selling with per-resource reserves and price floors", () => {
    render(<App />);
    fireEvent.click(screen.getAllByRole("button", { name: /Market/ })[0]);
    expect(screen.getByRole("button", { name: "Enable automatic selling" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enable automatic selling" }));
    expect(screen.getByRole("button", { name: "Pause automatic selling" })).toBeInTheDocument();
    const ironAutoSell = screen.getByRole("checkbox", { name: "Auto sell Iron Ore" });
    fireEvent.click(ironAutoSell);
    expect(ironAutoSell).toBeChecked();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Reserve Iron Ore" }), { target: { value: "25" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minimum price Iron Ore" }), { target: { value: "9.5" } });
    expect(screen.getByRole("spinbutton", { name: "Reserve Iron Ore" })).toHaveValue(25);
    expect(screen.getByRole("spinbutton", { name: "Minimum price Iron Ore" })).toHaveValue(9.5);
  });
});
