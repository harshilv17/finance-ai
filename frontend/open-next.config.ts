import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// ponytail: no incremental cache; every page fetches live data from the API anyway.
export default defineCloudflareConfig({});
