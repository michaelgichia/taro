import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

const config: NextConfig = {
  output: "export",
  assetPrefix: isProduction ? "./" : undefined,
  images: { unoptimized: true },
  poweredByHeader: false,
  // The development remount aborts the initial invoked XState request.
  reactStrictMode: isProduction,
};

export default config;
