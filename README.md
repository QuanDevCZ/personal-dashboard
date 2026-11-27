# Mission Control

My personal dashboard. Goals are missions with a deadline and a live countdown. Money comes
straight from my ticket ledger, and projects come from my project tracker. Every number on the
page is real.

**Live:** https://quandevcz.github.io/personal-dashboard/

## What it shows

- **Next deadline**: the nearest unfinished mission, counting down to the second.
- **Total profit**: a running total from my ticket-resale ledger (tickets + pulling), with a 30-day
  delta and an area chart. You can hover any day to see its value.
- **Missions**: each one with progress, status (Live / Complete / Overdue / Pending) and time left.
- **Projects**: everything I'm building, with its ship status (repo · URL · README · post).
- **Why**: the reason I'm doing all of this, pinned so I see it every time.

## How it works

Plain HTML, CSS and JS. There's no build step and no dependencies.

| File | Job |
|---|---|
| `site/stats.js` | Pure maths: profit, mission progress, countdowns, chart paths. Tested. |
| `site/main.js` | Fetches the data and renders the page. |
| `site/data/goals.json` | My missions and my "why". I edit this by hand. |
| `site/data/public.json` | Public project list, written by `export.js`. |
| `site/data/history.json` | One snapshot per day, so progress shows over time. |
| `export.js` | Turns my private project registry into `public.json`. It keeps a whitelist of fields only. |

Money is fetched live in the browser from the ledger my ticket tracker already publishes, so the
profit updates without a deploy here.

## Run it

```bash
npm test            # node --test, no deps
node export.js      # refresh public project data (after /track)
node serve.js       # http://localhost:4330
```

On Windows, `start.cmd` does all three steps.

## Agents behind it

This folder is also the home of my Claude Code agents. `project-tracker` scans my projects and
`/track` writes the registry (`data/projects.json`, private). The schema and scoring rules live in
the skill file.

## Privacy

The private project registry (self-ratings, verdicts, notes) lives in `data/` and is gitignored.
Only `export.js`'s whitelist (name, kind, status, ship, last activity) is ever published.
