/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  poweredByHeader: false,
  agentRules: false, // não gerar AGENTS.md automaticamente no dev
  // Em produção o nginx roteia /api para o BFF. No dev local, defina
  // TGA_BFF_URL (ex.: http://localhost:8080) para o Next fazer esse papel.
  async rewrites() {
    const bff = process.env.TGA_BFF_URL;
    return bff ? [{ source: "/api/:path*", destination: `${bff}/api/:path*` }] : [];
  },
};

export default nextConfig;
