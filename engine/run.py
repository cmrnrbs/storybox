"""StoryBox motor sürücüsü: gallery-dl'i kütüphane olarak çalıştırır.

Kullanım: python -I run.py <paket-klasörü> [güncel-motor-klasörü]
İş tanımı stdin'den tek bir JSON olarak okunur, olaylar stdout'a satır satır
JSON olarak yazılır. Oturum çerezleri yalnızca stdin'den gelir, diske yazılmaz.

Giriş, doğrulama, kısıtlama veya biçim hatasında kalan kişilere geçilmez:
sürücü "stop" olayı yazıp durur.
"""
import json
import logging
import sys
import time

ROOT = "https://www.instagram.com"
USER_FIELDS = (
    "username", "full_name", "is_private", "is_verified", "is_business",
    "account_type", "category", "profile_pic_url", "follower_count",
    "latest_reel_media", "media_count",
)


def emit(event, /, **data):
    sys.stdout.write(json.dumps({"t": event, **data}, default=str) + "\n")
    sys.stdout.flush()


def configure(job):
    from gallery_dl import config
    ig = ("extractor", "instagram")
    config.clear()
    config.set(("cache",), "file", job["cache"])
    config.set(("output",), "mode", "null")
    config.set(ig, "cookies", job["cookies"])
    config.set(ig, "cookies-update", False)
    config.set(ig, "user-cache", "disk:604800")
    if job.get("user_agent"):
        # Oturumun açıldığı pencereyle aynı kimlik.
        config.set(ig, "user-agent", job["user_agent"])
    # Sesli hazır MP4; fotoğraftan üretilmiş hikâye "videoları" fotoğraf kalsın.
    config.set(ig, "videos", "merged")
    config.set(ig, "static-videos", False)
    # Kısıtlama yanıtında bekleyip yeniden denemek yok.
    config.set(ig, "sleep-429", 0)
    config.set(ig, "retries", 2)
    # Hikâyenin her parçası kendi tarihinin klasörüne gitsin.
    config.set(ig, "split", True)
    if job.get("root"):
        config.set(ig, "base-directory", job["root"])
    if job.get("archive"):
        config.set(ig, "archive", job["archive"])
        # Ortak paylaşımlar, seçilmiş her kişinin arşivinde bulunsun.
        config.set(ig, "archive-format", "{user[id]}/{media_id}")
        # Uygulamaya bildirildikten sonra işaretle.
        config.set(ig, "archive-event", ["after", "skip"])
    return config


def reason_for(exc):
    """Hatayı uygulamanın anladığı bir nedene çevirir."""
    from gallery_dl import exception as ex
    text = str(exc).lower()
    if isinstance(exc, ex.NotFoundError):
        return "missing"
    if "redirect to login" in text or isinstance(exc, (
            ex.AuthenticationError, ex.AuthorizationError)):
        return "login"
    if isinstance(exc, ex.ChallengeError) or "redirect to challenge" in text:
        return "challenge"
    if isinstance(exc, ex.HttpError):
        body = ""
        if exc.response is not None:
            try:
                body = exc.response.text[:4000].lower()
            except Exception:
                pass
        if "checkpoint_required" in body or "challenge_required" in body:
            return "challenge"
        if "login_required" in body or exc.status == 401:
            return "login"
        if exc.status == 429 or "feedback_required" in body or \
                "wait a few minutes" in body:
            return "limit"
        if exc.status == 0 or exc.status >= 500:
            return "network"
        return "blocked"
    if "redirect to" in text:
        return "blocked"
    if isinstance(exc, OSError) and not isinstance(exc, ValueError):
        return "disk"
    return "engine"


class Stop(Exception):
    def __init__(self, reason, exc):
        Exception.__init__(self, f"{exc.__class__.__name__}: {exc}")
        self.reason = reason


def check(exc, person=None):
    """Kişiye özel hatayı bildirir, geri kalan her hatada işi durdurur."""
    reason = reason_for(exc)
    if reason != "missing":
        raise Stop(reason, exc) from exc
    emit("missing", person=person, message=str(exc))


