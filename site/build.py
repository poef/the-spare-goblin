#!/usr/bin/env python3
"""Build the reader website for The Spare Goblin.

Reads every episodes/NN-*.md file plus site/introduction.md and writes a
self-contained static site to www/ (index.html, reader.css, reader.js).

    python3 site/build.py

No third-party packages needed. The Markdown support is deliberately small:
headings, paragraphs, *emphasis*, **strong**, `code`, [links](url), bullet
lists, --- scene breaks and ```text fenced blocks for game logs.
"""

import html
import re
import shutil
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
OUT = ROOT / "www"
EPISODES = ROOT / "episodes"

BOOK_TITLE = "The Spare Goblin"


# --------------------------------------------------------------------------
# Typography
# --------------------------------------------------------------------------

def smart_quotes(text):
    """Curl straight quotes in prose. Text is already HTML-escaped."""
    text = text.replace("&#x27;", "'").replace("&quot;", '"')
    # Apostrophes inside or at the end of words: don't, Soup's, chums'
    text = re.sub(r"(?<=\w)'", "’", text)
    # Opening single quote after whitespace / start / opening punctuation
    text = re.sub(r"(^|[\s(\[“—-])'", r"\1‘", text)
    text = text.replace("'", "’")
    text = re.sub(r'(^|[\s(\[‘—-])"', r"\1“", text)
    text = text.replace('"', "”")
    return text


def inline(text):
    """Convert inline Markdown in one paragraph to HTML."""
    codes = []

    def stash_code(m):
        codes.append("<code>" + html.escape(m.group(1), quote=False) + "</code>")
        return f"\x00{len(codes) - 1}\x00"

    text = re.sub(r"`([^`]+)`", stash_code, text)
    text = html.escape(text, quote=False)
    text = smart_quotes(text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<em>\1</em>", text)
    text = re.sub(r"(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])", r"<em>\1</em>", text)

    def link(m):
        href = m.group(2)
        # Links between episode files become in-book links.
        ep = re.match(r"(?:\.\./)?(?:episodes/)?(\d\d)-[\w-]+\.md$", href)
        if ep:
            href = f"#episode-{ep.group(1)}"
        return f'<a href="{html.escape(href)}">{m.group(1)}</a>'

    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, text)
    text = re.sub(r"\x00(\d+)\x00", lambda m: codes[int(m.group(1))], text)
    return text


def render_log(lines):
    """A game-log block. Each line keeps its own element so it wraps cleanly."""
    out = []
    for line in lines:
        cls = "ln"
        if line.startswith("> "):
            cls += " cmd"
        elif not line.strip():
            cls += " gap"
        out.append(f'<span class="{cls}">{html.escape(line, quote=False) or "&#8203;"}</span>')
    keep = " keep" if len(lines) <= 6 else ""
    return f'<pre class="log{keep}">' + "".join(out) + "</pre>"


def markdown(src, heading_offset=1):
    """Very small Markdown-to-HTML converter, enough for the episodes."""
    lines = src.replace("\r\n", "\n").split("\n")
    blocks = []
    i = 0
    para = []

    def flush():
        if para:
            blocks.append("<p>" + inline(" ".join(s.strip() for s in para)) + "</p>")
            para.clear()

    while i < len(lines):
        line = lines[i]
        if line.startswith("```"):
            flush()
            i += 1
            body = []
            while i < len(lines) and not lines[i].startswith("```"):
                body.append(lines[i])
                i += 1
            blocks.append(render_log(body))
        elif not line.strip():
            flush()
        elif m := re.match(r"(#{1,6})\s+(.*)", line):
            flush()
            level = min(6, len(m.group(1)) + heading_offset)
            blocks.append(f"<h{level}>{inline(m.group(2))}</h{level}>")
        elif re.match(r"^\s*(-{3,}|\*{3,})\s*$", line):
            flush()
            blocks.append('<hr class="break">')
        elif re.match(r"^\s*[-*]\s+", line):
            flush()
            items = []
            while i < len(lines) and re.match(r"^\s*[-*]\s+", lines[i]):
                item = [re.sub(r"^\s*[-*]\s+", "", lines[i])]
                i += 1
                while i < len(lines) and lines[i].startswith("  ") and lines[i].strip():
                    item.append(lines[i].strip())
                    i += 1
                items.append("<li>" + inline(" ".join(item)) + "</li>")
            blocks.append("<ul>" + "".join(items) + "</ul>")
            continue
        else:
            para.append(line)
        i += 1
    flush()
    return "\n".join(blocks)


