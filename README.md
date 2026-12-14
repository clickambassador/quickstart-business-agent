# Click Ambassador quickstart: a business agent

[![CI](https://github.com/clickambassador/quickstart-business-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/clickambassador/quickstart-business-agent/actions/workflows/ci.yml)

[Click Ambassador](https://clickambassador.com) is a creator-distribution marketplace: businesses run clipping campaigns
(paid per verified view) and ambassador campaigns (paid per referral outcome); creators join, publish, earn and get
paid. This is an agent for a business, built on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) and
the Click Ambassador MCP server. It has two jobs:

- **`draft`**: turns a product brief into a campaign, creates it as a draft and shows what a dry run of publishing
  says.
- **`review`**: checks the creators waiting for your answer against your criteria, and drafts a reply to each.

It is read-only by default. Each thing it may change has its own flag, and money has a cap. That is decided in code
([`src/policy.ts`](src/policy.ts)), not by the model.

The creator mirror is [quickstart-creator-agent](https://github.com/clickambassador/quickstart-creator-agent).

## What you need

- Node 20 or later.
- An organization token (`ca_org_...`) in `CLICKAMBASSADOR_API_KEY`. For read-only runs: `campaigns:read`,
  `participations:read`, `creators:read`, `organization:read`. Add `campaigns:write` for `draft --write` and
  `participations:write` for `review --write`. Add `finance:write` and `money:write` **only** if you will use
  `--fund`, and set a daily spending cap on that token. Create it at <https://clickambassador.com/developers>.
- Anthropic credentials for the model: `ANTHROPIC_API_KEY` from <https://platform.claude.com>. The agent uses
  `claude-opus-5-5`; set `CLICKAMBASSADOR_AGENT_MODEL` to use another model. A run costs model tokens.
- Nothing for `npm test`.

## Install

```sh
git clone https://github.com/clickambassador/quickstart-business-agent && cd quickstart-business-agent
npm install
```

## 60 seconds as a business

```sh
export CLICKAMBASSADOR_API_KEY=ca_org_...
export ANTHROPIC_API_KEY=sk-ant-...

# Draft a campaign from a brief (a file, or the text itself)
npm run agent -- draft examples/brief.md            # read-only: shows the campaign it would create
npm run agent -- draft examples/brief.md --write    # creates the draft, dry-runs publishing it

# Review applicants against your criteria
npm run agent -- review "Summer clips" --criteria examples/criteria.md           # verdicts and reply drafts
npm run agent -- review "Summer clips" --criteria examples/criteria.md --write   # also approves the clear passes
```

You see every tool call as it happens, `>` for allowed and `x` for refused, then the report:

```
Business agent: may create drafts and approve applicants; publishing off; funding off.

  > me_get {}
  > brands_list {}
  > campaigns_list {"limit":100}
  > campaigns_create {"name":"Brightside Cold Brew clips","type":"clipping","budgetCents":200000,...}
  > campaigns_publish {"id":"3f2a8c1e-...","dry_run":true}
The campaign I chose: ...
```

[`examples/brief.md`](examples/brief.md) and [`examples/criteria.md`](examples/criteria.md) show what to write.

## Publishing and funding: explicit flags and a spend cap

```sh
npm run agent -- draft examples/brief.md --write --publish                        # may publish, if the dry run passed
npm run agent -- draft examples/brief.md --write --fund --spend-cap 200000        # may fund, at most 2,000.00 in total
```

| Flag | Unlocks | Without it |
| --- | --- | --- |
| (none) | Reads, and `campaigns_publish` with `dry_run: true` | |
| `--write` | `draft`: create and edit campaigns (a new one is a draft: invisible, no money). `review`: approve applicants | The agent shows what it would do |
| `--publish` | `campaigns_publish` for real. Needs `--write` | Publishing is refused; a dry run still works |
| `--fund --spend-cap <cents>` | `campaigns_fund`, dry run and real, up to the cap in total for the run. Needs `--write` | The funding tool is not even shown to the model |

The cap is **integer cents written out in full**: `--spend-cap 200000` is 2,000.00. `2000.00`, `2e3` or `0` are
errors, not guesses. The policy adds up every funding call it lets through and refuses the one that would pass the
cap; a call counts when it is allowed, so a failed payment still uses up cap (the safe side).

**Always refused**, whatever the flags:

- every other operation that moves money: `orders_place`, `orders_pay`, `orders_approve`, `campaigns_refund`,
  `participations_activity_bonus_pay`;
- everything destructive (cancelling or completing a campaign, deleting, removing members), and creating or
  revoking API tokens;
- declining or suspending a creator, sending a message, inviting creators: the agent drafts, a person sends;
- every creator operation, and every tool that is not Click Ambassador's (the agent has no shell, files or web).

Two more locks sit under the policy. The token: without `money:write` the API refuses money movement whatever any
client sends, and its daily spending cap holds across runs, which this agent's cap does not. And `--stdio` starts the
local MCP server with `--no-money` unless `--fund` is given.

## 60 seconds as a creator

This agent refuses every creator operation. Use
[quickstart-creator-agent](https://github.com/clickambassador/quickstart-creator-agent): the same wiring with a
personal creator token (`ca_cre_...`).

## How it is wired

[`src/run.ts`](src/run.ts) is the whole integration: `query()` from the Claude Agent SDK with one MCP server, no
built-in tools, no local settings, and the policy in front of every tool call (as a `PreToolUse` hook and as the
permission handler).

- **Hosted MCP server by default**: `https://clickambassador.com/api/mcp`, Streamable HTTP, Bearer token. One tool per
  API operation, named after the operation with underscores.
- **`--stdio` as the fallback**: the [`@clickambassador/mcp`](https://www.npmjs.com/package/@clickambassador/mcp)
  package on your machine. Use it when the hosted endpoint is not reachable from where you run.

Mutating calls carry an Idempotency-Key, so a retried step does not create or fund twice.

## Change it

- The two jobs and their tone: `draftPrompt` and `reviewPrompt` in [`src/agent.ts`](src/agent.ts).
- What the agent leaves to you: `REFUSE` in the same file.
- The rules: [`src/policy.ts`](src/policy.ts). Every rule has a test in [`test/`](test); change them together.
- Run it from your own code: `run(task, systemPrompt, options)` from [`src/run.ts`](src/run.ts) returns the report.

## What is tested, and what is not

CI runs on every push with no token and no model. It lints, type-checks and tests:

- every rule of the policy, and what each command-line flag unlocks (and that nonsense flags are errors);
- the options handed to the Agent SDK;
- the MCP server exactly as the agent starts it with `--stdio`, against a mock API built from the OpenAPI document
  ([`mock/server.mjs`](mock/server.mjs)): its tool names are the ones the policy knows, money tools appear only with
  `--fund`, and a dry run reaches the API as `dry_run=true`.

Once, by hand, the `draft` job was run with the real model against that mock over `--stdio` with `--write --fund`: it
read the organization, created the draft, dry-ran publishing and funding, and reported. **It has not been run against
production with a real organization token, and not through the hosted MCP endpoint** (which needs one). The `review`
job has only its wiring tested, not a model run. The contents of `brief`, `config` and `eligibility` are free-form in
the API document, so the agent writes them from the operation's description: read the draft before you publish it.
Your first run is the real end-to-end check; start without flags.

## How the API behaves

- **Auth.** A Bearer token in `CLICKAMBASSADOR_API_KEY`. An organization token (`ca_org_...`) acts as one member inside
  one organization and reaches the business operations; a personal creator token (`ca_cre_...`) acts as one creator.
  Create one at <https://clickambassador.com/developers>, or with `ca login` (device login, nothing to paste). Each
  operation needs a scope; give a token only the scopes the job needs. `CLICKAMBASSADOR_BASE_URL` points the client
  somewhere else (the mock in this repo, for one).
- **Errors.** `{ "error": { "code", "message", "details"? } }` with the codes `unauthorized` (401), `forbidden` (403),
  `not_found` (404), `conflict` (409), `invalid` (422, with a `details` entry per field), `rate_limited` (429),
  `unsupported` (501) and `internal` (5xx). The SDKs raise one typed error per code.
- **Pagination.** Lists answer `{ data, pagination }`. The SDK helpers walk every page; the CLI does with `--all`.
- **Idempotency.** Every mutating call carries an `Idempotency-Key` (the SDKs, the CLI and the MCP server generate one
  unless you pass yours). The first answer is replayed for 24 hours; the same key with a different request is a 409.
  Only reads and calls with a key are retried automatically.
- **Dry run.** Most business operations that change something take `dry_run` (`campaigns.create`, `campaigns.update`,
  `campaigns.publish`, `campaigns.fund`, `orders.place`, ...), and four creator ones: `creator.campaigns.join`,
  `creator.invitations.accept`, `creator.publications.submit`, `creator.payouts.request`.
  A dry run validates and answers as the real call would (HTTP 200, `X-Dry-Run: true`) and changes nothing.
- **Money safety.** Money is integer cents next to a currency, never a float. Operations that move money also need the
  `money:write` scope, which no token has unless you ask for it, and count against the token's optional daily spending
  cap. Nothing in this repository moves money unless you pass a flag that says so.
- **Rate limit.** 600 requests a minute per token, with `RateLimit-*` headers and a 429 with `Retry-After`.

## Versioning

This quickstart follows semver and is at 0.1.0. It was written against version 1.0.0 of the API document (206
operations); the snapshot is in [`openapi/openapi.json`](openapi/openapi.json), and a daily workflow opens a pull
request when the live document changes. Releases carry a source archive with a build-provenance attestation:

```sh
gh attestation verify quickstart-business-agent-0.1.0.tar.gz --repo clickambassador/quickstart-business-agent
```

## Links

- Developer docs: <https://clickambassador.com/developers> · API reference: <https://clickambassador.com/developers/api>
- OpenAPI document: <https://clickambassador.com/api/v1/openapi.json> · for agents: <https://clickambassador.com/llms.txt>
- SDKs, CLI and MCP server: <https://github.com/clickambassador>
- Security reports: security@clickambassador.com ([SECURITY.md](SECURITY.md)) · License: [MIT](LICENSE)
