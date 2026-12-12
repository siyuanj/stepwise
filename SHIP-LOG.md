# Ship log

## v1 (Dec 12, 2026)
- Four pathways with an interactive step map, step cards and running energy tally.
- AI tutor grounded in the current step, with levels and languages, on Nebius Token Factory.
- Quiz mode built from pathway data.

## Dec 12 — v1 live
- Deployed to Vercel: https://stepwise-psi-rose.vercel.app (AI tutor off until the Nebius key is added; map, step cards, energy tally and quiz all work).
- Fixed the doubled brackets in the running-total label.

## Dec 12 — readable map (from tester feedback)
- Tester note (@holybear): "the pathway diagram text is a bit small in the embedded view."
- Fix: the map no longer shrinks to fit the window height. It keeps labels at readable size and scrolls inside its card, and the current step stays in view.
- Added the Merry Shipmas usage tag.

## Dec 12 — v2: quiz keeps your place, clearer offline tutor (from tester feedback)
- Tester note (@sux): switching pathways in Quiz mode kept Quiz mode and reset the score; when the tutor is offline, show a clear status or a cached explanation.
- Switching pathways now goes back to Learn mode, and each pathway's quiz is saved, so you pick up at the same question and score.
- When the AI tutor is offline, the quick questions answer from the step's checked notes, a note explains what works, and a Check again button re-checks the tutor.
