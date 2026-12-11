# Spare Goblin theme for Ghost

The reading site's look, as a Ghost 6 theme. See [ghost/README.md](../ghost/README.md) for how the site is set up.

- `home.hbs` is the book reader: the title page, then every published episode (posts tagged Episodes), one at a time, with the same pages, settings and keyboard shortcuts as `site/template.html`.
- `post.hbs` is an episode on its own page, at `/episodes/<slug>/`, with previous and next links and the members' comments.
- `page.hbs` is a plain page, such as About.
- `index.hbs` lists posts, for `/episodes/`, `/notes/` and tag pages.
- `assets/css/reader.css` and `assets/js/reader.js` start as copies of the ones in `site/`. The JavaScript differs in two places: links to an episode's page open it in the reader, and each episode's "next" link is added on load. The CSS adds the styles for the other pages at the end.

Theme settings in Ghost admin (Design > Theme): show an Ask Kit link, and the address of a separate forum. Both are off until there's something to link to.

Check the theme before uploading with `npx gscan .` in this folder.
