# One server for everything

The free setup (Render + GitHub Actions) holds only the 750 stocks of the Nifty Total Market. All of India and
the US needs about 1.5 GB of database, and Zerodha takes API orders only from a static IP you have registered.
One small server solves both, and runs the scans on time.

**What to rent:** any Linux VPS in India with 8 GB of memory, 40 GB of disk and its own fixed IPv4 address. A US scan
peaks at about 3 GB on top of the database and the API, so 4 GB is too tight.

1. Point a DNS record, for example `api.finance.harshil.co`, at the server's IP. Use "DNS only" in Cloudflare.
2. On the server, install Docker (`curl -fsSL https://get.docker.com | sh`), clone this repository, then:
   ```bash
   cd finance-ai/deploy
   cp .env.example .env && nano .env
   docker compose up -d --build
   docker compose logs -f scheduler     # the first scan downloads 5 years of prices: allow 30 to 60 minutes
   ```
3. In `frontend/package.json`, check that `API_URL` in the `deploy` script is `https://<API_HOST>`, then run
   `bun run deploy`.
4. Turn off the `nightly-scan` workflow in GitHub and delete the Render services.

**Update:** `git pull && docker compose up -d --build`. **Stop the algo now:** the button on the Algo page, or
`docker compose stop scheduler` (stop orders already at the exchange stay there).

## Live trading checklist

1. Kite Connect app at developers.kite.trade. The free Personal plan places orders but has no price data; this
   runner needs the paid Connect plan for live bars.
2. Redirect URL: `https://finance.harshil.co/api/algo/kite/callback`.
3. Register the server's IP in the developer console.
4. Fill in the `KITE_*` values and `ALGO_LIVE=1`, then `docker compose up -d`.
5. Each trading morning before 09:15: open the Algo page, log in to Kite, type `TRADE LIVE`. It is off again the next day.
