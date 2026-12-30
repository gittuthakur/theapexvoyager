/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-hosted Oracle VM deployment uses the minimal Node.js standalone server.
  output: 'standalone',
  reactStrictMode: true,
  allowedDevOrigins: ['192.168.1.3'],
  // Narrow, framework-native headers with no known compatibility risk for this app
  // (no iframe embedding in either direction, no cross-origin auth flow depending on
  // full-URL referrers) — deliberately not a CSP, which needs per-script/style
  // auditing to add safely and isn't attempted here.
  // A config-level redirect (resolved by Next's routing layer before any page ever
  // renders) rather than permanentRedirect() inside app/journeys/[slug]/page.tsx — that
  // route has a loading.tsx, and an in-component redirect was observed returning HTTP 200
  // because the async render started streaming the loading shell before the redirect
  // check resolved.
  async redirects() {
    return [
      {
        source: '/journeys/sikkim-mountain-escape',
        destination: '/journeys/uttarakhand-explorer',
        permanent: true
      },
      {
        // The standalone, category-neutral Shimla–Manali journey now exists and is published.
        source: '/journeys/shimla-manali-tour-package-from-chandigarh',
        destination: '/journeys/shimla-manali-tour-package',
        permanent: true
      }
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
        ]
      },
      {
        source: '/internal/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }
        ]
      },
      {
        source: '/api/internal/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }
        ]
      },
      {
        // Customer booking voucher: the URL carries a secret ?token= query param, so the
        // page must never be cached, indexed, or leak its URL via the Referer header.
        // Listed after the global block so its Referrer-Policy takes precedence.
        source: '/bookings/hbx/:reference/voucher',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          { key: 'Referrer-Policy', value: 'no-referrer' }
        ]
      }
    ];
  },
  images: {
    localPatterns: [
      {
        pathname: '/**',
      },
    ],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
};

export default nextConfig;