def user_of(data):
    user = {key: data[key] for key in USER_FIELDS if key in data}
    user["id"] = str(data.get("id") or data.get("pk"))
    return user


def timestamp(value):
    from gallery_dl import dt
    try:
        return int(dt.to_ts(value))
    except Exception:
        return None


def follow_pages(extr, start, limit, turned):
    """Her sayfa bitince turned(başı, sonrakinin başı) çağırır; sınırda durur."""
    from gallery_dl import exception
    state = {"start": start, "left": limit}

    def update(cursor):
        # Yeni sayfa istenmeden hemen önce, öncekinin dosyaları inmişken gelir.
        turned(state["start"], cursor)
        state["start"] = cursor
        state["left"] -= 1
        if state["left"] <= 0:
            raise exception.StopExtraction()
        return cursor

    extr._update_cursor = update
    return state


def make_job(url, person, kind, picks=None):
    """picks: yalnızca bu paylaşımlar ({kod: tarih}); bulunan sözlükten çıkar."""
    from gallery_dl import exception
    from gallery_dl.job import DownloadJob
    import collections

    class ArchiveJob(DownloadJob):
        caught = None

        def __init__(self, url):
            DownloadJob.__init__(self, url)
            self.failed = []

        def _init(self):
            DownloadJob._init(self)
            if kind == "post":
                self.pred_post = self.wanted

        def wanted(self, _, post):
            if picks is not None:
                if not self.picked(post):
                    return False
                emit("post", person=person["id"], post=post["post_shortcode"],
                     count=post["count"])
                return True
            since = person.get("since") or 0
            if (timestamp(post["date"]) or 0) < since:
                # Sabitlenmiş eski gönderiler listenin başında durur.
                if post.get("pinned"):
                    return False
                raise exception.StopExtraction()
            emit("post", person=person["id"], post=post["post_shortcode"],
                 count=post["count"])
            return True

        def picked(self, post):
            if picks.pop(post["post_shortcode"], None) is not None:
                return True
            # Akış tarihe göre iner: kalanların hepsinden eskiyse yoklar.
            if not picks or not post.get("pinned") and (
                    timestamp(post["date"]) or 0) < min(picks.values()):
                raise exception.StopExtraction()
            return False

        def initialize(self, kwdict=None):
            DownloadJob.initialize(self, kwdict)
            if picks is not None and self.archive is not None:
                # Klasörden silinmiş paylaşımı kullanıcı yeniden istedi.
                self.archive.check = lambda _: False
            if not self.hooks:
                self.hooks = collections.defaultdict(list)
            self.hooks["after"].append(self.report)
            self.hooks["skip"].append(self.report_existing)
            self.hooks["error"].append(self.report_failure)

        def dispatch(self, messages):
            try:
                return DownloadJob.dispatch(self, messages)
            except exception.StopExtraction:
                raise
            except Exception as exc:
                self.caught = exc
                raise

        def report(self, pathfmt, fresh=True):
            kw = pathfmt.kwdict
            emit("file", person=person["id"], kind=kind, fresh=fresh,
                 post=str(kw["post_shortcode"] if kind == "post"
                          else kw["media_id"]),
                 media=str(kw["media_id"]), num=kw["num"], count=kw["count"],
                 path=pathfmt.path, date=timestamp(kw["date"]),
                 video=bool(kw.get("video_url")),
                 poster=kw.get("display_url") if kw.get("video_url") else None,
                 width=kw.get("width"),
                 height=kw.get("height"), caption=kw.get("description") or "",
                 author=kw.get("username"), url=kw.get("post_url"))

        def report_existing(self, pathfmt):
            # Önceki bildirim kaçmış olabilir; uygulama kaydını tamamlar.
            import os
            if pathfmt.path and os.path.exists(pathfmt.path):
                self.report(pathfmt, fresh=False)

        def report_failure(self, pathfmt):
            self.failed.append({
                "post": pathfmt.kwdict.get("post_shortcode"),
                "date": timestamp(pathfmt.kwdict.get("date")) or 0})
            emit("failed", person=person["id"],
                 media=str(pathfmt.kwdict.get("media_id")))

    return ArchiveJob(url)


