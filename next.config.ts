import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prompts and default config are read from disk at runtime.
  outputFileTracingIncludes: {
    "/**": ["./prompts/**/*", "./config/**/*"],
  },
  experimental: {
    // Excel uploads go through a server action; the default limit is 1 MB.
    serverActions: { bodySizeLimit: "5mb" },
  },
};

export default nextConfig;
