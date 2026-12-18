import React from "react";
export function StatusBadge({ value }) {
  return (
    <span
      className={
        "management-status status-" + String(value).replace(/[^a-z_]/g, "")
      }
    >
      {String(value ?? "Unknown").replaceAll("_", " ")}
    </span>
  );
}
export function ManagementTable({ headers, children, empty = false }) {
  return (
    <div className="management-table-scroll">
      <table className="management-table">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty && <p className="management-empty">No records on this page.</p>}
    </div>
  );
}
