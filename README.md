# Major Dude Media — Movie Club

A movie club for people who want to watch more movies with friends.
Lives at **majordudemedia.com**.

- Everyone suggests one movie (TMDB search with posters).
- When the hat is full, the organizer draws one at random and texts or emails it to the group.
- The organizer sets a theme for the month.
- Everyone keeps a watchlist, and can browse friends' lists or suggest straight from their own.
- Organizer page at `/organizer` (passcode only). The homepage links to it with the small ✦ in the footer.

No build step and no npm packages: plain HTML/CSS/JS plus a few Vercel serverless functions.

## Folders

```
api/                 serverless functions (run on Vercel)
  _lib.js            shared helpers (database, passcode check) — not a route
  state.js           GET  /api/state      everything the homepage shows
  search.js          GET  /api/search?q=  TMDB movie search
  suggest.js         POST /api/suggest    add, swap or take back your suggestion
  watchlist.js       POST /api/watchlist  add or remove a watchlist movie
  admin.js           POST /api/admin      organizer actions (needs passcode)
public/              everything the browser loads
  index.html         homepage
  organizer.html     organizer page
  assets/            style.css, common.js, home.js, organizer.js
package.json
vercel.json
.env.example         the settings Vercel needs
```

## Setup (one time)

1. **Replace the repo contents.** Delete the old files in your GitHub repo and drop all of these in at the top level, then commit. Vercel redeploys on its own.
2. **Project settings.** In Vercel → your project → Settings → Build & Deployment: Framework Preset **Other**, Build Command empty, Output Directory **public**.
3. **Database.** Vercel → your project → **Storage** → Create / Connect → **Upstash for Redis** (free plan) → connect it to this project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
4. **Environment variables.** Vercel → Settings → Environment Variables, add:
   - `TMDB_API_KEY`: from themoviedb.org → Settings → API (the API Key or the Read Access Token both work). Reuse the one from the old site if you still have it.
   - `ADMIN_PASSCODE`: whatever you want the organizer passcode to be.
5. **Redeploy.** Deployments → ⋯ on the latest → Redeploy, so the new variables take effect.
6. **Domain.** majordudemedia.com should already point at this Vercel project. If not: Settings → Domains → add `majordudemedia.com`, then copy the DNS records Vercel shows into GoDaddy → DNS.

## Running a round

1. Go to `/organizer`, enter the passcode, set the month's theme and the member count.
2. Share majordudemedia.com with the group. Everyone types their name and puts a movie in the hat.
3. When everyone's in, hit **Draw a movie**, then **Text it** or **Email it**.
4. For the second movie of the month, draw again from what's left, or **Start a new round** to empty the hat.

Names work like a simple sign-in: whoever types the same name edits the same suggestion and watchlist. That's fine for a group of friends; it isn't meant to be secure.
