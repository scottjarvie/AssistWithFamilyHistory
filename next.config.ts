import type { NextConfig } from "next";
import { AI_SETUP_ALIASES, AI_SETUP_PATH } from "./lib/mcp/setupCopy";

const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development" && ["live","sandbox"].includes(process.env.LOCAL_DEVELOPMENT_MODE ?? "") ? {distDir:`.next-local-${process.env.LOCAL_DEVELOPMENT_MODE}`,allowedDevOrigins:[process.env.LOCAL_DEVELOPMENT_MODE==="live"?"local.assistwithfamilyhistory.com":"family-history.localhost"]}:{}),
  poweredByHeader: false,
  async redirects() {
    return [
      ...AI_SETUP_ALIASES.map(source => ({ source, destination: AI_SETUP_PATH, permanent: true })),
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
            // Quick capture records voice notes on this origin only; embedded
            // frames still get no microphone, and camera/geolocation stay off.
            key: "Permissions-Policy",
            value: "camera=(), microphone=(self), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
