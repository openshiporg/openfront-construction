import type { NextConfig } from 'next';
import { s3ForcePathStyle } from './features/keystone/lib/s3-storage';

// Images load in the browser, so they come from the public storage host when it differs from the server's.
const s3BrowserEndpoint = process.env.S3_PUBLIC_ENDPOINT?.trim() || process.env.S3_ENDPOINT;
const s3Hostname = s3BrowserEndpoint ? s3BrowserEndpoint.replace(/^https?:\/\//, '').replace(/[:/].*$/, '') : '/';

const nextConfig: NextConfig = {
  reactCompiler: true,
  agentRules: false,
  allowedDevOrigins: ['construction.local'],
  serverExternalPackages: ['graphql'],
  // Workaround since we diverged from Keystone reltionship and document views
  // typescript: {
  //   ignoreBuildErrors: true,
  // },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        // Virtual-hosted buckets serve images from <bucket>.<endpoint host>
        hostname: s3ForcePathStyle(s3BrowserEndpoint) ? s3Hostname : `${process.env.S3_BUCKET_NAME}.${s3Hostname}`,
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
