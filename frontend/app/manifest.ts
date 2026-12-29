import type { MetadataRoute } from "next";

/** Lets phones and desktops install the site as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Finance AI", short_name: "Finance AI", start_url: "/", display: "standalone",
    background_color: "#141326", theme_color: "#141326",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
