# our cool ass movie club

The look: a film society program sheet. Kodak yellow masthead, black ink on white, film titles in italic serif (Archivo + Instrument Serif from Google Fonts).

A movie club for people who want to watch more movies with friends.
Lives at **majordudemedia.com**.

- Each month it's one person's turn. They choose 1 to 3 movies (TMDB search with posters).
- Three ways to choose a month's movie. Random draw and recommendation months alternate on their own; the organizer can switch any month to picker's choice, and the alternation picks back up after.
  - **Random draw:** everyone's watchlists go into the hat. Each person gets an equal share, split across their list, so long watchlists don't drown out short ones. A movie on several watchlists collects a share from each person and is then multiplied by the number of lists it's on (2 lists: about 4x the chance, 3 lists: about 9x). The hat shows shared movies and everyone's odds. Anyone can hit "Draw a movie" once; the drawn movie comes off that watchlist. The organizer can put it back for a redraw.
  - **Recommendation month:** everyone recommends up to 3 movies they love (with a why), then picks one of someone else's to watch. Each person rates and quizzes their own movie, and a "Best recommenders" board tracks whose recs land. Unchosen recommendations carry over.
  - **Picker's choice:** the person whose turn it is offers 1 to 3 movies and everyone votes.
- One movie a month. The organizer sets up to 3 watch dates for the month; the organizer page suggests weekend evenings (skipping big holidays) and can pick 3 automatically.
- Everyone votes on the movie and marks every date that works. The date with the most votes wins (ties go to the earliest).
- Voting closes when everyone has voted, or at 11:59 PM seven days before the first proposed date, whichever comes first. The deadline is checked whenever someone opens the site, so it closes on the next visit after the deadline. Ties are broken at random. The latest pick shows the date with an "Add to calendar" link.
- Then the turn passes to the next person on the list.
- The organizer sets the members, the turn order and an optional theme for the month.
- Each option shows its genres, runtime, a short summary, and where it's streaming in the US (streaming data from JustWatch via TMDB). The picker can add a note on why they chose each one.
- Movies in theaters show a "Playing at BAM" link when they're on BAM's Now Playing list (read from bam.org/film), plus links to all showtimes near 11217 and Fandango. Live showtimes for every theater would need a paid showtimes service.
- Whoever's picking can hit "Need ideas?" for suggestions based on their watchlist and well-rated Letterboxd films, limited to what's streaming on the services they check off, plus a list of what's in theaters now (BAM first).
- After the watch date, everyone gets a "How was it?" card: half-star rating, pace, ending, how it felt, rewatch, and a one-line hot take, or "I didn't watch it". Other people's answers stay hidden until you answer. Each pick gets a club verdict, and there's a "Log it on Letterboxd" button.
- A scoreboard shows whose picks the club rates highest, plus a year wrap-up: top rated, most divisive, movies watched, the club's vibe, and how often each person watched.
- The club's ratings feed back into suggestions: well-rated picks act like watchlist movies, genres that scored badly get pushed down, and if recent picks felt slow it leans livelier.
- After each movie there's a timed quiz scored like a box office run. Rounds: the plot (multiple choice), a lightning round of true/false, putting four scenes in order, "who played this character?" with cast photos, a couple of questions about the director and cast, and questions about how the club rated it ("Who said this?"). Right answers earn box office money, fast answers more, and 3 in a row adds a streak bonus. At the end you can bet part of your total on one open "deep cut" question; an answer nobody else in the club gives is worth the most. You finish with a gross and a verdict, from Straight to streaming up to Best Picture contender. Questions arrive one at a time and are graded on the server, so nobody can peek. Each movie gets a box office chart, a copyable score card, and all-time totals on the scoreboard. Anyone who marked "didn't watch" can't play that quiz.
  - The quiz is written by Google's Gemini (free tier) from the film's Wikipedia plot summary plus TMDB cast and crew data. It writes itself the first time someone opens it after the watch date (about 20 seconds).
  - If Wikipedia doesn't have a plot yet (common for brand-new films), the organizer page says so and you can paste a summary. The organizer can also rewrite a quiz or preview and edit it (with a spoiler warning).
