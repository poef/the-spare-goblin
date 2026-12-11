# Reader website

Source for the reading site. Build it with:

    python3 site/build.py

This writes a static site to `www/` (`index.html`, `reader.css`, `reader.js`). It needs no packages and no server. Open `www/index.html` directly, or upload the contents of `www/` to any web host.

- `episodes/NN-*.md` are picked up automatically in filename order. Each one's `# Title` and `*The Spare Goblin · Episode N*` line become the chapter heading.
- `introduction.md` is the text on the title page.
- `cover.svg` is the title-page drawing. It's inlined, so its colours follow the reader's theme.
- `template.html`, `reader.css` and `reader.js` are the page, its look and its behaviour.

Rebuild after adding or editing an episode.

## The Ghost site

The public site runs on Ghost. `ghost_sync.py` sends the episodes, `introduction.md` and `about.md` to it, with release dates from `schedule.toml`. A GitHub Action runs it on every push to main. See [ghost/README.md](../ghost/README.md) for setup.

    python3 site/ghost_sync.py --schedule     # when each episode goes public
