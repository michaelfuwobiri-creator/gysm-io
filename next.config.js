// Redeploy trigger: force a fresh Vercel build to pick up newly-added
// environment variables (e.g. FAL_API_KEY) that a prior build predates.
// Vercel does not retroactively apply env var changes to an already-built
// deployment -- only the next build reads current values. No logic change.
const createNextIntlPlugin = require('next-intl/plugin');

const withNextIntl = createNextIntlPlugin('./i18n/request.js');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Pages API routes (pages/api/ops) normally load node_modules at runtime,
  // which Workers can't do, so bundle them for that target only.
  ...(process.env.DEPLOY_TARGET === 'cloudflare'
    ? { experimental: { bundlePagesExternals: true, serverComponentsExternalPackages: ['pg'] } }
    : {}),
  webpack(config, { isServer, webpack }) {
    if (isServer && process.env.DEPLOY_TARGET === 'cloudflare') {
      // Workers have no node_modules at runtime, so Nest must be bundled.
      // These are Nest's optional peers: it loads them in a try/catch, and
      // IgnorePlugin makes that lookup fail the same way it does on Node.
      config.plugins.push(new webpack.IgnorePlugin({
        resourceRegExp: /^(@nestjs\/(microservices|websockets)(\/.*)?|class-validator|class-transformer)$/,
      }));
      // pg stays external so the Workers build picks its cloudflare:sockets variant.
      config.externals.push(({ request }, callback) =>
        request === 'pg' ? callback(null, 'commonjs pg') : callback());
    } else if (isServer) {
      // Keep Nest's optional transport discovery out of webpack. Next traces
      // these installed server-only packages into the API function instead.
      config.externals.push(({ request }, callback) => {
        if (/^@nestjs\//.test(request) || request === 'pg') {
          return callback(null, `commonjs ${request}`);
        }
        callback();
      });
    }
    return config;
  },
  images: {
    // next/image already serves WebP by default; AVIF first when the
    // browser supports it, falling back through the list automatically
    // based on the request's Accept header -- no per-image code needed.
    formats: ["image/avif", "image/webp"],
  },
  async rewrites() {
    return {
      // Runs before the /api/mcp route so Glama can verify GYSM owns the
      // connector (see app/api/glama-claim/route.ts).
      beforeFiles: [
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