- "Go see together" lists what's at BAM now and coming soon, read from bam.org/film and each film's page (real screening times, ticket links, price, which BAM cinema), ranked by the club's taste and skipping movies the club already picked. Tap "I'm in" on a screening and everyone sees who's going; plans show at the top with a ticket link and a "Copy invite" button. A few big releases elsewhere are listed too.
- Everyone keeps a watchlist. The picker can turn watchlist movies into options with one tap.
- Anyone can add their Letterboxd username. The site links their profile, shows what the club watched recently (from each person's public Letterboxd diary feed), and flags "Seen by…" on this month's options.
- Organizer page at `/organizer` (passcode only). The homepage links to it with the small ✦ in the footer.

No build step and no npm packages: plain HTML/CSS/JS plus a few Vercel serverless functions.

## Folders

```
api/
  index.js           the only serverless function: sends each /api/... request to a handler below
server/              the handlers (not functions themselves)
  _lib.js            shared helpers (database, TMDB, passcode check)
  state.js           GET  /api/state       everything the homepage shows
  search.js          GET  /api/search?q=   TMDB movie search
  options.js         POST /api/options     the picker sets this month's 1 to 3 options
  vote.js            POST /api/vote        cast or change a vote
  watchlist.js       POST /api/watchlist   add or remove a watchlist movie
  movie.js           GET  /api/movie?id=   genres, summary, runtime, where to stream
  ideas.js           GET/POST /api/ideas   streaming services list / movie ideas for the picker
  letterboxd.js      GET/POST /api/letterboxd  save a username / read someone's recent diary
  review.js          POST /api/review      ratings and answers after a movie
  month.js           POST /api/month       random draw, recommend, choose a recommendation
  quiz.js            POST /api/quiz        the quiz game: status, next question, answer, deep cut
  quizgen.js         (helper)              writes a quiz from Wikipedia + TMDB with Gemini
  theaters.js        GET/POST /api/theaters  BAM films + screenings / "I'm in" for a screening
  admin.js           POST /api/admin       organizer actions (needs passcode)
public/              everything the browser loads
  index.html         homepage
  organizer.html     organizer page
  assets/            style.css, common.js, home.js, organizer.js
package.json
vercel.json          sends /api/* to api/index.js
.env.example         the settings Vercel needs
```

All the API routes run through one function on purpose: Vercel's free Hobby plan allows only 12 functions per deployment. To add a route, put the handler in `server/` and register it in `api/index.js`.

## Setup (one time)

1. **Replace the repo contents.** Delete the old files in your GitHub repo and drop all of these in at the top level, then commit. Vercel redeploys on its own.
2. **Project settings.** In Vercel → your project → Settings → Build & Deployment: Framework Preset **Other**, Build Command empty, Output Directory **public**.
3. **Database.** Vercel → your project → **Storage** → Create / Connect → **Upstash for Redis** (free plan) → connect it to this project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
4. **Environment variables.** Vercel → Settings → Environment Variables, add:
   - `TMDB_API_KEY`: from themoviedb.org → Settings → API (the API Key or the Read Access Token both work). Reuse the one from the old site if you still have it.
   - `ADMIN_PASSCODE`: whatever you want the organizer passcode to be.
   - `GEMINI_API_KEY`: free key for writing quizzes (an existing key saved as `GOOGLE_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` or `GEMINI_KEY` works too). Go to aistudio.google.com, sign in with a Google account, click "Get API key", then "Create API key". No card needed on the free tier. (Free-tier requests may be used by Google to improve its products; the site only sends movie plot and cast info.)
   - `GEMINI_MODEL` (optional): pin a specific Gemini model if the default stops working.
   - `WATCH_REGION` (optional): two-letter country code for streaming info. Defaults to `US`.
   - `SHOWTIMES_ZIP` (optional): ZIP code for the showtimes links. Defaults to `11217`.
   - `CLUB_TIMEZONE` (optional): time zone for dates and the deadline. Defaults to `America/New_York`.
5. **Redeploy.** Deployments → ⋯ on the latest → Redeploy, so the new variables take effect.
6. **Domain.** majordudemedia.com should already point at this Vercel project. If not: Settings → Domains → add `majordudemedia.com`, then copy the DNS records Vercel shows into GoDaddy → DNS.

## Running a month

1. Go to `/organizer`, enter the passcode, type everyone's names in turn order, add a theme if you want, and Save. Then pick this month's watch dates (or hit "Pick 3 for me") and Save dates.
2. Share majordudemedia.com. Everyone picks their name from "Who are you?" at the top.
3. Whoever's turn it is adds 1 to 3 movies and opens voting.
4. Everyone votes on the movie and the dates by the deadline. When the last person votes (or the deadline passes), the winner shows up as "Now showing" and the turn moves on. Hit "Copy for the group chat" to send it.
5. If someone's slow, the organizer page can close voting early, skip a turn, or jump to anyone's turn.
6. Watched on a different day than planned? Under **Past picks** on the organizer page, change the watch date or tap **We already watched it**. The "How was it?" card shows up for everyone once the watch date has passed.
7. After testing, use **Erase everything** on the organizer page. It wipes picks, votes, watchlists and Letterboxd links but keeps the member list.

Names work like a simple sign-in: anyone can choose any name. That's fine for a group of friends; it isn't meant to be secure.

Letterboxd: only films people log in their diary show up (about their last 50), and Letterboxd watchlists can't be imported. A real "Sign in with Letterboxd" needs API access, which Letterboxd grants by request (api@letterboxd.com).

Upgrading from the first version: the old suggestion pool isn't used anymore. Watchlists and past picks carry over.
