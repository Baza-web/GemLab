"use client";

import { useEffect, useId, useState } from "react";
import { Copy, Trash2 } from "lucide-react";
import type { DesignElement, StyleCatalogue, StyleFile, TextLook } from "../../../../lib/certificateStyleApi";

/** A number in a box. Keeps what is being typed and only passes on a usable
 * number, so "1" on the way to "12" does not jump the element about. */
export function NumberBox({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) setText(String(Math.round(value * 100) / 100));
  }, [typing, value]);
  const number = Number(text.replace(",", "."));
  const wrong = text.trim() === "" || !Number.isFinite(number) || number < min || number > max;
  return (
    <div className="pf-number">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={Math.round(max * 100) / 100}
        step={step}
        disabled={disabled}
        aria-invalid={typing && wrong ? true : undefined}
        onFocus={() => setTyping(true)}
        onBlur={() => setTyping(false)}
        onChange={(e) => {
          setText(e.target.value);
          const next = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(next) && next >= min && next <= max) onChange(next);
        }}
      />
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="gl-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function TextInput({
  label,
  value,
  onChange,
  maxLength = 60,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
}) {
  const id = useId();
  return (
    <div className="gl-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="pf-tick">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

const DATE_EXAMPLES: Record<string, string> = {
  "D MMMM YYYY": "5 March 2026",
  "D MMM YYYY": "5 Mar 2026",
  "MMMM D, YYYY": "March 5, 2026",
  "DD/MM/YYYY": "05/03/2026 (day first)",
  "DD.MM.YYYY": "05.03.2026",
  "DD-MM-YYYY": "05-03-2026",
  "MM/DD/YYYY": "03/05/2026 (month first)",
  "YYYY-MM-DD": "2026-03-05",
};

/** Everything about the chosen element, as plain form fields: the keyboard's
 * way to do what the mouse does on the page. */
export function ElementSettings({
  element,
  title,
  page,
  catalogue,
  files,
  problem,
  onChange,
  onDuplicate,
  onRemove,
}: {
  element: DesignElement;
  title: string;
  page: { widthMm: number; heightMm: number };
  catalogue: StyleCatalogue;
  files: StyleFile[];
  problem: string | null;
  onChange: (part: Partial<DesignElement>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  const isText = element.type === "field" || element.type === "text";
  const look = isText ? (element as DesignElement & TextLook) : null;
  const field = element.type === "field" ? catalogue.fields.find((entry) => entry.key === element.field) : undefined;
  const font = look ? catalogue.fonts.find((entry) => entry.key === look.font) : undefined;
  const isQr = element.type === "qr";
  const small = isQr ? catalogue.limits.minQrMm : 1;

  return (
    <div>
      <h3 className="pf-settings-title">{title}</h3>
      {problem && (
        <p className="gl-error" role="status">
          {problem}
        </p>
      )}
      <div className="pf-numbers">
        <NumberBox label="From left (mm)" value={element.x} min={0} max={page.widthMm - element.w} onChange={(x) => onChange({ x })} />
        <NumberBox label="From top (mm)" value={element.y} min={0} max={page.heightMm - element.h} onChange={(y) => onChange({ y })} />
        <NumberBox
          label={isQr ? "Size (mm)" : "Width (mm)"}
          value={element.w}
          min={small}
          max={isQr ? Math.min(page.widthMm - element.x, page.heightMm - element.y) : page.widthMm - element.x}
          onChange={(w) => onChange(isQr ? { w, h: w } : { w })}
        />
        {!isQr && (
          <NumberBox label="Height (mm)" value={element.h} min={small} max={page.heightMm - element.y} onChange={(h) => onChange({ h })} />
        )}
      </div>

      {element.type === "text" && (
        <div className="gl-field">
          <label htmlFor="pf-text">Words</label>
          <textarea id="pf-text" value={element.text} maxLength={1500} rows={3} onChange={(e) => onChange({ text: e.target.value })} />
        </div>
      )}

      {look && (
        <>
          <Choice
            label="Lettering"
            value={look.font}
            options={catalogue.fonts.map((entry) => [entry.key, entry.label])}
            onChange={(next) => onChange({ font: next })}
          />
          <div className="pf-numbers">
            <NumberBox
              label="Text size (pt)"
              value={look.sizePt}
              min={3}
              max={120}
              step={0.5}
              onChange={(sizePt) => onChange({ sizePt, minSizePt: Math.min(look.minSizePt, sizePt) })}
            />
            <NumberBox
              label="Never smaller than (pt)"
              value={look.minSizePt}
              min={3}
              max={look.sizePt}
              step={0.5}
              onChange={(minSizePt) => onChange({ minSizePt })}
            />
          </div>
          <div className="pf-ticks">
            <Tick label="Bold" checked={look.bold} onChange={(bold) => onChange({ bold })} />
            {font?.italic && <Tick label="Italic" checked={look.italic} onChange={(italic) => onChange({ italic })} />}
            <Tick label="CAPITALS" checked={look.uppercase} onChange={(uppercase) => onChange({ uppercase })} />
          </div>
          <div className="pf-colour">
            <label htmlFor="pf-colour">Colour</label>
            <input id="pf-colour" type="color" value={look.color} onChange={(e) => onChange({ color: e.target.value })} />
            <code>{look.color}</code>
          </div>
          <Choice
            label="Position in the box"
            value={look.align}
            options={[
              ["left", "Left"],
              ["center", "Centre"],
              ["right", "Right"],
            ]}
            onChange={(align) => onChange({ align })}
          />
          <Choice
            label="Up or down in the box"
            value={look.valign}
            options={[
              ["top", "Top"],
              ["middle", "Middle"],
              ["bottom", "Bottom"],
            ]}
            onChange={(valign) => onChange({ valign })}
          />
          <Choice
            label="When the text is long"
            value={look.fit}
            options={[
              ["SHRINK", "One line, print it smaller"],
              ["WRAP", "Use more lines, then print it smaller"],
            ]}
            onChange={(fit) => onChange({ fit })}
          />
          {look.fit === "WRAP" && (
            <NumberBox
              label="Line spacing"
              value={look.lineHeight}
              min={1}
              max={3}
              step={0.05}
              onChange={(lineHeight) => onChange({ lineHeight })}
            />
          )}
        </>
      )}

      {element.type === "field" && (
        <>
          {field?.kind === "date" && (
            <Choice
              label="Date style"
              value={element.dateFormat}
              options={catalogue.dateFormats.map((format) => [format, DATE_EXAMPLES[format] ?? format])}
              onChange={(dateFormat) => onChange({ dateFormat })}
            />
          )}
          {field?.kind === "number" && (
            <Choice
              label="Decimals"
              value={element.decimals === null ? "" : String(element.decimals)}
              options={[
                ["", "As entered"],
                ["1", "At least 1 (5.0)"],
                ["2", "At least 2 (5.00)"],
                ["3", "At least 3 (5.000)"],
              ]}
              onChange={(value) => onChange({ decimals: value === "" ? null : Number(value) })}
            />
          )}
          <TextInput label="Printed before it" value={element.prefix} onChange={(prefix) => onChange({ prefix })} />
          <TextInput label="Printed after it (a unit)" value={element.suffix} onChange={(suffix) => onChange({ suffix })} />
          <TextInput label="Printed when there is none" value={element.emptyText} onChange={(emptyText) => onChange({ emptyText })} />
        </>
      )}

      {element.type === "photo" && (
        <>
          <NumberBox label="Which photo" value={element.index + 1} min={1} max={6} step={1} onChange={(n) => onChange({ index: Math.round(n) - 1 })} />
          <Choice
            label="Shape"
            value={element.shape}
            options={[
              ["rect", "Rectangle"],
              ["round", "Round"],
            ]}
            onChange={(shape) => onChange({ shape })}
          />
          <Choice
            label="How it fills the place"
            value={element.fit}
            options={[
              ["contain", "Whole photo"],
              ["cover", "Fill the place, trim the edges"],
            ]}
            onChange={(fit) => onChange({ fit })}
          />
        </>
      )}

      {element.type === "image" && (
        <Choice
          label="Picture"
          value={element.fileId}
          options={files.map((file) => [file.id, fileLabel(file)])}
          onChange={(fileId) => onChange({ fileId })}
        />
      )}

      <div className="pf-actions">
        <button type="button" className="gl-button-secondary" onClick={onDuplicate}>
          <Copy aria-hidden />
          Copy
        </button>
        <button type="button" className="gl-button-secondary" onClick={onRemove}>
          <Trash2 aria-hidden />
          Remove
        </button>
      </div>
    </div>
  );
}

const KIND_LABEL = { SAMPLE: "sample", ARTWORK: "artwork", LOGO: "logo", IMAGE: "picture", PAGE: "page" };

export function fileLabel(file: StyleFile): string {
  const kind = KIND_LABEL[file.sourceKind ?? file.kind];
  return `${file.uploadedByPlatform ? "Ours" : "Lab"}, ${kind}: ${file.filename}`;
}
