import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import path from "path";

export default function nextConfig(phase: string): NextConfig {
  const developing = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    reactStrictMode: false,
    outputFileTracingRoot: path.join(__dirname),
    // The published site is static files. Only the development server runs .dev.ts routes, which a static site can't have.
    ...(developing ? { pageExtensions: ["dev.ts", "tsx", "ts"] } : { output: "export" as const }),
  };
}
