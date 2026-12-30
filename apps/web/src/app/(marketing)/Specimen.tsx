/** Sample artwork for the sales pages. Always "Your laboratory", always
 * marked as a specimen: never a real laboratory's data or signature. */

const QR_PATH =
  "M2 2h7v1h-7zM10 2h1v1h-1zM15 2h2v1h-2zM18 2h1v1h-1zM20 2h7v1h-7zM2 3h1v1h-1zM8 3h1v1h-1zM10 3h1v1h-1zM20 3h1v1h-1zM26 3h1v1h-1zM2 4h1v1h-1zM4 4h3v1h-3zM8 4h1v1h-1zM10 4h1v1h-1zM13 4h1v1h-1zM18 4h1v1h-1zM20 4h1v1h-1zM22 4h3v1h-3zM26 4h1v1h-1zM2 5h1v1h-1zM4 5h3v1h-3zM8 5h1v1h-1zM13 5h6v1h-6zM20 5h1v1h-1zM22 5h3v1h-3zM26 5h1v1h-1zM2 6h1v1h-1zM4 6h3v1h-3zM8 6h1v1h-1zM10 6h2v1h-2zM13 6h2v1h-2zM16 6h1v1h-1zM20 6h1v1h-1zM22 6h3v1h-3zM26 6h1v1h-1zM2 7h1v1h-1zM8 7h1v1h-1zM14 7h1v1h-1zM16 7h2v1h-2zM20 7h1v1h-1zM26 7h1v1h-1zM2 8h7v1h-7zM10 8h1v1h-1zM12 8h1v1h-1zM14 8h1v1h-1zM16 8h1v1h-1zM18 8h1v1h-1zM20 8h7v1h-7zM12 9h2v1h-2zM16 9h1v1h-1zM18 9h1v1h-1zM2 10h1v1h-1zM5 10h6v1h-6zM12 10h1v1h-1zM14 10h1v1h-1zM16 10h2v1h-2zM19 10h1v1h-1zM22 10h1v1h-1zM24 10h3v1h-3zM2 11h2v1h-2zM5 11h2v1h-2zM10 11h1v1h-1zM12 11h1v1h-1zM16 11h1v1h-1zM19 11h6v1h-6zM26 11h1v1h-1zM2 12h1v1h-1zM4 12h3v1h-3zM8 12h1v1h-1zM10 12h1v1h-1zM13 12h1v1h-1zM16 12h1v1h-1zM20 12h4v1h-4zM25 12h2v1h-2zM3 13h3v1h-3zM12 13h3v1h-3zM17 13h2v1h-2zM23 13h1v1h-1zM26 13h1v1h-1zM2 14h2v1h-2zM5 14h8v1h-8zM15 14h2v1h-2zM18 14h3v1h-3zM24 14h1v1h-1zM26 14h1v1h-1zM2 15h3v1h-3zM9 15h3v1h-3zM14 15h1v1h-1zM16 15h1v1h-1zM18 15h1v1h-1zM22 15h1v1h-1zM25 15h2v1h-2zM2 16h2v1h-2zM7 16h2v1h-2zM16 16h2v1h-2zM19 16h1v1h-1zM23 16h4v1h-4zM2 17h1v1h-1zM5 17h3v1h-3zM9 17h1v1h-1zM11 17h1v1h-1zM14 17h6v1h-6zM21 17h1v1h-1zM24 17h1v1h-1zM26 17h1v1h-1zM2 18h1v1h-1zM4 18h3v1h-3zM8 18h3v1h-3zM12 18h3v1h-3zM17 18h6v1h-6zM25 18h2v1h-2zM10 19h2v1h-2zM13 19h1v1h-1zM18 19h1v1h-1zM22 19h3v1h-3zM26 19h1v1h-1zM2 20h7v1h-7zM10 20h2v1h-2zM14 20h3v1h-3zM18 20h1v1h-1zM20 20h1v1h-1zM22 20h3v1h-3zM26 20h1v1h-1zM2 21h1v1h-1zM8 21h1v1h-1zM10 21h4v1h-4zM15 21h1v1h-1zM18 21h1v1h-1zM22 21h2v1h-2zM2 22h1v1h-1zM4 22h3v1h-3zM8 22h1v1h-1zM10 22h1v1h-1zM13 22h1v1h-1zM15 22h1v1h-1zM17 22h7v1h-7zM25 22h1v1h-1zM2 23h1v1h-1zM4 23h3v1h-3zM8 23h1v1h-1zM10 23h3v1h-3zM14 23h2v1h-2zM17 23h4v1h-4zM22 23h2v1h-2zM26 23h1v1h-1zM2 24h1v1h-1zM4 24h3v1h-3zM8 24h1v1h-1zM11 24h3v1h-3zM15 24h1v1h-1zM19 24h1v1h-1zM21 24h1v1h-1zM23 24h4v1h-4zM2 25h1v1h-1zM8 25h1v1h-1zM12 25h4v1h-4zM18 25h1v1h-1zM20 25h2v1h-2zM23 25h3v1h-3zM2 26h7v1h-7zM10 26h6v1h-6zM17 26h3v1h-3zM25 26h2v1h-2z";

