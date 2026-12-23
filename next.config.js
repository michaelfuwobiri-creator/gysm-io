// Redeploy trigger: force a fresh Vercel build to pick up newly-added
// environment variables (e.g. FAL_API_KEY) that a prior build predates.
// Vercel does not retroactively apply env var changes to an already-built
// deployment -- only the next build reads current values. No logic change.
const createNextIntlPlugin = require('next-intl/plugin');

const withNextIntl = createNextIntlPlugin('./i18n/request.js');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    // next/image already serves WebP by default; AVIF first when the
    // browser supports it, falling back through the list automatically
    // based on the request's Accept header -- no per-image code needed.
    formats: ["image/avif", "image/webp"],
  },
  async rewrites() {
    const opsOrigin = process.env.OPS_API_ORIGIN;
    if (opsOrigin && (new URL(opsOrigin).origin !== opsOrigin || !opsOrigin.startsWith('https://'))) {
      throw new Error('OPS_API_ORIGIN must be an HTTPS origin without a path');
    }
    return {
      // Runs before the /api/mcp route so Glama can verify GYSM owns the
      // connector (see app/api/glama-claim/route.ts).
      beforeFiles: [
        ...(opsOrigin ? [{ source: "/api/ops/:path*", destination: `${opsOrigin}/api/ops/:path*` }] : []),
        { source: "/api/mcp/.well-known/glama.json", destination: "/api/glama-claim" },
      ],
    };
  },
  async headers() {
    return [
      {
        // Static marketing/screenshot assets under /public/media and
        // /public/screenshots are content-hashed by filename only when we
        // change them ourselves (no build-time fingerprinting here), so a
        // long immutable cache is safe -- ship a new filename if the
        // image content ever changes. next/image's own /_next/image
        // output already sets long-lived caching on its own; this covers
        // the underlying /media and /screenshots files themselves, which
        // are also linked to directly in a few places (fastlane, docs).
        source: "/media/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // The embedded Shopify app (app/shopify) is loaded in an iframe by the
        // merchant's Shopify admin, so it must allow Shopify as a frame ancestor.
        source: "/shopify",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors https://*.myshopify.com https://admin.shopify.com;" }],
      },
      {
        source: "/screenshots/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/icons/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

module.exports = withNextIntl(nextConfig);
