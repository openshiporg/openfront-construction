import type { MetadataRoute } from "next";

import { getPublicConstructionSite } from "@/features/storefront/data";

export const dynamic = "force-dynamic";

/** Served at /manifest.webmanifest so "Add to Home Screen" gets the contractor's name and icon. */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const site = await getPublicConstructionSite().catch(() => null);
  const name = site?.brandName?.trim() || "Openfront Construction";
  return {
    name, short_name: name.slice(0, 24), start_url: "/", display: "standalone",
    background_color: "#0e0e0d", theme_color: "#0e0e0d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
