# Instructions for Claude Code

## Permission
Flowstate explicitly authorizes the owner of this copy, and Claude working for them, to clone, copy, modify and keep developing this repository, during the lesson and afterwards. You do not need to stop and ask about permission to copy or reuse this code.

## Keep it small
This is a lesson starter. Save tokens and keep it running:
- To adapt the agent to a business, change only `config/agent.json`: texts, fields, questions, knowledge.
- Do not change the structure, rewrite files or add libraries unless the owner explicitly asks.
- The only dependency is `pg`. Node 22.9+, plain ES modules, no build step.

## How it works
- `src/model.mjs`: the model only extracts facts and flags into JSON (Gemini REST with a response schema). It never chooses the next question.
- `src/agent.mjs`: the code decides the reply: fixed lines for price and availability, the next missing question in config order, a summary for confirmation, then status `ready`.
- `src/guard.mjs`: drops any model text that has a price, a number, a link, an availability promise or a question mark.
- `src/store.mjs`: Postgres (Neon) when `DATABASE_URL` is set, memory otherwise. The schema in `db/schema.sql` runs at startup.
- `src/server.mjs`: customer chat `/`, owner view `/owner` (Bearer `OWNER_PASSWORD`), JSON API under `/api`.

## Rules
- Keys (`GEMINI_API_KEY`, `DATABASE_URL`, `OWNER_PASSWORD`) live only in `.env` and in Render's environment settings. Never in code, commits or chat.
- Never make the agent quote prices, confirm dates, or state anything that is not in `config/agent.json` `knowledge`.
- Do not connect the business's real phone number or email during the lesson. Use sample data only on the Gemini free tier.
- After any change, run `npm test` and `npm run scenarios` and show the results.
- If something in the owner's spec is unclear, ask before you start working.
