/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    return {
      // Landing page (generated with Juice) is static HTML; the screener lives at /screener.
      beforeFiles: [{ source: "/", destination: "/landing.html" }],
      afterFiles: [
        {
          source: "/api/:path*",
          destination: `${process.env.API_URL || "http://localhost:8000"}/api/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
