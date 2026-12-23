"use client";

import { useEffect, useRef, useState } from "react";
import { sendDemoRequest, type DemoRequestInput } from "../../../lib/plans-api";

type Field = "laboratoryName" | "contactName" | "email" | "country" | "monthlyVolume";

function check(input: DemoRequestInput): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  if (input.laboratoryName.trim().length < 2) errors.laboratoryName = "Enter your laboratory’s name";
  if (input.contactName.trim().length < 2) errors.contactName = "Enter your name";
  if (!/^\S+@\S+\.\S+$/.test(input.email.trim())) errors.email = "Enter an email address we can reply to";
  if (input.country.trim().length < 2) errors.country = "Enter your country";
  if (!input.monthlyVolume) errors.monthlyVolume = "Choose how many certificates you issue";
  return errors;
}

const FIELD_ORDER: Field[] = ["laboratoryName", "contactName", "email", "country", "monthlyVolume"];

export function DemoForm() {
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLHeadingElement>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  useEffect(() => {
    if (sentTo) done.current?.focus();
  }, [sentTo]);

  function read(): DemoRequestInput {
    const data = new FormData(form.current!);
    const value = (name: string) => String(data.get(name) ?? "");
    return {
      laboratoryName: value("laboratoryName"),
      contactName: value("contactName"),
      email: value("email"),
      phone: value("phone"),
      country: value("country"),
      monthlyVolume: value("monthlyVolume"),
      message: value("message"),
      website: value("website"),
    };
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const input = read();
    const found = check(input);
    setErrors(found);
    setFailure(null);
    const first = FIELD_ORDER.find((name) => found[name]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSending(true);
    try {
      await sendDemoRequest(input);
      setSentTo(input.email.trim());
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  /** Clears a field's error as soon as it is fixed. Waiting until the person
   * leaves the field would move the button just as they press it, and the
   * press would be lost. */
  function clearIfFixed(name: Field) {
    if (errors[name] && !check(read())[name]) setErrors((current) => ({ ...current, [name]: undefined }));
  }

  /** On leaving a field: show an error if something was typed that will not
   * do. An untouched field is left alone. */
  function recheck(name: Field) {
    const input = read();
    const message = check(input)[name];
    setErrors((current) => ({ ...current, [name]: message && (current[name] || input[name]) ? message : undefined }));
  }

  if (sentTo) {
    return (
      <div className="form sent">
        <h2 ref={done} tabIndex={-1}>
          Your request is in
        </h2>
        <p>
          We’ll reply to <b>{sentTo}</b> to agree a time. If that address is wrong, send the form again with the right
          one.
        </p>
        <button type="button" className="button quiet" onClick={() => setSentTo(null)}>
          Send another request
        </button>
      </div>
    );
  }

  const describe = (name: Field) => ({
    id: name,
    name,
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
    onChange: () => clearIfFixed(name),
    onBlur: () => recheck(name),
  });
  const error = (name: Field) =>
    errors[name] && (
      <p className="field-error" id={`${name}-error`}>
        {errors[name]}
      </p>
    );

  return (
    <form ref={form} className="form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="laboratoryName">Laboratory name</label>
        <input {...describe("laboratoryName")} autoComplete="organization" maxLength={120} required />
        {error("laboratoryName")}
      </div>
      <div className="field">
        <label htmlFor="contactName">Your name</label>
        <input {...describe("contactName")} autoComplete="name" maxLength={120} required />
        {error("contactName")}
      </div>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input {...describe("email")} type="email" autoComplete="email" maxLength={200} required />
        {error("email")}
      </div>
      <div className="field">
        <label htmlFor="phone">
          Phone or WhatsApp <span>(optional)</span>
        </label>
        <input id="phone" name="phone" type="tel" autoComplete="tel" maxLength={40} />
      </div>
      <div className="field">
        <label htmlFor="country">Country</label>
        <input {...describe("country")} autoComplete="country-name" maxLength={80} required />
        {error("country")}
      </div>
      <div className="field">
        <label htmlFor="monthlyVolume">Certificates in a busy month</label>
        <select {...describe("monthlyVolume")} defaultValue="" required>
          <option value="" disabled>
            Choose one
          </option>
          <option value="UP_TO_25">Up to 25</option>
          <option value="26_TO_150">26 to 150</option>
          <option value="151_TO_500">151 to 500</option>
          <option value="OVER_500">More than 500</option>
          <option value="NOT_SURE">Not sure yet</option>
        </select>
        {error("monthlyVolume")}
      </div>
      <div className="field">
        <label htmlFor="message">
          Anything we should know <span>(optional)</span>
        </label>
        <textarea id="message" name="message" rows={3} maxLength={2000} />
      </div>
      {/* For robots only: hidden from people and from screen readers. */}
      <div className="trap" aria-hidden="true">
        <label htmlFor="website">Leave this empty</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {failure && (
        <p className="failure" role="alert">
          {failure}
        </p>
      )}
      <button type="submit" className="button" disabled={sending}>
        {sending ? "Sending…" : "Send request"}
      </button>
      <p className="small">We use these details only to arrange the demo.</p>
    </form>
  );
}
