import type { NextConfig } from "next";
import { AI_SETUP_ALIASES, AI_SETUP_PATH } from "./lib/mcp/setupCopy";

const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development" && ["live","sandbox"].includes(process.env.LOCAL_DEVELOPMENT_MODE ?? "") ? {distDir:`.next-local-${process.env.LOCAL_DEVELOPMENT_MODE}`,allowedDevOrigins:[process.env.LOCAL_DEVELOPMENT_MODE==="live"?"local.assistwithfamilyhistory.com":"family-history.localhost"]}:{}),
  poweredByHeader: false,
  async redirects() {
    return [
      ...AI_SETUP_ALIASES.map(source => ({ source, destination: AI_SETUP_PATH, permanent: true })),
      // The family-wide admin entry. Both pages keep their own operator check
      // (ADMIN_USER_IDS, plus the Convex admin check on every Pro pass call).
      { source: "/admin", destination: "/app/api/admin", permanent: false },
      { source: "/admin/pro-passes", destination: "/app/api/admin/pro-passes", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
