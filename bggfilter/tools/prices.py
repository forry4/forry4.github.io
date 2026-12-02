"""The cheapest price, delivered to the US, for every game in the BGG Filter payload.

Read from BoardGamePrices.com, which already tracks the sellers (a few dozen US
stores, plus UK/EU/CA ones that ship here) and files every listing under its BGG id
— the id our payload is keyed on, so there is no title matching anywhere:

    GET https://boardgameprices.com/api/info?eid=<bgg id>,<bgg id>,...
        &currency=USD&destination=US&sitename=forrestgames

That is the endpoint their own price widget uses (it is not a documented bulk API),
so this is run slowly: 100 games a request, a pause between requests, once a week.
`sitename` names this site honestly; their links carry it back to them.

One game comes back as several ITEMS, one per edition (Catan is ~30: German,
Polish, travel, anniversary...), each with its listings. The price we keep is:

  * from an ENGLISH edition — `versions.lang` holds "GB" (their code for English),
    or the edition carries no language at all and a US store sells it. A German
    Catan at $27 is not a price for a reader in the US;
  * IN STOCK (`stock` "Y"; "N" is out, "P" a preorder, "?" unknown);
  * whose total to the US is KNOWN: `price` is product + shipping to the destination,
    and a foreign store counts only when `shipping_known` — otherwise its `price`
    is the product alone and would undercut every honest total. A US store counts
    either way (many ship free over a threshold; the page says "plus shipping
    where the store does not say");
  * the cheapest of those.

Writes webapp/public/data/bgg-prices.json:

    {"priced": "2026-12-02T09:14Z", "region": "US",
     "games": {"<bgg id>": [6899, 26623], "174430": [18001, 19450, "GB"]}}

`[cents, item]`: the total in cents and the BoardGamePrices item id of that edition
(the page links to https://boardgameprices.com/item/show/<item>, which lists every
seller); a third field is the store's country when it is not the US. A game with no
qualifying listing has no key — most of the long tail, which no store stocks.

    python bggfilter/tools/prices.py
"""
import argparse, datetime, json, os, sys, time, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "..", "webapp", "public", "data")
PAYLOAD = os.path.join(DATA, "bgg-filter.json")
OUT = os.path.join(DATA, "bgg-prices.json")

API = "https://boardgameprices.com/api/info?"
SITENAME = "forrestgames"
UA = "forrestgames-bgg-prices (weekly; https://forry4.github.io/bggfilter)"
BATCH = 100
PAUSE = 3.0
ENGLISH = {"GB", "US", "EN"}

# Games every US store stocks. A run that prices none of them is a broken answer, not
# a quiet week — the shape every scheduled feed here fails in (a 200 with less in it).
CANARIES = {"13": "Catan", "224517": "Brass: Birmingham", "9209": "Ticket to Ride",
            "266192": "Wingspan", "230802": "Azul", "30549": "Pandemic"}
# Against the previous file: stock moves week to week, but not by a fifth.
MIN_OF_PREVIOUS = 0.8
# Against the payload, for a first run with no previous file. Measured 2026-12-02: the
# first full run priced 6,999 of 17,515 (40%) — by rank band ~93% of the top 100, ~33%
# around rank 5,000, ~8% around 15,000.
MIN_SHARE = 0.25


class Rejected(Exception):
    pass


def log(msg):
    print(msg, flush=True)


def validate(body, asked):
    """The parsed `items` list, or Rejected for anything that is not the API's answer."""
    try:
        d = json.loads(body)
        items = d["items"]
        assert isinstance(items, list)
        for it in items:
            assert isinstance(it["prices"], list) and str(it["external_id"]) in asked
    except (ValueError, KeyError, TypeError, AssertionError):
        raise Rejected("unexpected answer " + repr(body.lstrip()[:120]))
    return items


