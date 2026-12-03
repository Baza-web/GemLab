"use client";

import { useEffect, useState } from "react";
import { ApiError, fetchCustomers, fetchSamples, registerSample } from "../../../lib/api";
import type { Customer, Sample } from "../../../lib/types";

export default function SamplesPage() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    const [s, c] = await Promise.all([fetchSamples(), fetchCustomers()]);
    setSamples(s);
    setCustomers(c);
  }

  useEffect(() => {
    refresh().catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load samples"));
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

  return (
    <div style={{ display: "grid", gap: "1.5rem", gridTemplateColumns: "1fr 1.4fr" }}>
      <form onSubmit={handleSubmit} className="gl-card">
        <h2 style={{ marginTop: 0 }}>Register sample</h2>
        <div className="gl-field">
          <label htmlFor="customerId">Customer (optional)</label>
          <select id="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">— none —</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName ?? c.companyName ?? c.id}
              </option>
            ))}
          </select>
        </div>
        <div className="gl-field">
          <label htmlFor="description">Description</label>
          <textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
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
        <h2 style={{ marginTop: 0 }}>Samples</h2>
        <table>
          <thead>
            <tr>
              <th>Sample #</th>
              <th>Description</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((s) => (
              <tr key={s.id}>
                <td>{s.sampleNumber}</td>
                <td>{s.description}</td>
                <td>{s.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
