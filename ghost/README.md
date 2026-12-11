# Running the site on Ghost

The public site is a self-hosted [Ghost](https://ghost.org) 6. The episodes stay in this repo as Markdown, and a GitHub Action sends them to Ghost. Ghost publishes each one at its scheduled time.

| What | Where |
| --- | --- |
| Episode text | `episodes/NN-*.md` |
| Title page text | `site/introduction.md` → Ghost page `introduction` |
| About page | `site/about.md` → Ghost page `about` |
| Release dates | `site/schedule.toml` |
| Look and layout | `ghost-theme/`, uploaded as the theme `spare-goblin` |
| Addresses | `ghost/routes.yaml` |
| Sync script | `site/ghost_sync.py`, run by `.github/workflows/ghost-sync.yml` |

## One-time setup

1. **Install Ghost** on the company server with Ghost's [official Docker setup](https://docs.ghost.org/install/docker), on the site's own domain with HTTPS.
2. **Sign-in email.** Members sign in with an emailed link, so Ghost needs a working SMTP account in the `mail` section of its config. The company's own mail server is fine for this: these emails go out one at a time.
3. **Settings in Ghost admin:**
   - General: timezone **Europe/Amsterdam**.
   - Membership: let people sign up for free.
   - Newsletters: turn **newsletter sending off** for now. The first version has no newsletter.
   - Membership > Commenting: **all members**.
   - Labs > Routes: upload `ghost/routes.yaml`.
4. **Integration.** Settings > Integrations > Add custom integration, named "Repo sync". Copy its Admin API key.
5. **GitHub secrets.** In this repo's Settings > Secrets and variables > Actions, add `GHOST_URL` (like `https://example.org`, no trailing slash) and `GHOST_ADMIN_API_KEY`.
6. **Launch date.** Set `launch` in `site/schedule.toml` to the real launch evening, a Thursday.
7. **First sync.** Actions > Sync to Ghost > Run workflow, with "Only show what would change" ticked. Check the list, then run it again unticked. That uploads the theme, creates the two pages and schedules every episode.

## Week to week

- Add `episodes/15-something.md` and push. It's scheduled for the Thursday after the last one, at the same time.
- Fix a typo in any episode and push. The page updates. An episode that's already out keeps its date.
- See the schedule without touching Ghost: `python3 site/ghost_sync.py --schedule`.
- Ghost's admin shows what's scheduled under Posts > Scheduled. You can add a note above an episode there before it goes out. It stays until that episode's file changes in the repo, when the sync sends the repo's text again.

## Notes

- **Order on launch day.** The launch episodes are published a minute apart, so Ghost keeps them in order.
- **Game logs** go into Ghost as HTML cards, so their layout and colours survive. Edit them in the repo, not in Ghost's editor.
- **Scripts from a CDN.** By default Ghost loads its sign-up, comments and search scripts from `cdn.jsdelivr.net`. To serve them from your own server instead, copy them there and set `portal.url`, `comments.url` and `sodoSearch.url` (plus `sodoSearch.styles`) in Ghost's config.
- **The newsletter, later.** Self-hosted Ghost sends newsletters only through Mailgun. When it's time: create a Mailgun account in the EU region, verify a sending subdomain such as `mg.example.org`, and enter the key under Settings > Newsletters. Episodes then need the sync to schedule them with an email, which is a small change to `ghost_sync.py`.
- **Over 100 episodes.** The reader on the home page shows at most 100 episodes, which is Ghost's limit for one list. That's about two years away.

## Trying it locally

```sh
docker run -d --name ghost -p 2368:2368 -e NODE_ENV=development \
  -e url=http://localhost:2368 -e server__host=0.0.0.0 \
  -v "$PWD/ghost-theme:/var/lib/ghost/content/themes/spare-goblin" ghost:6-alpine
```

Open `http://localhost:2368/ghost/`, create an account, activate the Spare Goblin theme, upload the routes and add an integration as above. Then run the sync against it. To see episodes before their date, temporarily set `launch` in `site/schedule.toml` to a date in the past.

```sh
GHOST_URL=http://localhost:2368 GHOST_ADMIN_API_KEY=... python3 site/ghost_sync.py
```

`npx gscan ghost-theme` checks the theme the way Ghost does on upload.
