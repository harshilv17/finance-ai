from __future__ import annotations

from typing import Any
from urllib.parse import quote_plus

import httpx
from bs4 import BeautifulSoup

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    )
}


async def fetch_google_news(query: str, limit: int = 8) -> list[dict[str, Any]]:
    us = query.endswith(".US")
    q = quote_plus(f"{query.removesuffix('.US').removesuffix('.BO')} stock{'' if us else ' India'}")  # M&M has an & in it
    where = "hl=en-US&gl=US&ceid=US:en" if us else "hl=en-IN&gl=IN&ceid=IN:en"
    url = f"https://news.google.com/rss/search?q={q}&{where}"
    async with httpx.AsyncClient(timeout=10.0, headers=HEADERS) as client:
        r = await client.get(url)
        r.raise_for_status()
    soup = BeautifulSoup(r.text, "xml")
    items = soup.find_all("item")[:limit]
    out = []
    for it in items:
        out.append(
            {
                "title": it.title.text if it.title else "",
                "link": it.link.text if it.link else "",
                "pubDate": it.pubDate.text if it.pubDate else "",
                "source": it.source.text if it.source else "",
            }
        )
    return out
