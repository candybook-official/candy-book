/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['mysql2', 'yauzl', '@irys/upload', '@irys/upload-solana'],
};

export default nextConfig;
