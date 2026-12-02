"""BGG Filter prices, off canned BoardGamePrices answers shaped like the real ones
(fields and values as the API returned them on 2026-12-02)."""
import io
import json
import urllib.error

import pytest

from bggfilter.tools import prices as p


def listing(price, country="US", stock="Y", known=True):
    return {"link": "https://boardgameprices.com/item/go?source=A&storeitemid=1", "price": price,
            "product": price, "shipping": 0, "discount": None, "fee": 0, "stock": stock,
            "shipping_known": known, "country": country}


def item(gid, iid, prices, lang=("GB",)):
    return {"id": iid, "name": "x", "external_id": str(gid), "prices": prices,
            "versions": {"lang": list(lang)} if lang is not None else []}


# ── choosing the price ─────────────────────────────────────────────────────

def test_the_cheapest_english_in_stock_listing_wins():
    rows = p.best([item(13, 1, [listing(44.99), listing(39.99), listing(29.99, stock="N")])])
    assert rows == {"13": [3999, 1]}


def test_a_foreign_language_edition_never_sets_the_price():
    rows = p.best([item(13, 1, [listing(45.08, country="ES")], lang=["ES"]),
                   item(13, 2, [listing(27.25, country="US")], lang=["DE"]),
                   item(13, 3, [listing(39.99)])])
    assert rows == {"13": [3999, 3]}


def test_a_multilanguage_edition_with_english_counts():
    assert p.best([item(7, 9, [listing(20.0)], lang=["DE", "GB"])]) == {"7": [2000, 9]}


def test_an_unlabelled_edition_counts_only_from_a_us_store():
    assert p.best([item(7, 9, [listing(20.0, country="DE")], lang=None)]) == {}
    assert p.best([item(7, 9, [listing(20.0)], lang=None)]) == {"7": [2000, 9]}


def test_a_foreign_store_needs_a_known_shipping_total_and_is_marked():
    rows = p.best([item(174430, 19450, [listing(150.0, country="GB", known=False),
                                        listing(180.01, country="GB")])])
    assert rows == {"174430": [18001, 19450, "GB"]}


def test_a_us_store_counts_without_a_shipping_figure():
    assert p.best([item(5, 2, [listing(68.99, known=False)])]) == {"5": [6899, 2]}


def test_preorders_unknown_stock_and_junk_prices_are_skipped():
    rows = p.best([item(5, 2, [listing(10.0, stock="P"), listing(11.0, stock="?"),
                               listing(0), {"stock": "Y", "country": "US", "price": None}])])
    assert rows == {}


def test_float_noise_rounds_to_the_cent():
    assert p.best([item(5, 2, [listing(38.739999999999995)])]) == {"5": [3874, 2]}


# ── the answer ─────────────────────────────────────────────────────────────

def test_a_real_shaped_answer_validates():
    body = json.dumps({"currency": "USD", "items": [item(13, 1, [listing(39.99)])]})
    assert len(p.validate(body, {"13"})) == 1


@pytest.mark.parametrize("body", [
    "<html>Just a moment...</html>",
    '{"error":"rate"}',
    '{"items": {"13": []}}',
    json.dumps({"items": [item(999, 1, [])]}),          # a game nobody asked for
])
def test_anything_else_is_rejected(body):
    with pytest.raises(p.Rejected):
        p.validate(body, {"13"})


def test_fetch_retries_a_bad_answer_then_gives_up():
    calls, slept = [], []

    def opener(req, timeout):
        calls.append(req.full_url)
        if len(calls) == 1:
            raise urllib.error.URLError("reset")
        if len(calls) == 2:
            return io.BytesIO(b"<html>nope</html>")
        return io.BytesIO(json.dumps({"items": [item(13, 1, [listing(1.0)])]}).encode())

    assert len(p.fetch(["13", "9209"], opener=opener, sleep=slept.append)) == 1
    assert len(calls) == 3 and len(slept) == 2
    assert "eid=13%2C9209" in calls[0] and "destination=US" in calls[0] and "sitename=forrestgames" in calls[0]

    with pytest.raises(SystemExit):
        p.fetch(["13"], opener=lambda req, timeout: io.BytesIO(b"x"), sleep=lambda s: None)


def test_harvest_batches_by_most_rated_first():
    games = [{"id": str(i), "v": i} for i in range(250)]
    asked = []

    def fake(ids):
        asked.append(ids)
        return [item(ids[0], 1, [listing(5.0)])]

    rows = p.harvest(games, fetch=fake, sleep=lambda s: None)
    assert [len(b) for b in asked] == [100, 100, 50]
    assert asked[0][0] == "249" and asked[-1][-1] == "0"
    assert set(rows) == {"249", "149", "49"}


# ── the thin-answer guards ─────────────────────────────────────────────────

def full(n):
    rows = {gid: [1000, 1] for gid in p.CANARIES}
    rows.update({f"x{i}": [1000, 1] for i in range(n - len(rows))})
    return rows


def test_a_whole_answer_passes():
    p.check(full(500), 1000, full(520))


def test_one_canary_may_be_out_of_stock_but_not_two():
    rows = full(500)
    del rows["13"]
    p.check(rows, 1000, {})
    del rows["9209"]
    with pytest.raises(SystemExit, match="Ticket to Ride"):
        p.check(rows, 1000, {})


def test_a_big_drop_against_the_last_file_is_refused():
    with pytest.raises(SystemExit, match="last time"):
        p.check(full(300), 1000, full(500))


def test_a_first_run_needs_a_floor_of_the_payload():
    with pytest.raises(SystemExit, match="only"):
        p.check(full(100), 10000, {})


def test_main_leaves_an_unchanged_file_alone(tmp_path, monkeypatch):
    payload = tmp_path / "bgg.json"
    payload.write_text(json.dumps({"games": [{"id": g, "v": 1} for g in p.CANARIES]}))
    rows = {g: [1000, 1] for g in p.CANARIES}
    monkeypatch.setattr(p, "harvest", lambda games: dict(rows))
    out = tmp_path / "prices.json"
    p.main(["--out", str(out), "--payload", str(payload)])
    first = out.read_text()
    assert json.loads(first)["games"] == rows and json.loads(first)["region"] == "US"
    out.write_text(first.replace('"priced":"', '"priced":"OLD'))
    p.main(["--out", str(out), "--payload", str(payload)])
    assert '"priced":"OLD' in out.read_text()
