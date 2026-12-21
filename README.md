# ALGO Tables

Independent, open tables built straight from the Algorand chain, live at https://algotables.github.io.

No accounts, no ads, no tracking beyond basic analytics. Every number is computed from chain data, and each page has a Method section saying exactly how.

## What's on the site

- **Quantum**: Falcon-signed transactions and accounts, over several time windows.
- **Validation**: what Algorand pays the validators who secure it, block by block.
- **Stake**: every account that proposed a block, with its blocks against what its stake predicts, plus staking pools and liquid staking.
- **Tokens** and **Apps**: activity per asset and per project, with daily charts and window tables.
- **Accounts**: look up any address for balances, tokens, block proposals, Folks Finance loans, Haystack staking, Tardly lottery entries and the liquidity pools they are in, read live in your browser.
- **Flows**: where ALGO and USDC moved, by window.
- **Compare**: post-quantum status, cost and time to final on Algorand next to Bitcoin, Ethereum and Solana, and what banks and apps charge to send money abroad.
- **Builders**: how many open-source projects tagged algorand were updated on GitHub this month, the teams shipping (Algorand, TxnLab, Pera, Akita Labs, Galaxy Pay, Folks Finance, GoPlausible, Tinyman) and their busiest projects.
- **DeFi**: value locked on Algorand, counted from the protocols themselves (chain and each protocol's own API). Its chart, like Bonfire's, gets range buttons (7d, 30d, 60d, 90d, 180d, 1y, All) that appear as the daily history grows past each range.
- **Markets**, **Technicals**: price changes, live prices and long-range charts for ALGO against the top coins. Candles come from Binance, or Coinbase for coins Binance doesn't list, with older days from Gate.io for coins their exchange listed recently (read once per coin). Technicals also computes MACD, Bollinger bands, ATR, volume (24 hours against the 30-day average) and ALGO against Bitcoin from those same candles, and reads ALGO's funding rate and open interest from OKX's public futures endpoints (`refreshDeriv`: 2 requests about every 15 minutes, `www.okx.com` capped at 300 a day, 1 s apart; OKX allows 10 and 20 per 2 s per address). Plain-word readings (Trend, Momentum, Stretch, Activity; `readTf` in `collect/technicals.mjs`) describe conditions only, with their thresholds in the page's Method fold.
- **Earn**: staking, lending, pools (Pact, Tinyman, Lofty) and Alpha Arcade market making, each rate measured from the chain or Pact's fees, each row linking to the matching Haystack page. It also holds Folks Finance's full pool table (deposits, borrows, utilisation, rates), USDC supply and their daily history.
- **Bonfire**: burn pools and burn lists.
- **Block reader** (`reader/`, not part of the hourly run): reads blocks from our own Algorand node, oldest first, and writes one small file per UTC day (`out/days/YYYY-MM-DD.json.gz`: transfers and wallets per token, calls and wallets per app and project, Falcon transactions) using the collector's own counting functions. `node reader/run.mjs` (settings in its header; progress is saved, safe to stop), `node reader/validate.mjs` compares recent rounds against the indexer and must say ALL MATCH.
- **Importing the reader's days** (`collect/own.mjs`): when the repository variable `OWN_DAYS` names a folder of the reader's day files (and `OWN_DAYS_FROM`, such as `user@host:reader-out/days/`, says where to copy them from before each run), the run folds each whole day into the token, app and Falcon history wherever the collector has nothing, before it reads anything from Nodely. It never overwrites a day it holds, and skips a file that is not whole or does not match the block headers.
- **Token badges** (`collect/hayassets.mjs`, state `hayassets.json.gz`): Haystack's verification tier for a token (trusted, verified or suspicious) and its trading-manipulation warning, from its documented asset list (`GET https://api.hay.app/api/assets`, ten tokens a request, `HAYSTACK_API_KEY`). Each token shown on a leaderboard is read about once a day. Shown beside the token's name, with the warning on its page; `data/token-verification.json` lists them.
- **Token links** (`collect/haylinks.mjs`, state `haylinks.json.gz`): a token's website, X, Telegram and Discord as its project gave them to Haystack (details call, Haystack answered 15 a minute, so one request every 6 s, 10 a run, each token again after a week); plain https links only, none for suspicious or warned tokens.
- **Pool holders** (`collect/holders.mjs`, state `poolholders.json.gz`): the accounts holding at least 1% of a Pact or Tinyman pool's liquidity tokens, for the pool pages. A pool is read once a day (up to 12 a run, a second apart) from the pool account and one indexer call; the pool's own account is left out and the burn address shown as burned. Published as `data/pool-holders.json`.
- **Share cards** (`collect/cards.mjs`, `registry/card-default.png`): the 1200×630 picture under a shared link, one per main page with its home-page headline figure, drawn every run by the Chrome that GitHub's runners already have. A card that can't be drawn is replaced by the default image, so no link points at a missing picture. Pages carry `og:` and `twitter:` tags for them.
- **Currency switch** (`mv` helpers and `table()` `money`/`only` columns in `collect/render.mjs`, `applyCurrency` in `collect/assets/app.js`): one USD | ALGO switch in the header of every page converts every amount at the ALGO price the page was built with. Cells and text are tagged `.mv` (or found by pattern in text), chart ticks and tooltips are rewritten from `data-o`, and `.nc` blocks (ALGO's own price on Technicals) are left alone. The choice is kept in `localStorage`. `node collect/audit-currency.mjs <usd|algo> /path/ …` opens built pages in headless Chrome (served on localhost:8765, or `SITE_BASE`) and lists any amount the switch left unconverted; it exits 1 if it finds one.
- **Watchlist** (`watchlistPage` in `collect/render.mjs`, mount block after `showStars` in `collect/assets/app.js`): the stars kept in the browser (`watch` in `localStorage`, keys `t:` token, `a:` account, `p:` project, `x:` app, `v:` validator, `m:` coin, `h:` property) listed grouped by kind on `/watchlist/`, named from `data/search.json`. Search also offers near matches for typos and the last five results opened (`algotables.recent`).
- **About** (`aboutPage` in `collect/render.mjs`, linked in the footer with Data, Status and Method): a short page on what the site is and where numbers come from. The test suite also crawls every built page and fails on any internal link or `#anchor` that doesn't resolve.
- **Live check** (`collect/smoke.mjs`, the `verify` job in `collect.yml`): after each deploy, loads every page in llms.txt, every data file and every same-site link on them, and fails the run (GitHub emails the owner) on NaN/undefined text, empty tables, unreadable files or dead links. Run by hand: `node collect/smoke.mjs`.
- **Compare tokens** (`/tokens/compare/?a=ID&b=ID`, `tokenComparePage` + the `#tcompare` block in app.js): two tokens side by side (price, pool depth, Haystack badge, transfers, wallets, rank, supply, burned), read in the browser from each token's own `data/token/<id>.json`, the price file and the verification file. Token pages link to it.
- **llms.txt** (`llmsText` in `collect/render.mjs`): a plain-text index of every page and data file for AI assistants and scripts, written to the site root on each build.
- **Search basics** (`addSeoFiles` in `collect/render.mjs`): every page gets a canonical link, and the site root gets `sitemap.xml` (every page except Watchlist, Lookup, live ALGO page and Compare) and `robots.txt` pointing to it. All page requests in `app.js` give up after 30 seconds.
- **Share button** on every chart (`addShareButtons` in `collect/assets/app.js`): shares a link to the page that opens at that chart (`#chart-heading`), through the phone's share sheet or by copying the link. The preview under the link is the page's own share card.
- **Haystack price markets** (`collect/haymarkets.mjs`, state `haymarkets.json.gz`): Haystack's up-or-down markets on a price feed, from its documented API (`https://api.hay.app/markets/list`, `HAYSTACK_API_KEY` secret holding Haystack's free-tier API key from its developer docs; read about every half hour, limit 30 a minute). Shown first on the Predictions page, headed Haystack: feed, window, start and current price, the split of money between the two sides (not a probability) and the prediction count; each market links to its own page, hay.app/pvp/<market id>.
- **Lofty yields** (`registry/lofty-yields.json`, `collect/set-lofty-yields.mjs`): the average and current rental yield shown on each Lofty property's own page. Lofty's public listing feed does not carry them, so they are read by hand, one page at a time and spaced out (about 80 pages, weekly), never by a timer or service; the collector only applies the file and makes no requests.  Shown exactly as Lofty shows them.
- **Cash flow** (`registry/lofty-cashflow.json`, `collect/set-lofty-cashflow.mjs`): each property's monthly rent, expenses and net cash flow (or $0 paid to investors when it is not paying rent right now), as its own Lofty page shows under Financials, read by hand one page at a time with the weekly yields read. The collector makes no requests. Lofty's feed figure for projected cash flow is not used: it disagrees with the page for many homes.
- **Token value** (`tokenValue` in `collect/lofty.mjs`): per token, the lowest price anyone is asking (Lofty's public order book), the home's value per token (Lofty's total investment, or Zillow's estimate) divided by that price ("value per $1"), the cash flow Lofty pays now, per token over the price ("yield at price"), tokens for sale, and rent against Zillow's rent estimate. Plain ratios of listed numbers, not a score or forecast; the value is not reduced for loans, and the page says so.
- **Zillow estimates** (`collect/zillo.mjs`, state `zillow.json.gz`): Zillow's estimate and rent estimate for each Lofty property. Each property's Zillow ID is in `registry/zillow-zpids.json`; `registry/zillow-checked.json` records that the Zillow page was compared with Lofty's listing (address, beds, baths, size) and whether it is shown, shown with a note, or hidden; `registry/zillow-readings.json` holds the figures read from those pages by hand, about monthly (a monthly reminder asks Jeff to have Claude redo it; steps in the project doc `claude/zillow-monthly-refresh.md`). The collector makes no Zillow requests; the module only applies those files.
- **Properties** (`/properties/`; each property's page is its token page, `/token/<asset>/`): Lofty's tokenised rental properties from its public API (a read-only key in the `LOFTY_API_KEY` repository secret; only listings and pools are read).
- **Predictions** (`/predictions/`, `/prediction/<app id>/`): open Alpha Arcade markets found on the chain, with the USDC each holds; links, odds and liquidity-reward pools come from Alpha's public market list (`collect/alpha.mjs`, read-only key in the `ALPHA_API_KEY` repository secret, public market list only). Reward pools also appear on Earn as Market making.
- **ALGO** (`/token/0/`): the native coin's page, in the same place as every token's; it links the price, staking, earning and pools held elsewhere on the site.
- **Pools** (`/pool/<address>/`): one page per Pact or Tinyman pool on Earn (rate split into fees and farm, TVL, Earn on Haystack); the pool table has the same columns on Earn and on token pages. Liquidhog LP tokens are treated as pool tokens and left out of the Tokens list.
- **Data status**: what's fresh, what's paused and why.

Every table downloads as CSV or JSON from `/data` (see `/data/manifest.json` for freshness).

## How it works

`collect/` is a Node 22 collector with no dependencies. A GitHub Actions job (`.github/workflows/collect.yml`) runs it about every 15 minutes, and also on every push to `collect/**` or `registry/**`:

1. Read new blocks, transactions, app state and accounts from [Nodely's](https://nodely.io) Algorand API (the project's token, the `NODELY_API_KEY` repository secret, on its Unlimited plan; `collect/lib.mjs` sends it as `X-API-Key` to `nodely.io` only, and falls back to the free `nodely.dev` hosts if the token is missing or refused; pages reach the same hosts from the site Nodely verified through `/.well-known/nodely-verify.txt`), plus prices from CoinGecko, Binance, Coinbase and DEX pools. Other public sources: Lofty's and Alpha Arcade's keyed read-only APIs (properties, markets, estimates; keys live only in repository secrets), DefiLlama (post-quantum readiness and cross-checks only), mempool.space and a public Ethereum node (fees), Wise's public comparison data (bank and app costs) and GitHub's API (Builders).
2. Spend whatever request budget is left filling in history. A per-run allowance and a circuit breaker keep the job inside Nodely's daily quota when no token is set (history backfill stops at 80% of the day's quota, `backfillCeiling` in `collect/lib.mjs`, so live data keeps the rest), and steps that don't need Nodely (markets, technicals, prices) keep running if it runs out.
3. Check that every round is counted exactly once; if anything fails, nothing is published.
4. Render static pages plus CSV and JSON, push the output and the collector's state (`state/*.json.gz`) to the `site` branch, and deploy to GitHub Pages. A `verify` job then loads the live site (`collect/smoke.mjs`) and fails the run if anything is broken.

The site itself is static HTML with one small script (`collect/assets/app.js`) and a strict Content-Security-Policy. The script handles live prices over Binance's WebSocket, sorting, search, watchlists, range buttons and the account lookup, which asks Nodely directly from your browser.

## Repo layout

- `collect/`: the collector (`run.mjs`), one module per data area (`activity`, `tokens`, `apps`, `flows`, `lending`, `markets`, `technicals`, `quantum`, `defi`, `compare`, `builders`, `lofty`, `alpha`, `zillo`, ...), the renderer (`render.mjs`) and the assets (`collect/assets/`).
- `registry/`: small hand-maintained lists: app and label names (`apps.json`, `labels.json`), Algorand's published figures (`foundation.json`), the promo bar (`promos.json`), protocols and Folks Finance pools left off the DeFi and Lending pages (`folks-hidden.json`) and a dated copy of DefiLlama's post-quantum readiness table (`quantum-readiness.json`), checked by hand each month, since the page refuses automated requests. The teams listed on Builders are a short constant in `collect/builders.mjs`.

## Running it

```sh
node collect/test.mjs        # offline smoke test with synthetic data; also checks the rendered site
node collect/run.mjs out     # one real run (needs network); state in out/state, pages in out/site
```

## Contributing

Corrections to names, labels and registry entries are the easiest way to help: open an issue or a pull request. If a number looks wrong, say which page and what you expected.

## License

MIT, see `LICENSE.md`.

- **Haystack allowance.** Every request to api.hay.app (markets, pages, assets, links) counts toward one daily budget of 700 (the free key allows 1,000), spread over the runs left in the UTC day (`hayBudget` in `collect/haylinks.mjs`; the count lives in `haylinks.json.gz`). A 429 still pauses the step that got it (links 1 hour, pages and assets a day).

- **Cooldowns.** Any host other than Nodely that answers 429 is left alone for at least an hour, and the hold is kept between runs (`state/cooldowns.json.gz`), so a later run never knocks on a host that just said no.

- **Daily ceilings.** `getJSON` keeps a per-host count for the UTC day (`state/hostuse.json.gz`, `DAILY_CAP` in `collect/lib.mjs`) and refuses further requests to that host once it is reached, whatever a step asks for. Nodely has its own byte allowance.

- **Adding an API.** Before a new outside host is called: look up its published limit, add it to `DAILY_CAP` in `collect/lib.mjs` at well under that limit, and give it a gap in `HOST_GAP_MS` if the default is too fast. A test fails until every host called from `collect/` has a ceiling. `getJSON` also believes a host's own `X-RateLimit-*` / `Retry-After` answers (it stops at 80% of a stated limit and reads a wait out of a 429 body). The Status page lists each host's requests today against its ceiling.

- **Alpha market checks.** Alpha Arcade's USDC total reads one Nodely account per market (over 20,000 of them). Open and just-ended markets and any never read are read each refresh; markets ended more than 2 days are read about once a day, each at its own point in the day, and their last amount is kept in between. The run check allows up to 5,000 requests to other services and 80,000 to Nodely.
- **State backup.** Set the repository variable `STATE_BACKUP` (a folder on the runner, such as `/mnt/backup/algotables`) and the first run after each UTC midnight keeps one `state-YYYY-MM-DD.tgz` of everything but the pages, newest 14 kept; the same file is also uploaded to GitHub as the `state-backup` artifact of that run (kept 90 days, under the run in the Actions tab). `STATE_BACKUP_TO` (`user@host:folder/`) also copies it to a second machine. A test checks the workflow never starts from a pull request or another event a stranger can trigger.
