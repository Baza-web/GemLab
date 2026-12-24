import { createHmac } from "crypto";
import { encodeForm } from "./stripe.client";
import { isStripeSignatureValid } from "./stripe-signature";

describe("isStripeSignatureValid", () => {
  const body = Buffer.from('{"type":"invoice.paid"}');
  const secret = "whsec_unit";
  const now = 1_800_000_000;
  const sign = (t: number, key = secret, bytes = body) =>
    createHmac("sha256", key).update(`${t}.`).update(bytes).digest("hex");

  it("accepts Stripe's own signature, also beside an old one", () => {
    expect(isStripeSignatureValid(body, `t=${now},v1=${"0".repeat(64)},v1=${sign(now)}`, secret, now)).toBe(true);
  });

  it.each([
    ["no header", undefined],
    ["another secret", `t=${now},v1=${sign(now, "whsec_other")}`],
    ["a changed body", `t=${now},v1=${sign(now, secret, Buffer.from("{}"))}`],
    ["an old message", `t=${now - 301},v1=${sign(now - 301)}`],
    ["a changed time", `t=${now - 1},v1=${sign(now)}`],
    ["rubbish", "t=,v1=zz"],
  ])("refuses %s", (_, header) => {
    expect(isStripeSignatureValid(body, header, secret, now)).toBe(false);
  });

  it("refuses everything when no secret is set", () => {
    expect(isStripeSignatureValid(body, `t=${now},v1=${sign(now, "")}`, "", now)).toBe(false);
  });
});

it("writes nested values the way Stripe reads them", () => {
  expect(encodeForm({ a: 1, skip: undefined, items: [{ price: { currency: "usd" } }] }).map(decodeURIComponent)).toEqual([
    "a=1",
    "items[0][price][currency]=usd",
  ]);
});
