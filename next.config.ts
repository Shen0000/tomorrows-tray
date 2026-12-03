import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@x402/fetch", "@x402/evm", "@x402/core", "viem"],
};

export default nextConfig;
