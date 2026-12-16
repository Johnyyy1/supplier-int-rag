import type { NextConfig } from "next";

// Baseline for every response (docs/threat-model.md). Production builds also allow scripts and
// connections only from this origin. Inline scripts stay allowed: Next's bootstrap scripts would
// need per-request nonces, which make every page dynamic (open item in docs/security-review.md).
// The dev server needs eval for fast refresh, so it gets the baseline only.
const production = process.env.NODE_ENV === "production";
const csp = ["frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'", ...(production ? ["script-src 'self' 'unsafe-inline'", "connect-src 'self'"] : [])].join("; ");
const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
