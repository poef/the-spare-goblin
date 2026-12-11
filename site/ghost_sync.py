#!/usr/bin/env python3
"""Send the episodes and site pages in this repo to a Ghost site.

    GHOST_URL=https://example.org GHOST_ADMIN_API_KEY=id:secret python3 site/ghost_sync.py
    python3 site/ghost_sync.py --dry-run      # show what would change

Each episodes/NN-*.md becomes a Ghost post tagged "Episodes", at
/episodes/<slug>/. Its publish date comes from site/schedule.toml: a date in
the past publishes it now, a date in the future schedules it and Ghost
publishes it then. site/introduction.md and site/about.md become the pages
"introduction" (shown on the reader's title page) and "about".

The repo is the source of the text: running this again updates the title,
label and text in Ghost. It never deletes anything, never changes the date of
an episode that is already public, and never emails a newsletter.

Needs Python 3.11 or later and nothing outside the standard library. The
Markdown conversion is the one in site/build.py, so episodes look the same
everywhere.
"""

import argparse
import base64
import hashlib
import hmac
import importlib.util
import json
import os
import re
import sys
import time
import tomllib
import uuid
import zipfile
from io import BytesIO
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
EPISODES = ROOT / "episodes"
EPISODE_TAG = {"name": "Episodes", "slug": "episodes"}

_spec = importlib.util.spec_from_file_location("spare_goblin_build", SITE / "build.py")
build = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(build)


# --------------------------------------------------------------------------
# Schedule
# --------------------------------------------------------------------------

def release_dates(schedule, numbers):
    """Map episode number ("01") to its release time (aware datetime), or None to hold."""
    tz = ZoneInfo(schedule.get("timezone", "Europe/Amsterdam"))
    launch = schedule["launch"]
    if not isinstance(launch, datetime):
        raise SystemExit("schedule.toml: launch must be a date and time, like 2027-01-07T20:00:00")
    launch = launch.replace(tzinfo=tz)
    first_weekly = int(schedule.get("launch_episodes", 1))
    fixed = schedule.get("dates", {})
    hold = set(schedule.get("hold", []))
    out = {}
    for num in numbers:
        if num in hold:
            out[num] = None
        elif num in fixed:
            out[num] = fixed[num].replace(tzinfo=tz)
        elif int(num) <= first_weekly:
            # A minute apart, so Ghost keeps them in order (previous and
            # next links sort by publish time).
            out[num] = launch + timedelta(minutes=int(num) - 1)
        else:
            # Weekly from the launch date, in local time so 20:00 stays 20:00
            # across the change to and from summer time.
            local = launch.replace(tzinfo=None) + timedelta(weeks=int(num) - first_weekly)
            out[num] = local.replace(tzinfo=tz)
    return out


# --------------------------------------------------------------------------
# Content
# --------------------------------------------------------------------------

def episode_slug(path):
    return re.sub(r"^\d\d-", "", path.stem)


def ghost_html(markdown_html, slugs):
    """Adapt build.py's HTML for Ghost.

    Game logs go in as HTML cards, so Ghost keeps their markup exactly. Links
    between episodes point at the episodes' own pages."""
    html = re.sub(
        r'(<pre class="log[^"]*">.*?</pre>)',
        r"<!--kg-card-begin: html-->\1<!--kg-card-end: html-->",
        markdown_html,
        flags=re.S,
    )
    html = re.sub(
        r'href="#episode-(\d\d)"',
        lambda m: f'href="/episodes/{slugs[m.group(1)]}/"' if m.group(1) in slugs else m.group(0),
        html,
    )
    return html


def load_episodes():
    paths = sorted(EPISODES.glob("[0-9][0-9]-*.md"))
    slugs = {p.name[:2]: episode_slug(p) for p in paths}
    episodes = []
    for p in paths:
        ep = build.load_episode(p)
        episodes.append({
            "num": p.name[:2],
            "slug": slugs[p.name[:2]],
            "title": ep["title"],
            "label": ep["label"],
            "html": ghost_html(ep["body"], slugs),
        })
    return episodes