def fetch(ids, opener=urllib.request.urlopen, tries=5, sleep=time.sleep):
    q = urllib.parse.urlencode({"eid": ",".join(ids), "currency": "USD", "destination": "US",
                                "sitename": SITENAME})
    last = None
    for i in range(tries):
        try:
            with opener(urllib.request.Request(API + q, headers={"User-Agent": UA}), timeout=120) as r:
                return validate(r.read().decode("utf-8"), set(ids))
        except (urllib.error.URLError, TimeoutError, ConnectionError, Rejected) as e:
            last = e
        sleep(10 * (i + 1))
    raise SystemExit(f"BoardGamePrices did not answer for {ids[0]}..{ids[-1]}: {last}")


def english(item, store_country):
    v = item.get("versions")
    langs = set(v.get("lang") or []) if isinstance(v, dict) else set()
    if langs:
        return bool(langs & ENGLISH)
    return store_country == "US"


def best(items):
    """{bgg id: [cents, item, country?]} — the cheapest qualifying listing per game."""
    out = {}
    for it in items:
        gid = str(it["external_id"])
        for p in it["prices"]:
            country = p.get("country") or ""
            if p.get("stock") != "Y" or not english(it, country):
                continue
            if country != "US" and not p.get("shipping_known"):
                continue
            try:
                cents = round(float(p["price"]) * 100)
            except (KeyError, TypeError, ValueError):
                continue
            if cents <= 0:
                continue
            row = [cents, int(it["id"])] + ([country] if country != "US" else [])
            if gid not in out or cents < out[gid][0]:
                out[gid] = row
    return out


def check(rows, n_games, prev_rows):
    """SystemExit unless the run looks like a whole answer."""
    missing = [name for gid, name in CANARIES.items() if gid not in rows]
    if len(missing) > 1:      # one can honestly be out of stock everywhere for a week
        raise SystemExit(f"no US price for {missing}, which every store stocks — refusing a thin answer")
    if prev_rows and len(rows) < MIN_OF_PREVIOUS * len(prev_rows):
        raise SystemExit(f"priced {len(rows)} games against {len(prev_rows)} last time — refusing a thin answer")
    if len(rows) < MIN_SHARE * n_games:
        raise SystemExit(f"priced only {len(rows)} of {n_games} games — refusing a thin answer")


def harvest(games, fetch=fetch, sleep=time.sleep):
    # Most-rated first, so the games people actually look at are read first.
    ids = [g["id"] for g in sorted(games, key=lambda g: -(g.get("v") or 0))]
    rows = {}
    for k in range(0, len(ids), BATCH):
        rows.update(best(fetch(ids[k:k + BATCH])))
        if (k // BATCH) % 10 == 9:
            log(f"{min(k + BATCH, len(ids)):,}/{len(ids):,} games read, {len(rows):,} priced")
        sleep(PAUSE)
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--payload", default=PAYLOAD)
    a = ap.parse_args(argv)
    games = json.load(open(a.payload, encoding="utf-8")).get("games") or []
    if not games:
        raise SystemExit("prices need the BGG Filter payload")
    prev = {}
    if os.path.exists(a.out):
        try:
            prev = json.load(open(a.out, encoding="utf-8")).get("games") or {}
        except ValueError:
            pass
    rows = harvest(games)
    log(f"priced {len(rows):,} of {len(games):,} games "
        f"({sum(len(r) > 2 for r in rows.values()):,} cheapest from a store abroad)")
    check(rows, len(games), prev)
    # Nothing moved: leave the file (and its timestamp) alone, so there is nothing to
    # publish, commit or deploy.
    if prev == rows:
        log("prices: unchanged")
        return
    now = datetime.datetime.now(datetime.timezone.utc)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump({"priced": now.strftime("%Y-%m-%dT%H:%MZ"), "region": "US", "games": rows},
                  f, separators=(",", ":"))
    log(f"-> {a.out} ({os.path.getsize(a.out):,} bytes)")


if __name__ == "__main__":
    sys.exit(main())
