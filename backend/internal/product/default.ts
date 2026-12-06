import { config } from "../../config";
import { isConfluenceMcpConfigured } from "../../agents/resources/mcp/mcp-client";
import { DEFAULT_PRODUCT_ID, type ResolvedProduct } from "./types";

/**
 * The virtual Default product. Never stored: every row with `product_id IS NULL`
 * belongs to it. Database and schema index start empty; the user connects those.
 * Docs and Jira still come from `.env` until a browser connection overrides them.
 */
export function defaultProduct(repos: ResolvedProduct["repos"] = []): ResolvedProduct {
  const docsOn = Boolean(config.confluence.baseUrl) || isConfluenceMcpConfigured();
  return {
    id: DEFAULT_PRODUCT_ID,
    slug: DEFAULT_PRODUCT_ID,
    name: "Default",
    isDefault: true,
    db: { schema: config.postgres.schema },
    docs: docsOn
      ? {
          provider: "confluence",
          spaceKey: config.confluence.spaceKey,
          ...(config.confluence.baseUrl ? { baseUrl: config.confluence.baseUrl } : {}),
          ...(config.confluence.siteUrl ? { siteUrl: config.confluence.siteUrl } : {}),
        }
      : { provider: "none" },
    index: {},
    models: {},
    repos,
    connectionSources: {},
  };
}

export function isDefaultId(id: string | undefined | null): boolean {
  return !id || id === DEFAULT_PRODUCT_ID;
}