def load_page(name, slug, title):
    path = SITE / name
    if not path.exists():
        return None
    text = path.read_text(encoding="utf-8")
    m = re.match(r"#\s+(.+)\n", text)
    if m:
        title, text = m.group(1).strip(), text[m.end():]
    return {"slug": slug, "title": title, "html": ghost_html(build.markdown(text.strip(), heading_offset=1), {})}


# --------------------------------------------------------------------------
# Ghost Admin API
# --------------------------------------------------------------------------

class Ghost:
    def __init__(self, url, key):
        self.base = url.rstrip("/") + "/ghost/api/admin/"
        try:
            self.key_id, secret = key.split(":")
            self.secret = bytes.fromhex(secret)
        except ValueError:
            raise SystemExit("GHOST_ADMIN_API_KEY should look like <id>:<secret>, from a custom integration in Ghost admin")

    def token(self):
        def b64(data):
            return base64.urlsafe_b64encode(data).rstrip(b"=").decode()
        now = int(time.time())
        header = b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": self.key_id}).encode())
        payload = b64(json.dumps({"iat": now, "exp": now + 300, "aud": "/admin/"}).encode())
        sig = hmac.new(self.secret, f"{header}.{payload}".encode(), hashlib.sha256).digest()
        return f"{header}.{payload}.{b64(sig)}"

    def call(self, method, path, body=None, params=None, files=None):
        url = self.base + path
        if params:
            url += "?" + urllib.parse.urlencode(params)
        content_type = "application/json"
        data = json.dumps(body).encode() if body else None
        if files:
            boundary = uuid.uuid4().hex
            content_type = f"multipart/form-data; boundary={boundary}"
            data = b""
            for field, (filename, blob, mime) in files.items():
                data += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{filename}\"\r\n"
                         f"Content-Type: {mime}\r\n\r\n").encode() + blob + b"\r\n"
            data += f"--{boundary}--\r\n".encode()
        req = urllib.request.Request(url, method=method, data=data)
        req.add_header("Authorization", f"Ghost {self.token()}")
        req.add_header("Accept-Version", "v6.0")
        req.add_header("Content-Type", content_type)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            raise SystemExit(f"Ghost said {e.code} for {method} {path}: {e.read().decode(errors='replace')[:500]}")

    def find(self, kind, slug):
        res = self.call("GET", f"{kind}/slug/{slug}/", params={"formats": "html"})
        return res[kind][0] if res else None


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def source_marker(html):
    """Ghost rewrites HTML on the way in, so its copy can't be compared with
    the source. Each sync leaves a hash of the source in the post's footer
    code injection instead, and only sends the text again when it changes."""
    return f"<!-- synced from the repo: source {hashlib.sha256(html.encode()).hexdigest()[:16]} -->"


def sync_episode(ghost, ep, when, now, dry):
    existing = ghost.find("posts", ep["slug"])
    marker = source_marker(ep["html"])
    fields = {
        "title": ep["title"],
        "custom_excerpt": ep["label"],
        "html": ep["html"],
        "codeinjection_foot": marker,
        "tags": [EPISODE_TAG],
    }
    if when is None:
        status, published_at = "draft", None
    elif when <= now:
        status, published_at = "published", iso(when)
    else:
        status, published_at = "scheduled", iso(when)

    if existing is None:
        post = {**fields, "slug": ep["slug"], "status": status}
        if published_at:
            post["published_at"] = published_at
        print(f"  create  {ep['num']} {ep['title']}: {status}" + (f" {published_at}" if published_at else ""))
        if not dry:
            ghost.call("POST", "posts/", {"posts": [post]}, {"source": "html"})
        return

    post = {"updated_at": existing["updated_at"]}
    changes = []
    for key in ("title", "custom_excerpt"):
        if existing.get(key) != fields[key]:
            post[key] = fields[key]
            changes.append(key)
    if existing.get("codeinjection_foot") != marker:
        post["html"] = ep["html"]
        post["codeinjection_foot"] = marker
        changes.append("text")
    if not any(t["slug"] == EPISODE_TAG["slug"] for t in existing.get("tags", [])):
        post["tags"] = [EPISODE_TAG]
        changes.append("tag")
    if existing["status"] != "published":
        # Not public yet, so the schedule still decides.
        if existing["status"] != status:
            post["status"] = status
            changes.append(status)
        if published_at and existing.get("published_at") != published_at:
            post["published_at"] = published_at
            changes.append(f"date {published_at}")
    if not changes:
        print(f"  same    {ep['num']} {ep['title']}")
        return
    print(f"  update  {ep['num']} {ep['title']}: {', '.join(changes)}")
    if not dry:
        ghost.call("PUT", f"posts/{existing['id']}/", {"posts": [post]}, {"source": "html"})


