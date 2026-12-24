"use client";

import { useEffect, useState } from "react";
import { PackageSearch, Pencil, Plus } from "lucide-react";
import { ApiError, fetchCustomers, fetchSamples, hasPermission, registerSample, setSampleCustomer } from "../../../lib/api";
import type { Customer, Sample } from "../../../lib/types";

function customerName(customer: Customer): string {
  return customer.companyName || customer.fullName || customer.email || "Unnamed customer";
}

export default function SamplesPage() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [customerId, setCustomerId] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState<{ sampleId: string; customerId: string } | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const canSetCustomer = !loading && hasPermission("sample:create") && hasPermission("customer:read");
  const nameOf = new Map(customers.map((c) => [c.id, customerName(c)]));

  async function refresh() {
    const [s, c] = await Promise.all([fetchSamples(), fetchCustomers()]);
    setSamples(s);
    setCustomers(c);
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load samples"))
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await registerSample({ customerId: customerId || undefined, description });
      setDescription("");
      setCustomerId("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to register sample");
    } finally {
      setSubmitting(false);
    }
  }

  async function saveCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!editing?.customerId) return;
    setRowError(null);
    setSubmitting(true);
    try {
      await setSampleCustomer(editing.sampleId, editing.customerId);
      setEditing(null);
      await refresh();
    } catch (err) {
      setRowError(err instanceof ApiError ? err.message : "Could not save the customer. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Samples</h1>
          <p className="gl-page-subtitle">Intake and chain-of-custody records for incoming items.</p>
        </div>
      </div>

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card">
          <h2 className="gl-card-title">
            <Plus />
            Register sample
          </h2>
          <div className="gl-field">
            <label htmlFor="customerId">Customer (optional)</label>
            <select id="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">— none —</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {customerName(c)}
                </option>
              ))}
            </select>
            <span style={{ fontSize: "0.8125rem", lineHeight: 1.5, color: "var(--gl-fg-muted)" }}>
              Certificate e-mails go to this customer.
            </span>
          </div>
          <div className="gl-field">
            <label htmlFor="description">Description</label>
            <textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. One loose cushion-cut sapphire, submitted for identification"
              required
              rows={3}
            />
          </div>
          {error && <p className="gl-error">{error}</p>}
          <button type="submit" className="gl-button" disabled={submitting}>
            {submitting ? "Saving…" : "Register sample"}
          </button>
        </form>

        <div className="gl-card">
          <h2 className="gl-card-title">
            <PackageSearch />
            All samples
          </h2>

          {loading ? (
            <div className="gl-skeleton" style={{ height: 180 }} />
          ) : samples.length === 0 ? (
            <div className="gl-empty">
              <PackageSearch />
              <p className="gl-empty-title">No samples yet</p>
              <p className="gl-empty-sub">Register your first sample using the form on the left.</p>
            </div>
          ) : (
            <div className="gl-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Sample #</th>
                    <th>Description</th>
                    <th>Customer</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {samples.map((s) => (
                    <tr key={s.id}>
                      <td>{s.sampleNumber}</td>
                      <td>{s.description}</td>
                      <td>
                        {editing?.sampleId === s.id ? (
                          <form onSubmit={saveCustomer} className="gl-field" style={{ minWidth: 190, margin: 0 }}>
                            <select
                              autoFocus
                              required
                              aria-label={`Customer of ${s.sampleNumber}`}
                              value={editing.customerId}
                              onChange={(e) => setEditing({ sampleId: s.id, customerId: e.target.value })}
                            >
                              <option value="" disabled>
                                Choose…
                              </option>
                              {customers.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {customerName(c)}
                                </option>
                              ))}
                            </select>
                            {rowError && (
                              <p className="gl-error" role="alert" style={{ margin: 0 }}>
                                {rowError}
                              </p>
                            )}
                            <div style={{ display: "flex", gap: "0.5rem" }}>
                              <button type="submit" className="gl-button gl-button-sm" disabled={submitting}>
                                Save
                              </button>
                              <button
                                type="button"
                                className="gl-button-secondary gl-button-sm"
                                onClick={() => setEditing(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
                            {s.customerId && <span>{nameOf.get(s.customerId) ?? "—"}</span>}
                            {canSetCustomer && !s.customerLocked ? (
                              <button
                                type="button"
                                className="gl-button-secondary gl-button-sm"
                                aria-label={`${s.customerId ? "Change" : "Add"} customer of ${s.sampleNumber}`}
                                onClick={() => {
                                  setRowError(null);
                                  setEditing({ sampleId: s.id, customerId: s.customerId ?? "" });
                                }}
                              >
                                {s.customerId ? <Pencil aria-hidden /> : <Plus aria-hidden />}
                                {s.customerId ? "Change" : "Add"}
                              </button>
                            ) : (
                              !s.customerId && "—"
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className="gl-badge gl-badge-neutral">{s.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
