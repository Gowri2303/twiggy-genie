import React, { useState } from "react";

export default function ToolTrace({ toolCalls }) {
  const [open, setOpen] = useState(false);

  if (!toolCalls || toolCalls.length === 0) return null;

  const errorCount = toolCalls.filter(t => t.isError).length;

  return (
    <div className="tool-trace">
      <button
        type="button"
        className="tool-trace-toggle"
        onClick={() => setOpen(v => !v)}
      >
        <span className="tool-dot" />
        <span>
          {toolCalls.length} MCP tool call{toolCalls.length > 1 ? "s" : ""}
          {errorCount > 0 ? ` · ${errorCount} blocked` : ""}
        </span>
        <span className="chevron">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="tool-trace-list">
          {toolCalls.map((tc, i) => (
            <div key={i} className={`tool-step ${tc.isError ? "is-error" : ""}`}>
              <div className="tool-step-head">
                <code className="tool-name">{tc.tool}</code>
                <span className="tool-time">{tc.durationMs ?? 0}ms</span>
              </div>
              <div className="tool-summary">{tc.summary}</div>
              {tc.args && Object.keys(tc.args).length > 0 && (
                <pre className="tool-args">{JSON.stringify(tc.args)}</pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
