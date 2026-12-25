import type { MetadataRoute } from "next";

/** Lets phones and desktops install the site as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Finance AI", short_name: "Finance AI", start_url: "/screener", display: "standalone",
    background_color: "#121212", theme_color: "#121212",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
