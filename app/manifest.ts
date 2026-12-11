import type { MetadataRoute } from "next";

// Lets phones and computers install Sabi like an app ("Add to Home Screen").
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sabi: AI for your business",
    short_name: "Sabi",
    description:
      "Sales, stock, debts, receipts and adverts for your business, with an AI assistant.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f2ede3",
    theme_color: "#d44621",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
