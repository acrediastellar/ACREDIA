import type { NextConfig } from 'next';
import { buildSecurityHeaders } from './src/lib/securityHeaders';

const nextConfig: NextConfig = {
    poweredByHeader: false,
    allowedDevOrigins: ['127.0.0.1'],

    // ── Security headers ────────────────────────────────────────────────────
    async headers() {
        return buildSecurityHeaders(process.env.NODE_ENV === 'production');
    },

    // ── Redirects ───────────────────────────────────────────────────────────
    async redirects() {
        return [
            {
                // Public signup was removed (Issue #239): Acredia provisions
                // institutions, and institutions provision students. Bookmarks
                // and stale links land on contact rather than a 404, but the
                // route itself no longer exists and grants nothing. Kept
                // temporary so the path is never cached as permanently moved.
                source: '/auth/register',
                destination: '/contact',
                permanent: false,
            },
        ];
    },
};

export default nextConfig;
