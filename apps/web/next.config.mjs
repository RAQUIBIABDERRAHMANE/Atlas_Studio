/** @type {import('next').NextConfig} */
const API_ORIGIN = process.env.WF_API_ORIGIN ?? 'http://127.0.0.1:4100';

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` },
      { source: '/preview/:path*', destination: `${API_ORIGIN}/preview/:path*` },
    ];
  },
};
export default nextConfig;
