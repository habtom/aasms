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
  async headers() {
    return [
      {
        // Allow Chrome extension to access API
        source: "/api/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "*", // Allow all origins including chrome-extension://
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, Authorization",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
