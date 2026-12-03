"use client";

import { useEffect, useState } from "react";
import { ApiError, createCustomer, fetchCustomers } from "../../../lib/api";
import type { Customer } from "../../../lib/types";

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [fullName, setFullName] = useState("");
  const [country, setCountry] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    setCustomers(await fetchCustomers());
  }

  useEffect(() => {
    refresh().catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load customers"));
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
    <div style={{ display: "grid", gap: "1.5rem", gridTemplateColumns: "1fr 1.4fr" }}>
      <form onSubmit={handleSubmit} className="gl-card">
        <h2 style={{ marginTop: 0 }}>Add customer</h2>
        <div className="gl-field">
          <label htmlFor="fullName">Full name</label>
          <input id="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
        </div>
        <div className="gl-field">
          <label htmlFor="country">Country</label>
          <input id="country" value={country} onChange={(e) => setCountry(e.target.value)} required />
        </div>
        <div className="gl-field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {error && <p className="gl-error">{error}</p>}
        <button type="submit" className="gl-button" disabled={submitting}>
          {submitting ? "Saving…" : "Add customer"}
        </button>
      </form>

      <div className="gl-card">
        <h2 style={{ marginTop: 0 }}>Customers</h2>
        <table>
          <thead>
            <tr>
              <th>Name</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.id}>
                <td>{c.fullName ?? c.companyName ?? c.id}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
