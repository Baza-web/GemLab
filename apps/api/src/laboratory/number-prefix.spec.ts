import { NUMBER_PREFIX_PATTERN, prefixCandidates } from "./number-prefix";

function first(name: string, count: number): string[] {
  const out: string[] = [];
  for (const candidate of prefixCandidates(name)) {
    out.push(candidate);
    if (out.length === count) break;
  }
  return out;
}

describe("prefixCandidates", () => {
  it("prefers the initials, then the start of the name, then adds a number", () => {
    expect(first("Colombo Gem Institute", 6)).toEqual(["CGI", "COL", "COLO", "LAB", "CGI2", "CGI3"]);
  });

  it("uses the start of the name when there are too few words for initials", () => {
    expect(first("Gemtest", 2)).toEqual(["GEM", "GEMT"]);
  });

  it.each(["Laboratório Gemológico São Paulo", "24 Karat Lab", "සිලෝන්", "A", "x-1"])(
    "only ever suggests usable prefixes (%s)",
    (name) => {
      const all = first(name, 50);
      expect(all).toHaveLength(50);
      expect(new Set(all).size).toBe(50);
      for (const candidate of all) expect(candidate).toMatch(NUMBER_PREFIX_PATTERN);
    },
  );
});
