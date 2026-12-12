# Changelog

## 0.1.0 - 2026-12-12

First release, written against version 1.0.0 of the Click Ambassador API document, `@clickambassador/mcp` 0.1.0 and
the Claude Agent SDK 0.3.

- `draft`: a campaign from a product brief, created as a draft with `--write`, with the dry-run result of publishing.
- `review`: applicants checked against criteria, with a reply drafted for each; `--write` approves the clear passes.
- Publishing behind `--publish`, funding behind `--fund --spend-cap <cents>`; every other money operation refused.
- The hosted MCP server by default, the stdio package with `--stdio`.
- A policy in code in front of every tool call, with tests, and a mock API built from the OpenAPI document.