# --------------------------------------------------------------------------
# Episodes
# --------------------------------------------------------------------------

def load_episode(path):
    text = path.read_text(encoding="utf-8")
    num = path.name[:2]
    title_m = re.search(r"^#\s+(.+)$", text, re.M)
    title = title_m.group(1).strip() if title_m else path.stem
    text = text[title_m.end():] if title_m else text
    # The italic byline under the title: *The Spare Goblin · Episode One*
    label = f"Episode {int(num)}"
    label_m = re.match(r"\s*\*[^*]*·\s*([^*]+)\*\s*\n", text)
    if label_m:
        label = label_m.group(1).strip()
        text = text[label_m.end():]
    words = len(re.findall(r"[\w’']+", text))
    return {
        "id": f"episode-{num}",
        "num": int(num),
        "title": title,
        "label": label,
        "body": markdown(text.strip(), heading_offset=1),
        "minutes": max(1, round(words / 220)),
    }


def chapter_section(ep, prev, nxt):
    t = html.escape(ep["title"])
    nav = ['<nav class="chapter-end" aria-label="Episode navigation">']
    if nxt:
        nav.append(
            f'<a class="next" href="#{nxt["id"]}" rel="next">'
            f'<span class="small">Next · {html.escape(nxt["label"])}</span>'
            f'<span class="t">{html.escape(nxt["title"])}</span></a>'
        )
    else:
        nav.append('<p class="fin"><span aria-hidden="true">❦</span><br>To be continued.</p>')
    nav.append("</nav>")
    return (
        f'<section class="chapter" id="{ep["id"]}" data-title="{t}" '
        f'data-label="{html.escape(ep["label"])}" aria-labelledby="{ep["id"]}-h">\n'
        f'<header class="chapter-head"><p class="chapter-label">{html.escape(ep["label"])}</p>'
        f'<h2 id="{ep["id"]}-h">{t}</h2></header>\n'
        f'<div class="chapter-body">\n{ep["body"]}\n</div>\n'
        + "".join(nav)
        + "\n</section>"
    )


def contents_list(eps, cls):
    items = [
        f'<li><a href="#{e["id"]}" data-target="{e["id"]}">'
        f'<span class="num">{e["num"]}</span>'
        f'<span class="t">{html.escape(e["title"])}</span>'
        f'<span class="mins">{e["minutes"]} min</span></a></li>'
        for e in eps
    ]
    return f'<ol class="{cls}">' + "".join(items) + "</ol>"


def main():
    eps = [load_episode(p) for p in sorted(EPISODES.glob("[0-9][0-9]-*.md"))]
    sections = []
    for i, ep in enumerate(eps):
        prev = eps[i - 1] if i else None
        nxt = eps[i + 1] if i + 1 < len(eps) else None
        sections.append(chapter_section(ep, prev, nxt))

    intro_html = markdown((SITE / "introduction.md").read_text(encoding="utf-8"), heading_offset=1)
    cover = (SITE / "cover.svg").read_text(encoding="utf-8")

    page = (SITE / "template.html").read_text(encoding="utf-8")
    replacements = {
        "{{BOOK_TITLE}}": BOOK_TITLE,
        "{{COVER}}": cover,
        "{{INTRO}}": intro_html,
        "{{INTRO_CONTENTS}}": contents_list(eps, "contents"),
        "{{TOC}}": contents_list(eps, "toc-list"),
        "{{CHAPTERS}}": "\n\n".join(sections),
        "{{FIRST_ID}}": eps[0]["id"] if eps else "introduction",
        "{{EPISODE_COUNT}}": str(len(eps)),
        "{{BUILD_DATE}}": date.today().isoformat(),
    }
    for k, v in replacements.items():
        page = page.replace(k, v)

    OUT.mkdir(exist_ok=True)
    (OUT / "index.html").write_text(page, encoding="utf-8")
    for name in ("reader.css", "reader.js"):
        shutil.copy2(SITE / name, OUT / name)
    print(f"Built {OUT / 'index.html'} with {len(eps)} episodes.")


if __name__ == "__main__":
    main()
