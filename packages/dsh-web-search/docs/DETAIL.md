## What it does

Registers one official web provider (`dsh-web-search`) that replaces the backend of the built-in `web_search` and `web_fetch` tools without changing their names, schemas, prompts or result cards.

## Backends

- Exa: native API with an API key, or the keyless Exa MCP endpoint when no key is set.
- Tavily: API key or keyless access mode.
- TinyFish: TinySearch + TinyFetch (free API key required).
- Jina: Reader fetch (keyless or keyed) and Search (key required).
- Firecrawl: Search + Scrape (API key required).
- Brave: Web Search (API key required; search only).

## Routing and quota

Backends are tried in priority order (lower number first) among those that support the capability. A backend is skipped while cooling down after authentication, quota, rate-limit or server failures. Local quota accounting (per day / month / once) and remote usage endpoints (Tavily, Firecrawl) mark backends as exhausted before they fail; the request then fails over to the next backend automatically.

## Configuration

Open Sidebar → Plugins → Web Search & Fetch to add, edit, enable or delete backends, enter API keys, set quotas and see live status. Three keyless backends are preconfigured so search and fetch work immediately; the page also lists sign-up links and free quotas for all six providers.
