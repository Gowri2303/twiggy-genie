import React from "react";

const STAGES = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "On the way" },
  { key: "DELIVERED", label: "Delivered" }
];

export default function OrderTracker({ order, onCancel }) {
  if (!order) return null;

  const isCancelled = order.status === "CANCELLED";
  const currentIdx = STAGES.findIndex(s => s.key === order.status);
  const canCancel = ["PLACED", "ACCEPTED"].includes(order.status);

  return (
    <div className={`order-card ${isCancelled ? "cancelled" : ""}`}>
      <div className="order-card-head">
        <div>
          <div className="order-title">
            {order.restaurantName || order.restaurantId}
          </div>
          <div className="order-sub">
            Order <code>{order.orderId.slice(0, 8)}</code> · ₹{order.total} · ETA ~{order.estimatedEtaMinutes || "?"} min
          </div>
        </div>
        <span className={`status-pill status-${order.status.toLowerCase()}`}>
          {order.status.replaceAll("_", " ")}
        </span>
      </div>

      {!isCancelled && (
        <div className="stage-track">
          {STAGES.map((stage, idx) => {
            const done = idx <= currentIdx;
            const active = idx === currentIdx;
            return (
              <div key={stage.key} className={`stage-node ${done ? "done" : ""} ${active ? "active" : ""}`}>
                <div className="stage-dot" />
                <span>{stage.label}</span>
              </div>
            );
          })}
        </div>
      )}

      <div className="order-meta">
        <span>📍 {order.deliveryAddress}</span>
        {canCancel && onCancel && (
          <button
            type="button"
            className="btn-cancel-sm"
            onClick={() => onCancel(order.orderId)}
          >
            Cancel order
          </button>
        )}
      </div>
    </div>
  );
}
