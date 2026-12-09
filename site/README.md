# Reader website

Source for the reading site. Build it with:

    python3 site/build.py

This writes a static site to `www/` (`index.html`, `reader.css`, `reader.js`). It needs no packages and no server. Open `www/index.html` directly, or upload the contents of `www/` to any web host.

- `episodes/NN-*.md` are picked up automatically in filename order. Each one's `# Title` and `*The Spare Goblin · Episode N*` line become the chapter heading.
- `introduction.md` is the text on the title page.
- `cover.svg` is the title-page drawing. It's inlined, so its colours follow the reader's theme.
- `template.html`, `reader.css` and `reader.js` are the page, its look and its behaviour.

Rebuild after adding or editing an episode.
