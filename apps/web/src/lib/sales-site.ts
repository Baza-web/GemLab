/** The GemLab OS sales pages are off unless SALES_SITE_ENABLED is "true", so
 * deploying the certificate check never makes them public by accident
 * (docs/sales-site.md). Read when a page is requested, not when it is built. */
export function salesSiteIsOn(): boolean {
  return process.env.SALES_SITE_ENABLED === "true";
}
