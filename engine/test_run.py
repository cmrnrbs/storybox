"""Sürücü testleri. Instagram'a bağlanmaz: API sahte, medya yerel sunucudan.

Çalıştırma: python -I engine/test_run.py <paket-klasörü>
"""
import http.server
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest

SITE = sys.argv.pop(1)
sys.path[:0] = [SITE, os.path.dirname(os.path.abspath(__file__))]
import run as driver  # noqa: E402
from gallery_dl import exception  # noqa: E402
from gallery_dl.extractor import instagram  # noqa: E402

NOW = int(time.time())
DAY = 86400


class Media(http.server.BaseHTTPRequestHandler):
    broken = set()
    hits = []

    def do_GET(self):
        self.hits.append(self.path)
        if self.path in self.broken:
            self.send_error(404)
            return
        body = (b"\xff\xd8\xff" if self.path.endswith(".jpg")
                else b"\0\0\0\x18ftypmp42") + self.path.encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


SERVER = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Media)
threading.Thread(target=SERVER.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{SERVER.server_port}"


def item(pk, taken, video=False):
    data = {"pk": pk, "taken_at": taken, "original_width": 10,
            "original_height": 10, "image_versions2": {"candidates": [
                {"url": f"{BASE}/{pk}.jpg", "width": 10, "height": 10}]}}
    if video:
        data["video_versions"] = [
            {"url": f"{BASE}/{pk}.mp4", "width": 10, "height": 10}]
    return data


def number(code):
    """Koddan sayısal kimlik üretir (Instagram kimlikleri sayısaldır)."""
    return int.from_bytes(code.encode(), "big") * 100


def post(code, taken, kinds="p", pinned=False, owner="7"):
    items = [item(str(number(code) + n), taken, k == "v")
             for n, k in enumerate(kinds, 1)]
    data = {"pk": str(number(code)), "code": code, "taken_at": taken,
            "caption": {"text": "merhaba"},
            "user": {"id": owner, "username": "u" + owner}}
    if pinned:
        data["timeline_pinned_user_ids"] = ["7"]
    if len(items) > 1:
        data["carousel_media"] = items
    else:
        data = {**items[0], **data}
    return data


class DriverTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.feed, self.reels, self.calls = {}, {}, []
        Media.broken = set()
        api = instagram.InstagramAPI
        test = self

        def user(api_self, handle, check_private=True):
            uid = handle[3:]
            test.calls.append(uid)
            found = test.feed.get(uid, test.reels.get(uid))
            if isinstance(found, Exception):
                raise found
            return api_self.extractor._assign_user(
                {"id": uid, "username": "u" + uid, "is_business": uid == "9"})

        def feed(api_self, handle):
            api_self.user(handle)
            yield from test.feed[handle[3:]]

        self.saved = {n: getattr(api, n) for n in (
            "user", "user_feed", "reels_media", "reels_tray",
            "user_following", "_pagination_following", "_prepare_graphql")}
        self.request = instagram.InstagramExtractor.request
        api.user, api.user_feed = user, feed
        api.reels_media = lambda _, ids: [test.reels[ids[0]]]

    def tearDown(self):
        for name, func in self.saved.items():
            setattr(instagram.InstagramAPI, name, func)
        instagram.InstagramExtractor.request = self.request
        from gallery_dl.extractor import common
        common.CACHE_MEMORY.clear()
        self.dir.cleanup()

    def run_job(self, mode, people=(), **extra):
        job = {"mode": mode, "cookies": {"sessionid": "x"}, "people": people,
               "cache": ":memory:", "root": os.path.join(self.dir.name, "a"),
               "archive": os.path.join(self.dir.name, "archive.db"), **extra}
        out, sys.stdout = sys.stdout, io.StringIO()
        try:
            driver.run(job)
            lines = sys.stdout.getvalue().splitlines()
        finally:
            sys.stdout = out
        return [json.loads(line) for line in lines]

    def files(self):
        base = os.path.join(self.dir.name, "a")
        return sorted(
            os.path.relpath(os.path.join(d, f), base).replace(os.sep, "/")
            for d, _, fs in os.walk(base) for f in fs)

    @staticmethod
    def of(events, kind):
        return [e for e in events if e["t"] == kind]

    def test_mixed_carousel_is_complete(self):
        self.feed["7"] = [post("AbC", NOW, "pvpvpvpvpv")]
        events = self.run_job(
            "posts", [{"id": "7", "folder": "ayse", "since": NOW - DAY}])
        day = time.strftime("%Y-%m-%d", time.localtime(NOW))
        self.assertEqual(self.files(), sorted(
            f"ayse/paylasimlar/{day}_AbC/{n}.{'jpg' if n % 2 else 'mp4'}"
            for n in range(1, 11)))
        found = self.of(events, "file")
        self.assertEqual([f["num"] for f in found], list(range(1, 11)))
        self.assertEqual({f["count"] for f in found}, {10})
        self.assertEqual(found[1]["video"], True)
        self.assertTrue(found[1]["poster"].endswith(".jpg"))
        self.assertIsNone(found[0]["poster"])
        self.assertEqual(found[0]["caption"], "merhaba")
        self.assertTrue(all(os.path.exists(f["path"]) for f in found))
        self.assertTrue(self.of(events, "end")[0]["complete"])

    def test_date_limit_and_old_pinned_post(self):
        self.feed["7"] = [
            post("PIN", NOW - 90 * DAY, pinned=True), post("NEW", NOW),
            post("MID", NOW - DAY), post("OLD", NOW - 9 * DAY),
            post("NEVER", NOW)]
        events = self.run_job(
            "posts", [{"id": "7", "folder": "a", "since": NOW - 2 * DAY}])
        self.assertEqual([p["post"] for p in self.of(events, "post")],
                         ["NEW", "MID"])
        self.assertTrue(self.of(events, "done"))

    def test_second_run_downloads_nothing(self):
        self.feed["7"] = [post("ONE", NOW, "pp")]
        people = [{"id": "7", "folder": "a", "since": 0}]
        first = self.of(self.run_job("posts", people), "file")
        self.assertEqual([f["fresh"] for f in first], [True, True])
        Media.hits.clear()
        second = self.of(self.run_job("posts", people), "file")
        self.assertEqual([f["fresh"] for f in second], [False, False])
        self.assertEqual([f["path"] for f in second],
                         [f["path"] for f in first])
        self.assertEqual(Media.hits, [])

    def test_file_deleted_by_user_stays_deleted(self):
        self.feed["7"] = [post("ONE", NOW, "pp")]
        people = [{"id": "7", "folder": "a", "since": 0}]
        os.remove(self.of(self.run_job("posts", people), "file")[0]["path"])
        Media.hits.clear()
        events = self.run_job("posts", people)
        self.assertEqual([f["num"] for f in self.of(events, "file")], [2])
        self.assertEqual(Media.hits, [])

    def test_collab_goes_to_every_scanned_person(self):
        shared = lambda: post("COL", NOW, owner="8")  # noqa: E731
        self.feed["7"], self.feed["8"] = [shared()], [shared()]
        events = self.run_job("posts", [
            {"id": "7", "folder": "a", "since": 0},
            {"id": "8", "folder": "b", "since": 0}])
        self.assertEqual([(f["person"], f["author"])
                          for f in self.of(events, "file")],
                         [("7", "u8"), ("8", "u8")])
        self.assertEqual(len(self.files()), 2)

    def test_failed_file_marks_person_incomplete_and_is_retried(self):
        people = [{"id": "7", "folder": "a", "since": 0}]
        self.feed["7"] = [post("BAD", NOW, "ppp")]
        Media.broken = {f"/{number('BAD') + 2}.jpg"}
        events = self.run_job("posts", people)
        self.assertEqual(len(self.of(events, "failed")), 1)
        self.assertFalse(self.of(events, "end")[0]["complete"])
        Media.broken = set()
        self.assertEqual(
            [f["num"] for f in self.of(self.run_job("posts", people), "file")
             if f["fresh"]], [2])

    def pages(self, *pages):
        """Gerçek sayfalama kodunu, sayfa sayfa yanıt veren sahte ağla kurar."""
        api, asked = instagram.InstagramAPI, []
        api.user_feed = self.saved["user_feed"]
        api._prepare_graphql = lambda _, name, variables, *a: (
            {}, {"doc_id": "1", "variables": json.dumps(variables)})

        def request(extr, url, data=None, **_):
            after = json.loads(data["variables"])["after"]
            asked.append(after)
            at = int(after[1:]) if after else 0
            if isinstance(pages[at], Exception):
                raise pages[at]
            more = at + 1 < len(pages)
            class Answer:  # noqa: E301
                text = json.dumps({"data": {
                    "xdt_api__v1__feed__user_timeline_graphql_connection": {
                        "edges": [{"node": p} for p in pages[at]],
                        "page_info": {"has_next_page": more,
                                      "end_cursor": f"c{at + 1}"}}}})
            return Answer
        instagram.InstagramExtractor.request = request
        self.feed["7"] = []
        return asked

    def older(self, pages=3, **person):
        return self.run_job("older", [{"id": "7", "folder": "a", **person}],
                            pages=pages)

    def test_browse_lists_pages_without_downloading(self):
        asked = self.pages([post("PIN", NOW - 90 * DAY, pinned=True),
                            post("AAA", NOW, "vpp")], [post("BBB", NOW - DAY)],
                           [post("CCC", NOW - 2 * DAY)])
        Media.hits.clear()
        events = self.run_job("browse", [{"id": "7"}], pages=2)
        self.assertEqual([(p["post"], p["page"], p["count"], p["video"],
                           p["pinned"]) for p in self.of(events, "older")],
                         [("PIN", None, 1, False, True),
                          ("AAA", None, 3, True, False),
                          ("BBB", "c1", 1, False, False)])
        self.assertTrue(self.of(events, "older")[0]["preview"])
        self.assertEqual([(p["start"], p["next"]) for p in
                          self.of(events, "page")], [(None, "c1"), ("c1", "c2")])
        self.assertEqual(asked, [None, "c1"])
        events = self.run_job("browse", [{"id": "7", "cursor": "c2"}], pages=2)
        self.assertEqual([(p["start"], p["next"]) for p in
                          self.of(events, "page")], [("c2", None)])
        self.assertTrue(self.of(events, "done"))
        self.assertEqual((Media.hits, self.files()), ([], []))
        asked.clear()
        events = self.run_job("browse", [{"id": "7"}], pages=0)
        self.assertEqual((len(self.of(events, "user")), asked), (1, []))

    def test_all_older_posts_resume_where_they_stopped(self):
        asked = self.pages([post("AAA", NOW)], [post("BBB", NOW - DAY, "pv")],
                           [post("CCC", NOW - 900 * DAY)])
        events = self.older(pages=2)
        self.assertEqual([p["next"] for p in self.of(events, "page")],
                         ["c1", "c2"])
        self.assertEqual(asked, [None, "c1"])
        self.assertEqual(len(self.of(events, "file")), 3)
        events = self.older(pages=2, cursor="c2")
        self.assertEqual([(p["start"], p["next"]) for p in
                          self.of(events, "page")], [("c2", None)])
        self.assertEqual([f["post"] for f in self.of(events, "file")], ["CCC"])
        self.assertEqual(asked, [None, "c1", "c2"])

    def test_all_reports_failures_page_by_page(self):
        self.pages([post("BAD", NOW, "pp")], [post("BBB", NOW - DAY)])
        Media.broken = {f"/{number('BAD') + 2}.jpg"}
        found = self.of(self.older(), "page")
        self.assertEqual([[f["post"] for f in p["failed"]] for p in found],
                         [["BAD"], []])

    def test_interrupted_page_is_not_reported_as_finished(self):
        self.pages([post("AAA", NOW)], exception.HttpError("offline"))
        events = self.older()
        self.assertEqual([p["next"] for p in self.of(events, "page")], ["c1"])
        self.assertEqual(self.of(events, "stop")[0]["reason"], "network")

    def test_only_picked_posts_are_downloaded(self):
        asked = self.pages(
            [post("PIN", NOW - 90 * DAY, pinned=True), post("AAA", NOW),
             post("BBB", NOW - DAY)], [post("CCC", NOW - 2 * DAY)])
        events = self.older(posts=[{"post": "BBB", "date": NOW - DAY}])
        self.assertEqual(self.of(events, "picked"), [
            {"t": "picked", "person": "7", "got": ["BBB"], "failed": [],
             "gone": []}])
        self.assertEqual({f["post"] for f in self.of(events, "file")}, {"BBB"})
        self.assertEqual(asked, [None])  # bulunduktan sonra sayfa istenmez

    def test_picked_post_that_moved_or_vanished(self):
        asked = self.pages([post("NEW", NOW)], [post("AAA", NOW - DAY)],
                           [post("OLD", NOW - 9 * DAY)], [post("ZZZ", 1)])
        events = self.older(pages=5, posts=[
            {"post": "AAA", "date": NOW - DAY},
            {"post": "GONE", "date": NOW - 2 * DAY}])
        picked = self.of(events, "picked")[0]
        self.assertEqual((picked["got"], picked["gone"]), (["AAA"], ["GONE"]))
        self.assertEqual(asked, [None, "c1", "c2"])

    def test_picking_brings_back_a_deleted_post_but_all_does_not(self):
        self.pages([post("ONE", NOW, "pp")])
        first = self.of(self.older(), "file")
        os.remove(first[0]["path"])
        self.assertEqual([f["num"] for f in self.of(self.older(), "file")], [2])
        found = self.of(self.older(posts=[{"post": "ONE", "date": NOW}]), "file")
        self.assertEqual([(f["num"], f["fresh"]) for f in found],
                         [(1, True), (2, False)])

    def test_story_items_use_their_own_day(self):
        self.reels["7"] = {
            "id": "7", "seen": 0, "latest_reel_media": NOW,
            "user": {"id": "7", "username": "u7"},
            "items": [{**item("101", NOW - DAY + 60), "id": "101_7"},
                      {**item("102", NOW, True), "id": "102_7"}]}
        events = self.run_job("stories", [{"id": "7", "folder": "a"}])
        days = [time.strftime("%Y-%m-%d", time.localtime(t))
                for t in (NOW - DAY + 60, NOW)]
        self.assertEqual(self.files(), sorted([
            f"a/hikayeler/{days[0]}/101.jpg", f"a/hikayeler/{days[1]}/102.mp4"]))
        self.assertEqual([f["kind"] for f in self.of(events, "file")],
                         ["story", "story"])

    def test_missing_person_is_skipped_others_continue(self):
        self.feed["5"] = exception.NotFoundError("user")
        self.feed["7"] = [post("ONE", NOW)]
        events = self.run_job("posts", [
            {"id": "5", "folder": "x", "since": 0},
            {"id": "7", "folder": "a", "since": 0}])
        self.assertEqual([m["person"] for m in self.of(events, "missing")],
                         ["5"])
        self.assertEqual(len(self.of(events, "file")), 1)
        self.assertTrue(self.of(events, "done"))

    def test_every_block_stops_the_whole_run(self):
        class Response:
            reason, url = "", driver.ROOT

            def __init__(self, status, text=""):
                self.status_code, self.text = status, text

        http_error = lambda *a: exception.HttpError("", Response(*a))  # noqa
        cases = {
            "login": [
                exception.AbortExtraction("HTTP redirect to login page (x)"),
                http_error(401), http_error(400, '{"message":"login_required"}')],
            "challenge": [
                exception.AbortExtraction("HTTP redirect to challenge page"),
                http_error(400, '{"message":"checkpoint_required"}')],
            "limit": [
                http_error(429), http_error(400, '{"feedback_required":1}'),
                http_error(403, "Please wait a few minutes")],
            "blocked": [
                http_error(403),
                exception.AbortExtraction("HTTP redirect to home page")],
            "network": [http_error(502), exception.HttpError("offline")],
            "engine": [
                exception.AbortExtraction("Failed to load API data"),
                KeyError("xdt_api")],
        }
        self.feed["7"] = [post("ONE", NOW)]
        for reason, errors in cases.items():
            for error in errors:
                with self.subTest(reason=reason, error=str(error)):
                    self.feed["5"], self.calls = error, []
                    events = self.run_job("posts", [
                        {"id": "5", "folder": "x", "since": 0},
                        {"id": "7", "folder": "a", "since": 0}])
                    self.assertEqual(
                        [s["reason"] for s in self.of(events, "stop")],
                        [reason])
                    self.assertNotIn("7", self.calls)
                    self.assertFalse(self.of(events, "done"))

    def test_listings(self):
        api = instagram.InstagramAPI
        asked = []
        api._pagination_following = lambda _, path, params: (
            asked.append((path, params)) or iter([
                {"pk": 11, "username": "can", "full_name": "Can",
                 "is_private": True, "secret": 1}]))
        api.reels_tray = lambda _: [
            {"id": "11", "latest_reel_media": NOW,
             "user": {"pk": "11", "username": "can"}}]
        user = self.of(self.run_job("following", me="1"), "user")[0]["user"]
        self.assertEqual(user, {"id": "11", "username": "can",
                                "full_name": "Can", "is_private": True})
        self.assertEqual(asked, [("/v1/friendships/1/following/", {
            "count": 12, "order": "date_followed_latest"})])
        tray = self.of(self.run_job("tray"), "tray")[0]
        self.assertEqual((tray["person"], tray["latest"]), ("11", NOW))
        info = self.of(self.run_job("info", [{"id": "9"}]), "user")[0]["user"]
        self.assertEqual((info["id"], info["is_business"]), ("9", True))


if __name__ == "__main__":
    unittest.main()