def sync_page(ghost, page, dry):
    existing = ghost.find("pages", page["slug"])
    marker = source_marker(page["html"])
    fields = {"title": page["title"], "html": page["html"], "codeinjection_foot": marker}
    if existing is None:
        print(f"  create  page {page['slug']}")
        if not dry:
            ghost.call("POST", "pages/", {"pages": [{**fields, "slug": page["slug"], "status": "published"}]}, {"source": "html"})
        return
    if existing.get("title") == page["title"] and existing.get("codeinjection_foot") == marker:
        print(f"  same    page {page['slug']}")
        return
    print(f"  update  page {page['slug']}")
    if not dry:
        ghost.call("PUT", f"pages/{existing['id']}/",
                   {"pages": [{**fields, "updated_at": existing["updated_at"]}]},
                   {"source": "html"})


def theme_zip():
    """The ghost-theme folder as a zip, the way Ghost wants a theme upload."""
    folder = ROOT / "ghost-theme"
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(folder.rglob("*")):
            if path.is_file() and "node_modules" not in path.parts:
                z.write(path, Path("spare-goblin") / path.relative_to(folder))
    return buf.getvalue()


def upload_theme(ghost, dry):
    blob = theme_zip()
    print(f"Theme: upload spare-goblin.zip ({len(blob) // 1024} KB) and activate" + (" (dry run)" if dry else ""))
    if dry:
        return
    ghost.call("POST", "themes/upload/", files={"file": ("spare-goblin.zip", blob, "application/zip")})
    ghost.call("PUT", "themes/spare-goblin/activate/")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="show what would change without changing anything")
    ap.add_argument("--schedule", action="store_true", help="only print the release schedule; needs no Ghost")
    ap.add_argument("--theme", action="store_true", help="also upload and activate the theme in ghost-theme/")
    args = ap.parse_args()

    schedule = tomllib.loads((SITE / "schedule.toml").read_text(encoding="utf-8"))
    episodes = load_episodes()
    dates = release_dates(schedule, [e["num"] for e in episodes])

    if args.schedule:
        for e in episodes:
            when = dates[e["num"]]
            print(f"{e['num']}  {when.strftime('%a %d %b %Y %H:%M %Z') if when else 'held back':<28}  {e['title']}")
        return

    url = os.environ.get("GHOST_URL")
    key = os.environ.get("GHOST_ADMIN_API_KEY")
    if not url or not key:
        raise SystemExit("Set GHOST_URL and GHOST_ADMIN_API_KEY (from Ghost admin: Settings > Integrations > custom integration).")
    ghost = Ghost(url, key)
    now = datetime.now(timezone.utc)

    if args.theme:
        upload_theme(ghost, args.dry_run)
    print("Pages" + (" (dry run)" if args.dry_run else ""))
    for name, slug, title in (("introduction.md", "introduction", "Introduction"), ("about.md", "about", "About")):
        page = load_page(name, slug, title)
        if page:
            sync_page(ghost, page, args.dry_run)
    print("Episodes" + (" (dry run)" if args.dry_run else ""))
    for ep in episodes:
        sync_episode(ghost, ep, dates[ep["num"]], now, args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
