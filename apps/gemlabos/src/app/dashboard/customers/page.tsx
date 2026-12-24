"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Pencil, Plus, Users } from "lucide-react";
import { ApiError, createCustomer, fetchCustomers, hasPermission, updateCustomer } from "../../../lib/api";
import { CUSTOMER_TYPE_LABELS, type Customer, type CustomerType } from "../../../lib/types";
import "../clientEmails.css";

interface CustomerForm {
  type: CustomerType | "";
  companyName: string;
  fullName: string;
  country: string;
  email: string;
  phone: string;
  certificateEmails: boolean;
}

const EMPTY: CustomerForm = {
  type: "",
  companyName: "",
  fullName: "",
  country: "",
  email: "",
  phone: "",
  certificateEmails: true,
};

function displayName(customer: Customer): string {
  return customer.companyName || customer.fullName || customer.email || "Unnamed customer";
}

function initials(customer: Customer): string {
  return displayName(customer)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<CustomerForm>(EMPTY);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const canEdit = !loading && hasPermission("customer:update");
  const isPerson = form.type === "INDIVIDUAL";

  async function refresh() {
    setCustomers(await fetchCustomers());
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load customers"))
      .finally(() => setLoading(false));
  }, []);

  function set<K extends keyof CustomerForm>(key: K, value: CustomerForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSaved(null);
  }

  function startEdit(customer: Customer) {
    setEditing(customer);
    setError(null);
    setSaved(null);
    setForm({
      type: customer.type ?? "",
      companyName: customer.companyName ?? "",
      fullName: customer.fullName ?? "",
      country: customer.country ?? "",
      email: customer.email ?? "",
      phone: customer.phone ?? "",
      certificateEmails: customer.certificateEmails ?? true,
    });
    // On a phone the form is above the list, out of sight.
    formRef.current?.scrollIntoView({ block: "start" });
    document.getElementById("customerType")?.focus({ preventScroll: true });
  }

  function stopEdit() {
    setEditing(null);
    setForm(EMPTY);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    setSubmitting(true);
    const text = (value: string) => value.trim() || null;
    try {
      if (editing) {
        const customer = await updateCustomer(editing.id, {
          type: form.type || undefined,
          companyName: text(form.companyName),
          fullName: text(form.fullName),
          country: form.country.trim(),
          email: text(form.email),
          phone: text(form.phone),
          certificateEmails: form.certificateEmails,
        });
        setSaved(`${displayName(customer)} updated.`);
      } else {
        const customer = await createCustomer({
          type: form.type || undefined,
          companyName: (!isPerson && text(form.companyName)) || undefined,
          fullName: text(form.fullName) ?? undefined,
          country: form.country.trim(),
          email: text(form.email) ?? undefined,
          phone: text(form.phone) ?? undefined,
        });
        setSaved(`${displayName(customer)} added.`);
      }
      setEditing(null);
      setForm(EMPTY);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save this customer. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="ce">
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Customers</h1>
          <p className="gl-page-subtitle">Individuals and companies submitting items for testing.</p>
        </div>
      </div>

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card" ref={formRef}>
          <h2 className="gl-card-title">
            {editing ? <Pencil aria-hidden /> : <Plus aria-hidden />}
            {editing ? `Edit ${displayName(editing)}` : "Add customer"}
          </h2>
          <div className="gl-field">
            <label htmlFor="customerType">Client type</label>
            <select
              id="customerType"
              value={form.type}
              onChange={(e) => set("type", e.target.value as CustomerType)}
              required
            >
              <option value="" disabled>
                Choose…
              </option>
              {Object.entries(CUSTOMER_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {(!isPerson || Boolean(editing && form.companyName)) && (
            <div className="gl-field">
              <label htmlFor="companyName">Company name</label>
              <input
                id="companyName"
                autoComplete="off"
                value={form.companyName}
                onChange={(e) => set("companyName", e.target.value)}
                required={!isPerson && !form.fullName.trim()}
              />
            </div>
          )}
          <div className="gl-field">
            <label htmlFor="fullName">{isPerson ? "Full name" : "Contact person"}</label>
            <input
              id="fullName"
              autoComplete="off"
              value={form.fullName}
              onChange={(e) => set("fullName", e.target.value)}
              required={isPerson}
            />
          </div>
          <div className="gl-field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="off"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              aria-describedby="email-hint"
            />
            <span id="email-hint" className="ce-hint">
              Certificate e-mails go to this address, if your laboratory sends them.
            </span>
          </div>
          <div className="gl-field-row">
            <div className="gl-field">
              <label htmlFor="phone">Phone</label>
              <input
                id="phone"
                type="tel"
                autoComplete="off"
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
              />
            </div>
            <div className="gl-field">
              <label htmlFor="country">Country</label>
              <input
                id="country"
                autoComplete="off"
                value={form.country}
                onChange={(e) => set("country", e.target.value)}
                required
              />
            </div>
          </div>
          {editing && (
            <label className="ce-choice" style={{ marginBottom: "1.1rem" }}>
              <input
                type="checkbox"
                checked={form.certificateEmails}
                onChange={(e) => set("certificateEmails", e.target.checked)}
              />
              <span>
                <strong>E-mail this client about certificates</strong>
                <span className="ce-hint">Switch off if they asked you to stop.</span>
              </span>
            </label>
          )}
          <div aria-live="polite">
            {error && <p className="gl-error">{error}</p>}
            {saved && (
              <div className="ce-notice ce-notice-ok">
                <CheckCircle2 aria-hidden />
                <span>{saved}</span>
              </div>
            )}
          </div>
          <div className="ce-actions">
            <button type="submit" className="gl-button" disabled={submitting}>
              {submitting ? "Saving…" : editing ? "Save changes" : "Add customer"}
            </button>
            {editing && (
              <button type="button" className="gl-button-secondary" onClick={stopEdit} disabled={submitting}>
                Cancel
              </button>
            )}
          </div>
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
              <p className="gl-empty-sub">Add your first one with the form.</p>
            </div>
          ) : (
            <div className="gl-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Type</th>
                    <th>Country</th>
                    {canEdit && <th aria-label="Actions"></th>}
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                          <div
                            aria-hidden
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
                          <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                            <div>{displayName(c)}</div>
                            <div className="ce-hint">
                              {[c.companyName ? c.fullName : null, c.email ?? "No e-mail address"]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                            {c.certificateEmails === false && <div className="ce-hint">Asked not to be e-mailed</div>}
                          </div>
                        </div>
                      </td>
                      <td>{c.type ? CUSTOMER_TYPE_LABELS[c.type] : "—"}</td>
                      <td>{c.country ?? "—"}</td>
                      {canEdit && (
                        <td>
                          <button
                            type="button"
                            className="gl-button-secondary gl-button-sm"
                            onClick={() => startEdit(c)}
                            aria-label={`Edit ${displayName(c)}`}
                          >
                            <Pencil aria-hidden />
                            Edit
                          </button>
                        </td>
                      )}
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
