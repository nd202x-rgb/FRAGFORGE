import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
  {
    key: "Content-Security-Policy-Report-Only",
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self'",
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src 'none'",
    ].join("; "),
  },
];

const noStoreHeaders = [
  { key: "Cache-Control", value: "no-store, private" },
  { key: "Vary", value: "Cookie" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "cdn.akamai.steamstatic.com" },
      { protocol: "https", hostname: "shared.akamai.steamstatic.com" },
    ],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/admin", headers: noStoreHeaders },
      { source: "/admin/:path*", headers: noStoreHeaders },
      { source: "/api/admin/:path*", headers: noStoreHeaders },
      { source: "/api/shop/cart", headers: noStoreHeaders },
      { source: "/api/shop/checkout", headers: noStoreHeaders },
      { source: "/api/shop/checkout/quote", headers: noStoreHeaders },
      { source: "/api/shop/orders", headers: noStoreHeaders },
      { source: "/api/shop/orders/:path*", headers: noStoreHeaders },
      { source: "/api/shop/localization", headers: noStoreHeaders },
      { source: "/api/shop/wishlist", headers: noStoreHeaders },
      { source: "/api/shop/compare", headers: noStoreHeaders },
      { source: "/api/shop/recently-viewed", headers: noStoreHeaders },
      { source: "/api/shop/payments/:path*", headers: noStoreHeaders },
      { source: "/api/auth/:path*", headers: noStoreHeaders },
      { source: "/api/me", headers: noStoreHeaders },
      { source: "/api/dm", headers: noStoreHeaders },
      { source: "/api/dm/:path*", headers: noStoreHeaders },
    ];
  },
};

export default nextConfig;