def post_folder(config, person):
    ig = ("extractor", "instagram")
    config.set(ig, "directory", [
        person["folder"], "paylasimlar",
        "{date:Olocal/%Y-%m-%d}_{post_shortcode}"])
    config.set(ig, "filename", "{num}.{extension}")
    return f"{ROOT}/id:{person['id']}/posts"


def older(config, job):
    """Eski paylaşımlar: seçilenler ya da kaldığı yerden sırayla hepsi."""
    from gallery_dl import exception
    for person in job["people"]:
        start = person.get("cursor")
        config.set(("extractor", "instagram"), "cursor", start or True)
        chosen = person.get("posts")
        picks = None if chosen is None else {
            p["post"]: p.get("date") or 0 for p in chosen}
        task = make_job(post_folder(config, person), person, "post", picks)

        def turned(start, cursor):
            if picks is None:
                emit("page", person=person["id"], start=start, next=cursor,
                     failed=task.failed)
                task.failed = []
            elif not picks:
                # Seçilenler bitti, sıradaki sayfayı istemeye gerek yok.
                raise exception.StopExtraction()

        state = follow_pages(task.extractor, start, job["pages"], turned)
        task.run()
        if task.caught is not None:
            check(task.caught, person["id"])
        elif picks is not None:
            failed = {f["post"] for f in task.failed}
            emit("picked", person=person["id"], failed=sorted(failed),
                 gone=sorted(picks), got=[
                     p["post"] for p in chosen
                     if p["post"] not in picks and p["post"] not in failed])
        elif state["left"] > 0:
            emit("page", person=person["id"], start=state["start"], next=None,
                 failed=task.failed)


def preview_of(item):
    """Seçim penceresine yetecek en küçük görsel."""
    try:
        images = item["image_versions2"]["candidates"]
        fit = [i for i in images if (i.get("width") or 0) >= 400]
        return min(fit, key=lambda i: i["width"])["url"] if fit \
            else images[0]["url"]
    except (KeyError, IndexError, TypeError):
        return None


def browse(config, job):
    """Kişinin paylaşımlarını dosya indirmeden, sayfa sayfa listeler."""
    from gallery_dl import exception, extractor
    person = job["people"][0]
    start = person.get("cursor")
    config.set(("extractor", "instagram"), "cursor", start or True)
    extr = extractor.find(f"{ROOT}/id:{person['id']}/posts")
    extr.initialize()

    def turned(start, cursor):
        emit("page", person=person["id"], start=start, next=cursor, failed=[])

    try:
        emit("user", user=user_of(extr.api.user(extr.item)))
        if not job["pages"]:
            return
        state = follow_pages(extr, start, job["pages"], turned)
        for post in extr.api.user_feed(extr.item):
            items = post.get("carousel_media") or [post]
            emit("older", person=person["id"], page=state["start"],
                 post=post["code"], media=str(post["pk"]),
                 date=post.get("taken_at") or 0, count=len(items),
                 video=bool(items[0].get("video_versions")),
                 pinned=bool(post.get("timeline_pinned_user_ids")),
                 caption=(post.get("caption") or {}).get("text") or "",
                 url=f"{ROOT}/p/{post['code']}/", preview=preview_of(items[0]))
        turned(state["start"], None)
    except exception.StopExtraction:
        pass
    except Exception as exc:
        check(exc, person["id"])


def download(config, job, kind):
    ig = ("extractor", "instagram")
    for person in job["people"]:
        emit("begin", person=person["id"], kind=kind)
        if kind == "story":
            url = f"{ROOT}/stories/id:{person['id']}/"
            config.set(ig, "directory", [
                person["folder"], "hikayeler", "{date:Olocal/%Y-%m-%d}"])
            config.set(ig, "filename", "{media_id}.{extension}")
        else:
            url = post_folder(config, person)
        task = make_job(url, person, kind)
        task.run()
        if task.caught is not None:
            check(task.caught, person["id"])
        emit("end", person=person["id"], kind=kind,
             complete=task.caught is None and not task.failed)