export function SpecimenQr({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 29 29" shapeRendering="crispEdges" role="img" aria-label="Sample QR code">
      <rect width="29" height="29" fill="#fffdfc" />
      <path d={QR_PATH} fill="#1f1530" />
    </svg>
  );
}

export function SpecimenCard() {
  const facts = [
    ["Species", "Corundum"],
    ["Variety", "Sapphire"],
    ["Weight", "2.04 ct"],
    ["Shape", "Cushion"],
    ["Colour", "Blue"],
    ["Report", "SPEC-0001"],
  ];
  return (
    <figure className="card" aria-label="A specimen certificate card">
      <div className="card-top">
        <span className="card-lab">Your laboratory</span>
        <span className="card-mark">Specimen</span>
      </div>
      <div className="card-main">
        <dl>
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <SpecimenQr className="card-qr" />
      </div>
    </figure>
  );
}

const REPORT = [
  ["Report number", "SPEC-0001"],
  ["Species", "Corundum"],
  ["Variety", "Sapphire"],
  ["Weight", "2.04 ct"],
  ["Shape", "Cushion"],
  ["Colour", "Blue"],
  ["Refractive index", "1.762 to 1.770"],
];

/** A cushion seen from above, drawn like the plot on a report. */
function StonePlot() {
  return (
    <svg className="plot" viewBox="0 0 100 92" aria-hidden="true">
      <path d="M24 5Q50 0 76 5Q92 9 95 24Q99 46 95 68Q92 83 76 87Q50 92 24 87Q8 83 5 68Q1 46 5 24Q8 9 24 5Z" />
      <path d="M36 25H64L76 36V56L64 67H36L24 56V36Z" />
      <path d="M36 25L24 5M64 25L76 5M76 36L95 24M76 56L95 68M64 67L76 87M36 67L24 87M24 56L5 68M24 36L5 24M36 25L50 2L64 25M76 36L97 46L76 56M64 67L50 90L36 67M24 56L3 46L24 36" />
    </svg>
  );
}

/** The two paper formats. Sample layouts, not any laboratory's own design. */
export function SpecimenReport({ slim = false }: { slim?: boolean }) {
  return (
    <div className={slim ? "sheet slim" : "sheet full"} aria-hidden="true">
      <div className="sheet-top">
        <b>Your laboratory</b>
        <span className="sheet-mark">Specimen</span>
      </div>
      <p className="sheet-title">Gemstone report</p>
      <StonePlot />
      <dl>
        {(slim ? REPORT.slice(0, 6) : REPORT).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="sheet-foot">
        <SpecimenQr />
        <span>{slim ? "Scan to check" : "Scan to check this report"}</span>
      </div>
    </div>
  );
}

const SCALE_FROM = 1.4;
const SCALE_TO = 2.45;
const STONES: Array<[name: string, index: number]> = [
  ["Opal", 1.45],
  ["Emerald", 1.58],
  ["Sapphire", 1.76],
  ["Zircon", 1.95],
  ["Diamond", 2.42],
];
const place = (index: number) => ((index - SCALE_FROM) / (SCALE_TO - SCALE_FROM)) * 100;

/** Refractive index, drawn like the scale inside a refractometer. */
export function IndexScale() {
  const ticks = Array.from({ length: 106 }, (_, i) => i);
  return (
    <figure className="scale">
      <div className="scale-ruler" aria-hidden="true">
        {ticks.map((i) => (
          <i key={i} className={i % 10 === 0 ? "major" : undefined} style={{ left: `${(i / 105) * 100}%` }} />
        ))}
        {STONES.map(([name, index]) => (
          <b key={name} style={{ left: `${place(index)}%` }} />
        ))}
      </div>
      <ul>
        {STONES.map(([name, index]) => (
          <li key={name} style={{ left: `${place(index)}%` }}>
            {name} <span>{index.toFixed(2)}</span>
          </li>
        ))}
      </ul>
      <figcaption>Refractive index, one of the readings that identifies a stone</figcaption>
    </figure>
  );
}
