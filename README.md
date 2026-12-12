# Stepwise

**Metabolic pathways, one step at a time.** Stepwise is an AI tutor for biochemistry students. Pick a pathway, step through it on an interactive map, and ask an AI tutor about the exact step you are on. It keeps a running count of every ATP, NADH and FADH₂, and it can quiz you.

Built for the Merry Shipmas 2026 hackathon (Dec 12 to 19, 2026).

## What it does

- **Four pathways:** glycolysis, the citric acid cycle (with the pyruvate dehydrogenase link reaction), fatty acid β-oxidation and the urea cycle.
- **Step-by-step map:** each step shows the reaction, enzyme, energy change, regulation, the plain-language idea, why it matters, and a clinical link.
- **Running energy tally:** see ATP, GTP, NADH, FADH₂ and CO₂ add up as you go.
- **AI tutor grounded in the step:** "Explain it to me", "Why this way?", "How is it regulated?", "Clinical link", "Quiz me", or any question. The server sends the model a fact sheet for the current step so answers stay consistent with the page.
- **Three levels and three languages:** new to this, undergrad or exam prep; English, 中文 or Español.
- **Quiz mode:** questions built from the pathway data, with "Ask the tutor why" on any miss.
- **Works without AI:** if the model is unavailable, the map, step cards and quiz still work.

## How it is built

- Plain HTML, CSS and JavaScript (no build step), served as static files.
- `lib/pathways.mjs`: the curated pathway data, shared by the page and the server.
- `api/tutor.js`: a Vercel serverless function that calls an open model on **Nebius Token Factory** (OpenAI-compatible API). Each answer shows a runtime badge with the model ID, latency and tokens per second.
- `api/health.js`: tells the page whether the tutor is switched on.

## Run it locally

```bash
npm run dev          # http://localhost:3000, tutor offline
NEBIUS_API_KEY=... NEBIUS_MODEL_ID=... npm run dev   # tutor on
```

## Deploy

Import the repository into Vercel (no framework preset, no build command) and set two environment variables in the Vercel project settings:

- `NEBIUS_API_KEY`: your Nebius Token Factory key
- `NEBIUS_MODEL_ID`: an active model ID from the Nebius Token Factory catalog

## Disclosure (Merry Shipmas rules)

- **New work:** all code and content were written during the event, starting Dec 12, 2026.
- **AI tools used:** Claude (Anthropic) helped write the code and the pathway content; the in-app tutor runs on open models served by Nebius Token Factory.
- **Prior work and licenses:** no prior project code. The Nebius request shape follows the MIT-licensed `nerdconf/shipmas-starter` adapter. Pathway facts are standard textbook biochemistry.
- **Accuracy:** the tutor can make mistakes. It is a study aid, not medical advice.

## License

MIT
