# OKP-9 11th Raising Day T10 Cricket Tournament — Live Scoreboard

Official web scoreboard and tournament tracker for the **OKP-9 (Engineer Construction and Maintenance Contingent, Logistics & Supplies Department, Subhan)** 11th Raising Day T10 Cricket Tournament.

## Features
- **Live Points Table & ICC Net Run Rate (NRR):** Auto-calculated standings (Win = 2 pts, Tie/NR = 1 pt, All Out = full 10.0 overs per ICC rules) with Top 2 teams automatically highlighted as Grand Finalists.
- **Championship Awards & Podium:** Automatically tracks **Champion (Winner)**, **Runners-Up**, **Man of the Series (MVP Points)**, **Best Batsman**, and **Best Bowler**.
- **7-Match Fixtures & Results:** All 6 Group Stage matches + Grand Final with full scorecards, margins of victory, and Man of the Match.
- **Player Leaderboards:** MVP Race, Top Run Scorers (Runs, Balls, 4s, 6s, SR, HS), and Top Wicket Takers (Wickets, Overs, Runs, Economy, Best Figures).
- **Official Squads & Officials:** Complete 10-player rosters (8 Playing + 2 Extra) for all 4 teams (*Admin Strikers*, *Civil Challengers*, *Mechanical Titans*, *Electric Warriors*) plus match officials.
- **Built-in Scorer Mode:** Unlock editing via the **Scorer Mode** button (or `?admin=1`), enter scores and player stats directly in the browser, and export `tournament-state.json` to publish updates to the live site.

## Teams
| Group | Team | Captain |
| :--- | :--- | :--- |
| **Group A** | Admin Strikers | Major Tanvir Rahman |
| **Group B** | Civil Challengers | Captain Mahmudul Kabir |
| **Group C** | Mechanical Titans | Major Jobaid |
| **Group D** | Electric Warriors | Major Arman |

## Tournament Schedule
- **Day 1 — Wed, 30 Dec 2026:** Admin Strikers vs Civil Challengers (`1930–2030`) • Mechanical Titans vs Electric Warriors (`2030–2130`)
- **Day 2 — Thu, 31 Dec 2026:** Admin Strikers vs Mechanical Titans (`1930–2030`) • Civil Challengers vs Electric Warriors (`2030–2130`)
- **Day 3 — Fri, 01 Jan 2027:** Admin Strikers vs Electric Warriors (`1430–1530`) • Civil Challengers vs Mechanical Titans (`1530–1630`)
- **Grand Final — Sat, 02 Jan 2027:** Top 2 Teams of Group Stage (`2000–2100`)

## Updating Scores on the Live Site
1. Open the scoreboard with `?admin=1` (or click **🔒 Scorer Mode**).
2. Click **Edit Score** on any match to enter runs, wickets, overs, Man of the Match, and player stats.
3. Click **⬇ Export JSON** to download `tournament-state.json`.
4. Replace `tournament-state.json` in this repository and push to GitHub.

## Deployment
Zero build step required! Deploy directly from this repository on **GitHub Pages** (`Settings → Pages → Deploy from main branch / root`), **Cloudflare Pages**, or **Vercel**.

---
*Prepared by **Lcpl Mohin** — OKP-9, Logistics & Supplies Department, Subhan.*
