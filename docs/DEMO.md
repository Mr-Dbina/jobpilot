# Demo video script (90 seconds)

One take of the screen, with voice-over. A run takes minutes, so record it once and cut the waiting. Show "sped up" on screen where you do.

## Before recording

1. Stop any running demo and delete `demo-data/`, so the lists start empty.
2. Run `pnpm demo` and open http://127.0.0.1:5174 at 1440 x 900.
3. Open http://127.0.0.1:4100/_received in a second tab.
4. Close every window that shows personal data, and turn off notifications.
5. Place the Chromium window of the agent next to the web app when it opens.

## Script

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:10 | Run console with the "Demo data" note | "JobPilot finds internships and fills in the applications. It never submits one without me. This demo runs on a made-up job site on my computer. I have not tested it on live portals." |
| 0:10 to 0:25 | Pick "Find 5 software internships", set Max openings to 5, start. The Chromium window moves (sped up) | "I type a goal. Claude reads each page and picks one action at a time. The server checks the action and does it. Claude has no tools of its own." |
| 0:25 to 0:35 | Saved openings with an empty salary | "If a page does not state a salary, the field stays empty. It never guesses." |
| 0:35 to 0:50 | Select Prepare, pick "Prepare 3 junior developer applications", start (sped up) | "In prepare mode, it fills in the forms. Claude only says which saved answer fits which field. It never sees my email or phone." |
| 0:50 to 1:02 | The `_received` tab: both lists empty | "Three forms are filled in. This is everything the job site has received: nothing." |
| 1:02 to 1:17 | Review queue: fields, sources, a flagged field, the screenshot. Select Approve & submit | "I see each answer and where it came from. My approval lets exactly one request through, from this tab to this address." |
| 1:17 to 1:23 | Reload `_received`: one application | "Now there is one." |
| 1:23 to 1:30 | Applications page, then the repository | "It is built with TypeScript, Fastify, React and Playwright. The code, the tests and the known limits are on GitHub." |

## Check before publishing

- Only `Demo Applicant` and made-up companies are visible.
- The line about live portals is in the video.
- The video is 90 seconds or shorter.
