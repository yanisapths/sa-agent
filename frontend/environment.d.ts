declare namespace NodeJS {
  interface ProcessEnv {
    NEXT_PUBLIC_AGENT_API?: string;
    /** Local `next dev` only. Ignored when a Supabase session exists, and not used in production. */
    NEXT_PUBLIC_VAULT_TOKEN?: string;
    NEXT_PUBLIC_SUPABASE_URL?: string;
    /** Public anon key. Never the service-role key. */
    NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
    /**
     * Groundwork docs site root. Guide links are built as `<root>/guides/<slug>`.
     * Omit to hide them. A product's own Confluence link now comes from its
     * `siteUrl` (Default: `CONFLUENCE_SITE_URL` in backend/.env).
     */
    NEXT_PUBLIC_DOCS_URL?: string;
  }
}
