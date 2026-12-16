import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      // Do not set `as: "*.css"` — it renames `*.module.css` and breaks CSS Modules
      // (class exports become undefined). See tailwindcss#20659 / next.js#101065.
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  logging: {
    incomingRequests: {
      ignore: [/\/socket\.io/],
    },
  },
  /** The Content-Security-Policy needs a per-request nonce, so it is set in proxy.ts. */
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
