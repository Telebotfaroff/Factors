import { useMemo } from "react";
import { machines, resources } from "./content";
import type { FactoryGraph } from "./graph/types";
import type { SimulationState } from "./simulation/types";
import { formatCreditBalance, type EconomyState } from "./economy/types";
import { getMarketBuyPrice, getMarketPrice, getMarketSellPrice, getSellableMachineInventory } from "./economy/market";

interface MarketWorkspaceProps {
  economyState: EconomyState;
  graph: FactoryGraph;
  simulation: SimulationState;
  marketResourceId: string;
  marketQuantity: string;
  marketSource: string;
  marketTargetNode: string;
  marketNotice: { kind: "success" | "error"; message: string } | null;
  onChangeResourceId: (id: string) => void;
  onChangeQuantity: (qty: string) => void;
  onChangeSource: (src: string) => void;
  onChangeTargetNode: (nodeId: string) => void;
  onBuy: () => void;
  onSell: () => void;
  onDeliver: () => void;
  onToggleAutoSell: () => void;
  onUpdateAutoSellPolicy: (resourceId: string, patch: { enabled?: boolean; reserveQuantity?: number; minimumPrice?: number }) => void;
}

const machineById = new Map(machines.map((m) => [m.id, m]));

export default function MarketWorkspace({
  economyState,
  graph,
  simulation,
  marketResourceId,
  marketQuantity,
  marketSource,
  marketTargetNode,
  marketNotice,
  onChangeResourceId,
  onChangeQuantity,
  onChangeSource,
  onChangeTargetNode,
  onBuy,
  onSell,
  onDeliver,
  onToggleAutoSell,
  onUpdateAutoSellPolicy
}: MarketWorkspaceProps) {
  const marketResource = resources.find((resource) => resource.id === marketResourceId) ?? resources[0]!;
  const marketAmount = Number(marketQuantity);
  const marketBuyUnitPrice = getMarketBuyPrice(economyState, marketResourceId);
  const marketSellUnitPrice = getMarketSellPrice(economyState, marketResourceId);
  const marketBuyPreviewMilli = Math.round(marketBuyUnitPrice * (Number.isFinite(marketAmount) ? marketAmount : 0) * 1000);
  const marketSellPreviewMilli = Math.round(marketSellUnitPrice * (Number.isFinite(marketAmount) ? marketAmount : 0) * 1000);

  const machineStock = graph.nodes.filter((node) => (simulation.inventory[node.id]?.[marketResourceId] ?? 0) > 0);
  const sellableForSource = marketSource === "warehouse"
    ? (economyState.warehouseInventory[marketResourceId] ?? 0)
    : getSellableMachineInventory(
      { ...graph, nodes: graph.nodes.filter((node) => node.id === marketSource) },
      simulation,
      marketResourceId
    );

  const marketTotals = useMemo(() => {
    let warehouseUnits = 0;
    let warehouseValueMilli = 0;
    let machineUnits = 0;
    let machineValueMilli = 0;

    for (const [resId, qty] of Object.entries(economyState.warehouseInventory)) {
      if (qty <= 0) continue;
      warehouseUnits += qty;
      warehouseValueMilli += Math.round(qty * getMarketSellPrice(economyState, resId) * 1000);
    }

    for (const nodeInv of Object.values(simulation.inventory)) {
      for (const [resId, qty] of Object.entries(nodeInv)) {
        if (qty <= 0) continue;
        machineUnits += qty;
        machineValueMilli += Math.round(qty * getMarketSellPrice(economyState, resId) * 1000);
      }
    }

    let totalSalesMilli = 0;
    let totalPurchasesMilli = 0;
    let trades = 0;
    for (const entry of economyState.ledger) {
      if (entry.category === "market-sale") {
        totalSalesMilli += entry.amountMilliCredits;
        trades += 1;
      } else if (entry.category === "market-purchase") {
        totalPurchasesMilli += Math.abs(entry.amountMilliCredits);
        trades += 1;
      }
    }

    return {
      warehouseUnits,
      warehouseValueMilli,
      machineUnits,
      totalStockUnits: warehouseUnits + machineUnits,
      totalStockValueMilli: warehouseValueMilli + machineValueMilli,
      totalSalesMilli,
      totalPurchasesMilli,
      netTradingMilli: totalSalesMilli - totalPurchasesMilli,
      trades
    };
  }, [economyState, simulation.inventory]);

  const totalOwnedForResource = (resourceId: string) =>
    (economyState.warehouseInventory[resourceId] ?? 0) +
    graph.nodes.reduce((sum, node) => sum + (simulation.inventory[node.id]?.[resourceId] ?? 0), 0);

  return (
    <section className="management-screen market-screen">
      <div className="screen-heading">
        <div>
          <small className="eyebrow">COMMODITIES EXCHANGE</small>
          <h1>Industrial Market</h1>
          <p>Buy production inputs, sell surplus materials and manage warehouse deliveries.</p>
        </div>
        <span className="phase-pill">LIVE PRICING</span>
      </div>

      <div className="market-summary-grid market-summary-grid-4">
        <article className="market-summary-card">
          <small>FACTORY BALANCE</small>
          <strong>₡{formatCreditBalance(economyState.balanceMilliCredits)}</strong>
          <span>Available credits</span>
        </article>
        <article className="market-summary-card">
          <small>WAREHOUSE ITEMS</small>
          <strong>{marketTotals.warehouseUnits.toFixed(2)}</strong>
          <span>Est. value ₡{formatCreditBalance(marketTotals.warehouseValueMilli)}</span>
        </article>
        <article className="market-summary-card">
          <small>TOTAL SITE STOCK</small>
          <strong>{marketTotals.totalStockUnits.toFixed(2)}</strong>
          <span>Warehouse + machines · ₡{formatCreditBalance(marketTotals.totalStockValueMilli)}</span>
        </article>
        <article className="market-summary-card">
          <small>NET MARKET PROFIT</small>
          <strong>{marketTotals.netTradingMilli < 0 ? "−" : ""}₡{formatCreditBalance(Math.abs(marketTotals.netTradingMilli))}</strong>
          <span>{marketTotals.trades} trades · Sales ₡{formatCreditBalance(marketTotals.totalSalesMilli)}</span>
        </article>
      </div>

      <div className="market-workbench">
        <section className="market-trade-card">
          <div className="power-card-heading">
            <div><small className="eyebrow">TRADE DESK</small><h2>Buy & sell resources</h2></div>
            <span>₡ CREDITS</span>
          </div>
          <label className="market-field">
            <span>Resource</span>
            <select
              value={marketResourceId}
              onChange={(event) => onChangeResourceId(event.target.value)}
              aria-label="Market resource"
            >
              {resources.filter((resource) => resource.canBuy || resource.canSell).map((resource) => (
                <option key={resource.id} value={resource.id}>{resource.name}</option>
              ))}
            </select>
          </label>
          <div className="market-price-strip">
            <div><small>BUY PRICE / UNIT</small><strong>₡{marketBuyUnitPrice.toFixed(2)}</strong></div>
            <div><small>SELL PRICE / UNIT</small><strong>₡{marketSellUnitPrice.toFixed(2)}</strong></div>
            <div><small>PRICE INDEX</small><strong>{((economyState.marketPriceIndex[marketResourceId] ?? 10000) / 100).toFixed(1)}%</strong></div>
          </div>
          <label className="market-field">
            <span>Quantity</span>
            <input
              aria-label="Market quantity"
              type="number"
              min="0.01"
              max="1000000"
              step="0.01"
              value={marketQuantity}
              onChange={(event) => onChangeQuantity(event.target.value)}
            />
          </label>
          <div className="market-preview">
            <span>Estimated buy cost</span>
            <strong>₡{formatCreditBalance(marketBuyPreviewMilli)}</strong>
          </div>
          <div className="market-preview">
            <span>Estimated sale proceeds</span>
            <strong>₡{formatCreditBalance(marketSellPreviewMilli)}</strong>
          </div>
          <div className="market-trade-actions">
            <button
              className="market-buy-button"
              disabled={!marketResource.canBuy || !Number.isFinite(marketAmount) || marketAmount <= 0}
              onClick={onBuy}
            >
              Buy into warehouse
            </button>
            <button
              className="market-sell-button"
              disabled={!marketResource.canSell || !Number.isFinite(marketAmount) || marketAmount <= 0 || marketAmount > sellableForSource + 1e-9}
              onClick={onSell}
            >
              Sell selected stock
            </button>
          </div>
          <label className="market-field">
            <span>Sell from</span>
            <select aria-label="Sell stock source" value={marketSource} onChange={(event) => onChangeSource(event.target.value)}>
              <option value="warehouse">Central warehouse ({(economyState.warehouseInventory[marketResourceId] ?? 0).toFixed(2)})</option>
              {machineStock.map((node) => (
                <option key={node.id} value={node.id}>
                  {machineById.get(node.machineId)?.name ?? node.machineId} · {node.id}
                </option>
              ))}
            </select>
          </label>
          <div className="market-stock-note">
            Sellable from selected source: <strong>{sellableForSource.toFixed(2)}</strong> units. Recipe-ready input sets are protected.
          </div>
          {marketNotice && (
            <p className={marketNotice.kind === "success" ? "market-notice success" : "market-notice error"} role="status">
              {marketNotice.message}
            </p>
          )}
        </section>

        <section className="market-trade-card">
          <div className="power-card-heading">
            <div><small className="eyebrow">WAREHOUSE LOGISTICS</small><h2>Deliver to production</h2></div>
            <span>{Object.keys(economyState.warehouseInventory).length} RESOURCES</span>
          </div>
          <p className="market-help">
            Purchased materials wait here until you deliver them to a machine. Only machines with a matching input port can receive a resource.
          </p>
          <label className="market-field">
            <span>Destination machine</span>
            <select
              aria-label="Destination machine"
              value={marketTargetNode}
              onChange={(event) => onChangeTargetNode(event.target.value)}
            >
              <option value="">Choose a machine</option>
              {graph.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {machineById.get(node.machineId)?.name ?? node.machineId} · {node.id}
                </option>
              ))}
            </select>
          </label>
          <div className="market-warehouse-list">
            {Object.entries(economyState.warehouseInventory).filter(([, amount]) => amount > 1e-9).length ? (
              Object.entries(economyState.warehouseInventory)
                .filter(([, amount]) => amount > 1e-9)
                .map(([resourceId, amount]) => (
                  <div className="market-warehouse-row" key={resourceId}>
                    <div>
                      <strong>{resources.find((item) => item.id === resourceId)?.name ?? resourceId}</strong>
                      <small>{resourceId} · Value ₡{(amount * getMarketSellPrice(economyState, resourceId)).toFixed(2)}</small>
                    </div>
                    <strong>{amount.toFixed(2)}</strong>
                  </div>
                ))
            ) : (
              <p className="market-empty">Your central warehouse is empty. Buy materials to stock it.</p>
            )}
          </div>
          <button
            className="market-deliver-button"
            disabled={!marketTargetNode || !Number.isFinite(marketAmount) || marketAmount <= 0 || marketAmount > (economyState.warehouseInventory[marketResourceId] ?? 0) + 1e-9}
            onClick={onDeliver}
          >
            Deliver {marketResource.name} to selected machine
          </button>
        </section>
      </div>

      <section className="market-catalogue">
        <div className="ledger-heading">
          <h2>Market catalogue</h2>
          <span>{resources.filter((resource) => resource.canBuy || resource.canSell).length} tradable resources</span>
        </div>
        <div className="market-catalogue-grid">
          {resources.filter((resource) => resource.canBuy || resource.canSell).map((resource) => {
            const owned = totalOwnedForResource(resource.id);
            return (
              <button
                className={marketResourceId === resource.id ? "market-item selected" : "market-item"}
                key={resource.id}
                onClick={() => onChangeResourceId(resource.id)}
              >
                <span>
                  <strong>{resource.name}</strong>
                  <small>
                    {resource.category} · {resource.canBuy ? "BUY" : "NO BUY"} / {resource.canSell ? "SELL" : "NO SELL"}
                    {owned > 0 ? ` · Stock ${owned.toFixed(1)}` : ""}
                  </small>
                </span>
                <b>₡{getMarketPrice(economyState, resource.id).toFixed(2)}</b>
              </button>
            );
          })}
        </div>
      </section>

      <section className="market-auto-panel">
        <div className="market-auto-heading">
          <div>
            <small className="eyebrow">FACTORY AUTOPILOT</small>
            <h2>Automatic selling</h2>
            <p>Sell surplus stock while keeping your configured reserve and protected production inputs.</p>
          </div>
          <button
            className={economyState.autoSellEnabled ? "market-auto-toggle enabled" : "market-auto-toggle"}
            aria-label={economyState.autoSellEnabled ? "Pause automatic selling" : "Enable automatic selling"}
            onClick={onToggleAutoSell}
          >
            {economyState.autoSellEnabled ? "AUTOPILOT ON" : "AUTOPILOT OFF"}
          </button>
        </div>
        <div className="market-auto-list">
          {resources.filter((resource) => resource.canSell).map((resource) => {
            const policy = economyState.autoSellPolicies[resource.id] ?? { enabled: false, reserveQuantity: 0, minimumPrice: 0 };
            const stock = totalOwnedForResource(resource.id);
            return (
              <div className="market-auto-row" key={resource.id}>
                <div className="market-auto-resource">
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`Auto sell ${resource.name}`}
                      checked={policy.enabled}
                      onChange={(event) => onUpdateAutoSellPolicy(resource.id, { enabled: event.target.checked })}
                    />
                    <strong>{resource.name}</strong>
                  </label>
                  <small>{stock.toFixed(2)} units available · quote ₡{getMarketSellPrice(economyState, resource.id).toFixed(2)}</small>
                </div>
                <label className="market-auto-input">
                  <span>Keep reserve</span>
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    step="0.01"
                    aria-label={`Reserve ${resource.name}`}
                    value={policy.reserveQuantity}
                    onChange={(event) => onUpdateAutoSellPolicy(resource.id, { reserveQuantity: Number(event.target.value) })}
                  />
                </label>
                <label className="market-auto-input">
                  <span>Price floor / unit</span>
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    step="0.01"
                    aria-label={`Minimum price ${resource.name}`}
                    value={policy.minimumPrice}
                    onChange={(event) => onUpdateAutoSellPolicy(resource.id, { minimumPrice: Number(event.target.value) })}
                  />
                </label>
              </div>
            );
          })}
        </div>
        <p className="market-help">Automatic sales run with the factory simulation. Machine recipe inputs remain protected. A zero price floor accepts any market quote.</p>
      </section>

      <section className="market-catalogue">
        <div className="ledger-heading">
          <h2>Recent market transactions</h2>
          <span>{marketTotals.trades} trades</span>
        </div>
        {economyState.ledger.filter((entry) => entry.category === "market-purchase" || entry.category === "market-sale").slice(0, 8).map((entry) => (
          <div className="ledger-row" key={entry.id}>
            <div>
              <strong>{entry.description}</strong>
              <small>{entry.quantity?.toFixed(2)} units · ₡{entry.unitPriceCreditsPerMwh.toFixed(2)} per unit</small>
            </div>
            <strong className={entry.amountMilliCredits < 0 ? "ledger-expense" : "ledger-income"}>
              {entry.amountMilliCredits < 0 ? "−" : "+"}₡{formatCreditBalance(Math.abs(entry.amountMilliCredits))}
            </strong>
          </div>
        ))}
        {!economyState.ledger.some((entry) => entry.category === "market-purchase" || entry.category === "market-sale") && (
          <p className="market-empty">No market trades yet.</p>
        )}
      </section>
    </section>
  );
}
