# Mission Control

My personal dashboard. Goals are missions with a deadline and a live countdown, and projects
come from my project tracker. Every number on the page is real.

**Live:** https://quandevcz.github.io/personal-dashboard/

## What it shows

- **Next deadline**: the nearest unfinished mission, counting down to the second.
- **Key numbers**: missions complete, projects building, projects shipped, testimonials, days to
  the next deadline.
- **Missions**: each one with progress, status (Live / Complete / Overdue / Pending) and time left.
- **Projects**: everything I'm building, with its ship status (repo · URL · README · post).
- **Why**: the reason I'm doing all of this, pinned so I see it every time.

## How it works

Plain HTML, CSS and JS. There's no build step and no dependencies.

| File | Job |
|---|---|
| `site/stats.js` | Pure maths: income, mission progress, goal validation, countdowns, chart paths. Tested. |
| `site/main.js` | Fetches the data and renders the page. |
| `site/data/goals.json` | My missions and my "why". I edit this by hand. |
| `site/data/public.json` | Public project list, written by `export.js`. |
| `site/data/history.json` | One snapshot per day, so progress shows over time. |
| `export.js` | Turns my private project registry into `public.json`. It keeps a whitelist of fields only. |

My income is private: it lives only on my PC and never reaches this public page. Goals are
edited in the local mode and go public on the next push.

## Run it

```bash
npm test            # node --test, no deps
node collect.js     # private: build activity from git + Claude Code session logs
node export.js      # refresh public project data (after /track)
node serve.js       # http://localhost:4330 (127.0.0.1 only)
```

On Windows, `start.cmd` runs collect, export and serve, then opens Chrome.

## Local mode (private)

Served by `serve.js` on my PC, the page also loads `private/` (from the gitignored `data/jarvis/`)
and switches to a private mode:
- **This week**: build days, active hours, commits, and a main-goals vs side-projects focus split.
- **Activity**: an 8-week heatmap. Hovering a day shows the projects worked on that day.
- **Income**: my own earnings from building software, in CZK, added and deleted on the page
  (`data/jarvis/income.json`). It never leaves the PC.
- **Goal editing**: "Edit goals" (name, target, deadline, progress, why) and +1 / −1 on manual goals.
  This writes `site/data/goals.json`, which goes public on the next push.
- **AI Assistant**: chat with JARVIS (sidebar → AI Assistant). The local server runs `claude -p` on my
  Claude plan with no tools, so it can only talk. JARVIS reads a summary of my goals, plan, activity, income,
  check-ins and projects. The prompt box has `/` commands, a model picker (Sonnet, Opus, Haiku) and stop.
  Chats are saved privately in `data/jarvis/chats.json`.
- **Sunday check-in**: one win, what went wrong, and energy from 1 to 5, saved locally.
- **Pages**: every sidebar item is its own page (`#home`, `#income`, `#activity`, `#missions`,
  `#projects`, `#checkin`, `#assistant`); the browser back button works.
- **Bento board**: drag a card by its top handle (or long-press it) to reorder, drag the
  bottom-right corner to resize. Keyboard: focus the handle, use the arrows to move and
  Shift + left/right to resize. The layout is saved per browser; "Reset layout" is in the footer.

`collect.js` keeps its own history, because Claude Code deletes session logs after about 30 days.
Which projects count as "main" is set in `data/jarvis/config.json`. GitHub Pages has no
`private/` folder, so the public page never loads any of this.

## Agents behind it

This folder is also the home of my Claude Code agents. `project-tracker` scans my projects and
`/track` writes the registry (`data/projects.json`, private). The schema and scoring rules live in
the skill file.

## Privacy

The private project registry (self-ratings, verdicts, notes) lives in `data/` and is gitignored.
Only `export.js`'s whitelist (name, kind, status, ship, last activity) is ever published.