def following(api, user_id):
    """Takip listesi, en son takip edilen önde. Instagram tarihin kendisini vermiyor."""
    return api._pagination_following(
        f"/v1/friendships/{user_id}/following/",
        {"count": 12, "order": "date_followed_latest"})


def listing(job):
    """Dosya indirmeyen işler: takip listesi, profil bilgisi, hikâye tepsisi."""
    from gallery_dl import extractor
    from gallery_dl.extractor.instagram import InstagramAPI
    mode = job["mode"]
    if mode == "following":
        InstagramAPI.user_following = following
        for _, _, user in extractor.find(f"{ROOT}/id:{job['me']}/following"):
            emit("user", user=user_of(user))
    elif mode == "tray":
        for _, _, reel in extractor.find(f"{ROOT}/stories/me/"):
            user = reel.get("user") or {}
            emit("tray", person=str(user.get("id") or user.get("pk") or
                                    reel["id"]),
                 latest=reel.get("latest_reel_media"))
    elif mode == "info":
        for person in job["people"]:
            try:
                for _, _, user in extractor.find(
                        f"{ROOT}/id:{person['id']}/info"):
                    emit("user", user=user_of(user))
            except Exception as exc:
                check(exc, person["id"])


def run(job):
    from gallery_dl.extractor.common import Extractor
    config = configure(job)
    # Bir önceki süreçle aradaki bekleme de korunsun.
    Extractor.request_timestamp = job.get("last_request") or 0.0
    try:
        if job["mode"] in ("stories", "posts"):
            download(config, job, "story" if job["mode"] == "stories"
                     else "post")
        elif job["mode"] == "older":
            older(config, job)
        elif job["mode"] == "browse":
            browse(config, job)
        else:
            listing(job)
    except Stop as exc:
        emit("stop", reason=exc.reason, message=str(exc))
    except Exception as exc:
        emit("stop", reason=reason_for(exc),
             message=f"{exc.__class__.__name__}: {exc}")
    else:
        emit("done")
    finally:
        emit("clock", last_request=Extractor.request_timestamp)


def selfcheck():
    """Sürücünün dayandığı her parça bu motor sürümünde var mı?"""
    from gallery_dl import config, dt, exception, extractor, job, version
    from gallery_dl.extractor.common import Extractor
    from gallery_dl.extractor.instagram import (
        InstagramAPI, InstagramExtractor)
    for owner, names in (
            (config, ("clear", "set")), (dt, ("to_ts",)),
            (exception, ("StopExtraction", "NotFoundError", "HttpError",
                         "ChallengeError", "AuthenticationError",
                         "AuthorizationError")),
            (Extractor, ("request_timestamp",)),
            (InstagramAPI, ("user_following", "_pagination_following",
                            "user", "user_feed")),
            (InstagramExtractor, ("_init_cursor", "_update_cursor")),
            (job.DownloadJob, ("_init", "initialize", "dispatch", "run"))):
        for name in names:
            getattr(owner, name)
    for path in ("id:1/following", "id:1/info", "id:1/posts", "stories/me/",
                 "stories/id:1/"):
        if extractor.find(f"{ROOT}/{path}").category != "instagram":
            raise LookupError(path)
    emit("version", version=version.__version__)


def main():
    # Uygulama içinden güncellenen motor, paketle gelenin önüne geçer.
    sys.path[:0] = [*sys.argv[2:3], sys.argv[1]]
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    logging.basicConfig(
        level=logging.WARNING, stream=sys.stderr,
        format="[%(name)s][%(levelname)s] %(message)s")
    job = json.loads(sys.stdin.readline())
    if job["mode"] == "version":
        selfcheck()
        return 0
    started = time.time()
    run(job)
    emit("exit", seconds=round(time.time() - started, 1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
