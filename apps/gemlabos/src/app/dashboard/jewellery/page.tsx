"use client";

import { useEffect, useState } from "react";
import { Plus, Sparkles } from "lucide-react";
import { ApiError, fetchJewelleryItems, fetchSamples, registerJewelleryItem } from "../../../lib/api";
import type { JewelleryItem, Sample } from "../../../lib/types";

export default function JewelleryPage() {
  const [items, setItems] = useState<JewelleryItem[]>([]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [loading, setLoading] = useState(true);
  const [sampleId, setSampleId] = useState("");
  const [metalType, setMetalType] = useState("");
  const [description, setDescription] = useState("");
  const [grossWeightGrams, setGrossWeightGrams] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    const [i, s] = await Promise.all([fetchJewelleryItems(), fetchSamples()]);
    setItems(i);
    setSamples(s);
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load jewellery items"))
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await registerJewelleryItem({
        sampleId,
        metalType: metalType || undefined,
        description,
        grossWeightGrams: grossWeightGrams ? Number(grossWeightGrams) : undefined,
      });
      setMetalType("");
      setDescription("");
      setGrossWeightGrams("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to register jewellery item");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Jewellery</h1>
          <p className="gl-page-subtitle">Mounted pieces registered for examination and appraisal.</p>
        </div>
      </div>

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card">
          <h2 className="gl-card-title">
            <Plus />
            Register jewellery item
          </h2>
          <div className="gl-field">
            <label htmlFor="sampleId">Sample</label>
            <select id="sampleId" value={sampleId} onChange={(e) => setSampleId(e.target.value)} required>
              <option value="" disabled>
                Select a sample…
              </option>
              {samples.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sampleNumber} — {s.description}
                </option>
              ))}
            </select>
          </div>
          <div className="gl-field">
            <label htmlFor="description">Description</label>
            <input id="description" value={description} onChange={(e) => setDescription(e.target.value)} required />
          </div>
          <div className="gl-field-row">
            <div className="gl-field">
              <label htmlFor="metalType">Metal type</label>
              <input id="metalType" value={metalType} onChange={(e) => setMetalType(e.target.value)} />
            </div>
            <div className="gl-field">
              <label htmlFor="grossWeightGrams">Gross weight (g)</label>
              <input
                id="grossWeightGrams"
                type="number"
                step="0.01"
                value={grossWeightGrams}
                onChange={(e) => setGrossWeightGrams(e.target.value)}
              />
            </div>
          </div>
          {error && <p className="gl-error">{error}</p>}
          <button type="submit" className="gl-button" disabled={submitting}>
            {submitting ? "Saving…" : "Register item"}
          </button>
        </form>

        <div className="gl-card">
          <h2 className="gl-card-title">
            <Sparkles />
            All jewellery items
          </h2>

          {loading ? (
            <div className="gl-skeleton" style={{ height: 180 }} />
          ) : items.length === 0 ? (
            <div className="gl-empty">
              <Sparkles />
              <p className="gl-empty-title">No jewellery items yet</p>
              <p className="gl-empty-sub">Register one against a sample using the form on the left.</p>
            </div>
          ) : (
            <div className="gl-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Jewellery #</th>
                    <th>Description</th>
                    <th>Metal</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id}>
                      <td>{i.jewelleryNumber}</td>
                      <td>{i.description}</td>
                      <td>{i.metalType ?? "—"}</td>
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
