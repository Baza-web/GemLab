"use client";

import { useEffect, useState } from "react";
import { Gem, Plus } from "lucide-react";
import { ApiError, fetchGemstones, fetchSamples, registerGemstone } from "../../../lib/api";
import type { Gemstone, Sample } from "../../../lib/types";

export default function GemstonesPage() {
  const [gemstones, setGemstones] = useState<Gemstone[]>([]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [loading, setLoading] = useState(true);
  const [sampleId, setSampleId] = useState("");
  const [species, setSpecies] = useState("");
  const [variety, setVariety] = useState("");
  const [color, setColor] = useState("");
  const [weightCarats, setWeightCarats] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function refresh() {
    const [g, s] = await Promise.all([fetchGemstones(), fetchSamples()]);
    setGemstones(g);
    setSamples(s);
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load gemstones"))
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await registerGemstone({
        sampleId,
        species,
        variety: variety || undefined,
        color: color || undefined,
        weightCarats: weightCarats ? Number(weightCarats) : undefined,
      });
      setSpecies("");
      setVariety("");
      setColor("");
      setWeightCarats("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to register gemstone");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Gemstones</h1>
          <p className="gl-page-subtitle">The digital passport root for every loose stone or parcel.</p>
        </div>
      </div>

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card">
          <h2 className="gl-card-title">
            <Plus />
            Register gemstone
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
            <label htmlFor="species">Species</label>
            <input id="species" value={species} onChange={(e) => setSpecies(e.target.value)} required />
          </div>
          <div className="gl-field-row">
            <div className="gl-field">
              <label htmlFor="variety">Variety</label>
              <input id="variety" value={variety} onChange={(e) => setVariety(e.target.value)} />
            </div>
            <div className="gl-field">
              <label htmlFor="color">Color</label>
              <input id="color" value={color} onChange={(e) => setColor(e.target.value)} />
            </div>
          </div>
          <div className="gl-field">
            <label htmlFor="weightCarats">Weight (carats)</label>
            <input
              id="weightCarats"
              type="number"
              step="0.01"
              value={weightCarats}
              onChange={(e) => setWeightCarats(e.target.value)}
            />
          </div>
          {error && <p className="gl-error">{error}</p>}
          <button type="submit" className="gl-button" disabled={submitting}>
            {submitting ? "Saving…" : "Register gemstone"}
          </button>
        </form>

        <div className="gl-card">
          <h2 className="gl-card-title">
            <Gem />
            All gemstones
          </h2>

          {loading ? (
            <div className="gl-skeleton" style={{ height: 180 }} />
          ) : gemstones.length === 0 ? (
            <div className="gl-empty">
              <Gem />
              <p className="gl-empty-title">No gemstones yet</p>
              <p className="gl-empty-sub">Register one against a sample using the form on the left.</p>
            </div>
          ) : (
            <div className="gl-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Gemstone #</th>
                    <th>Species</th>
                    <th>Variety</th>
                    <th>Color</th>
                    <th>Carats</th>
                  </tr>
                </thead>
                <tbody>
                  {gemstones.map((g) => (
                    <tr key={g.id}>
                      <td>{g.gemstoneNumber}</td>
                      <td>{g.species}</td>
                      <td>{g.variety ?? "—"}</td>
                      <td>{g.color ?? "—"}</td>
                      <td>{g.weightCarats ?? "—"}</td>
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
