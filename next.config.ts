import type { NextConfig } from "next";
import { AI_SETUP_ALIASES, AI_SETUP_PATH } from "./lib/mcp/setupCopy";

const nextConfig: NextConfig = {
  ...(process.env.NODE_ENV === "development" && ["live","sandbox"].includes(process.env.LOCAL_DEVELOPMENT_MODE ?? "") ? {distDir:`.next-local-${process.env.LOCAL_DEVELOPMENT_MODE}`,allowedDevOrigins:[process.env.LOCAL_DEVELOPMENT_MODE==="live"?"local.assistwithfamilyhistory.com":"family-history.localhost"]}:{}),
  poweredByHeader: false,
  // Next's image optimizer traces sharp and both libc builds of libvips (~37 MiB) into every
  // function. No Next route imports sharp (check:sharp-trace pins this; only Convex Node actions
  // use it, bundled by Convex), and Vercel optimizes next/image outside our functions.
  outputFileTracingExcludes: { "*": ["node_modules/sharp/**", "node_modules/@img/**", "node_modules/.pnpm/sharp@*/**", "node_modules/.pnpm/@img+*/**"] },
  async redirects() {
    return [
      // Exact bookmarks only. Clerk handles the protected destination and return URL.
      ...["people", "queue", "research", "me"].map(page => ({
        source: `/${page}`, destination: `/app/${page}`, permanent: false,
      })),
      { source: "/stats", destination: "/app/me", permanent: false },
      // Match the dashboard's Sources link unless the bookmark specifies a view.
      { source: "/sources", destination: "/app/atlas?view=xray", permanent: false,
        missing: [{ type: "query", key: "view" }] },
      { source: "/sources", destination: "/app/atlas", permanent: false },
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
