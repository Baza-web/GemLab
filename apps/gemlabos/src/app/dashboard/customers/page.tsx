"use client";

import { useEffect, useState } from "react";
import { Plus, Users } from "lucide-react";
import { ApiError, createCustomer, fetchCustomers } from "../../../lib/api";
import type { Customer } from "../../../lib/types";

function initials(customer: Customer): string {
  const name = customer.fullName ?? customer.companyName ?? "?";
  const parts = name.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    setCustomers(await fetchCustomers());
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load customers"))
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createCustomer({ fullName, country, email: email || undefined });
      setFullName("");
      setCountry("");
      setEmail("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create customer");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Customers</h1>
          <p className="gl-page-subtitle">Individuals and companies submitting items for testing.</p>
        </div>
      </div>

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card">
          <h2 className="gl-card-title">
            <Plus />
            Add customer
          </h2>
          <div className="gl-field">
            <label htmlFor="fullName">Full name</label>
            <input id="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div className="gl-field-row">
            <div className="gl-field">
              <label htmlFor="country">Country</label>
              <input id="country" value={country} onChange={(e) => setCountry(e.target.value)} required />
            </div>
            <div className="gl-field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
          </div>
          {error && <p className="gl-error">{error}</p>}
          <button type="submit" className="gl-button" disabled={submitting}>
            {submitting ? "Saving…" : "Add customer"}
          </button>
        </form>

        <div className="gl-card">
          <h2 className="gl-card-title">
            <Users />
            All customers
          </h2>

          {loading ? (
            <div className="gl-skeleton" style={{ height: 180 }} />
          ) : customers.length === 0 ? (
            <div className="gl-empty">
              <Users />
              <p className="gl-empty-title">No customers yet</p>
              <p className="gl-empty-sub">Add one using the form on the left.</p>
            </div>
          ) : (
            <div className="gl-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Country</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                          <div
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: "50%",
                              background: "var(--gl-accent-soft)",
                              color: "var(--gl-accent-strong)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              flexShrink: 0,
                            }}
                          >
                            {initials(c)}
                          </div>
                          <div>
                            <div>{c.fullName ?? c.companyName ?? c.id}</div>
                            {c.email && (
                              <div style={{ fontSize: "0.78rem", color: "var(--gl-fg-faint)" }}>{c.email}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>{c.country ?? "—"}</td>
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
