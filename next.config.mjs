/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_ANALYTICS_SCOPE: process.env.VERCEL_ENV === "production" ? "production" : process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "preview/analytics-p0" ? "preview" : "off",
    NEXT_PUBLIC_CARE_V4: process.env.VERCEL_ENV === "production" || (process.env.VERCEL_ENV === "preview" && ["preview/deepseek-comparison","preview/analytics-p0"].includes(process.env.VERCEL_GIT_COMMIT_REF ?? "")) ? "1" : "0",
    NEXT_PUBLIC_APP_BUILD_VERSION:
      process.env.NEXT_PUBLIC_APP_BUILD_VERSION ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.VERCEL_GIT_COMMIT_REF ||
      process.env.npm_package_version ||
      "development"
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "www.figma.com",
        pathname: "/api/mcp/asset/**"
      }
    ]
  }
};

export default nextConfig;
