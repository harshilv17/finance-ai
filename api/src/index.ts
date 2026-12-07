import { Container, getContainer } from "@cloudflare/containers";

interface Env {
  API: DurableObjectNamespace<Api>;
  DATABASE_URL: string;
  GROQ_API_KEY: string;
  SCAN_TOKEN: string;
}

export class Api extends Container<Env> {
  defaultPort = 8000;
  sleepAfter = "2h"; // the nightly scan runs as a background task, keep the container up through a full backfill
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.envVars = {
      DATABASE_URL: env.DATABASE_URL,
      GROQ_API_KEY: env.GROQ_API_KEY,
      SCAN_TOKEN: env.SCAN_TOKEN,
      CORS_ORIGINS: "https://finance.harshil.co",
    };
  }
}

export default {
  // ponytail: one instance; Redis inside it holds the run lock, so there must never be two
  fetch: (req: Request, env: Env) => getContainer(env.API).fetch(req),
  scheduled: async (_: ScheduledController, env: Env) => {
    await getContainer(env.API).fetch(
      new Request("http://api/api/scanner/run", { method: "POST", headers: { "X-Scan-Token": env.SCAN_TOKEN } }),
    );
  },
} satisfies ExportedHandler<Env>;
