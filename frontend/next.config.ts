import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server for the container image (see Dockerfile)
  output: "standalone",
  // Prisma's query engine is loaded at run time; make sure the standalone server has it
  outputFileTracingIncludes: {
    "/**": ["./node_modules/.prisma/client/**/*"],
  },
  // Loaded from node_modules at run time, so the server gets JSZip's Node build
  // (with streams) for study exports, never its browser build
  serverExternalPackages: ["jszip"],
};

export default nextConfig;
