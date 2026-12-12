// The wiring around the model: arguments to flags, flags to what is allowed, and the MCP server the agent talks to,
// started as the agent starts it (stdio package) against the mock API. The model itself is not run here.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SAMPLE_ID, startMock } from "../mock/server.mjs";
import { banner, draftPrompt, parseArgs, REFUSE, reviewPrompt } from "../src/agent.ts";
import { createPolicy, hiddenTools, SERVER, toolName } from "../src/policy.ts";
import { agentOptions, DEFAULT_MODEL, mcpServer } from "../src/run.ts";

let mock: Awaited<ReturnType<typeof startMock>>;
before(async () => {
  mock = await startMock();
});
after(() => mock.close());
const env = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CLICKAMBASSADOR_API_KEY: "ca_org_test",
  CLICKAMBASSADOR_BASE_URL: mock.url,
});
const allowed = (argv: string[], id: string, input: unknown = {}) =>
  createPolicy(parseArgs(argv).options).decide(toolName(id), input).allow;
const campaign = { name: "Cold brew clips", type: "clipping", budgetCents: 200000 };

test("draft: read-only by default; each flag unlocks one thing", () => {
  const draft = ["draft", "examples/brief.md"];
  assert.match(parseArgs(draft).task, /Brightside/, "the brief file is read");
  assert.ok(allowed(draft, "campaigns.list") && allowed(draft, "brands.list"));
  assert.ok(!allowed(draft, "campaigns.create", campaign));
  assert.ok(allowed(draft, "campaigns.publish", { id: SAMPLE_ID, dry_run: true }));

  const write = [...draft, "--write"];
  assert.ok(allowed(write, "campaigns.create", campaign));
  assert.ok(!allowed(write, "campaigns.publish", { id: SAMPLE_ID }), "--write does not publish");
  assert.ok(!allowed(write, "campaigns.fund", { id: SAMPLE_ID, amountCents: 100 }), "--write does not fund");
  assert.ok(!allowed(write, "campaigns.fund", { id: SAMPLE_ID, amountCents: 100, dry_run: true }));

  assert.ok(allowed([...write, "--publish"], "campaigns.publish", { id: SAMPLE_ID }));
  assert.ok(!allowed([...write, "--publish"], "campaigns.fund", { id: SAMPLE_ID, amountCents: 100 }));

  const fund = [...write, "--fund", "--spend-cap", "200000"];
  assert.ok(allowed(fund, "campaigns.fund", { id: SAMPLE_ID, amountCents: 200000 }));
  assert.ok(!allowed(fund, "campaigns.fund", { id: SAMPLE_ID, amountCents: 200001 }));
  assert.ok(!allowed(fund, "campaigns.publish", { id: SAMPLE_ID }), "--fund does not publish");
  for (const id of [
    "orders.place",
    "orders.pay",
    "campaigns.refund",
    "participations.activity_bonus.pay",
    "campaigns.cancel",
    "tokens.create",
  ])
    assert.ok(!allowed([...fund, "--publish"], id, { dry_run: true, amountCents: 1 }), id);
});

test("draft: flags that make no sense are errors, not guesses", () => {
  assert.throws(() => parseArgs(["draft", "brief", "--fund"]), /--spend-cap/);
  for (const cap of ["2000.00", "2e3", "0", "-5", "abc", ""])
    assert.throws(
      () => parseArgs(["draft", "brief", "--write", "--fund", "--spend-cap", cap]),
      /whole number of cents/,
      cap,
    );
  assert.throws(() => parseArgs(["draft", "brief", "--spend-cap", "100"]), /without --fund/);
  assert.throws(() => parseArgs(["draft", "brief", "--publish"]), /need --write/);
  assert.throws(() => parseArgs(["draft", "brief", "--fund", "--spend-cap", "100"]), /need --write/);
  assert.throws(() => parseArgs(["draft", "brief", "--yolo"]), /Unknown option/);
  assert.throws(() => parseArgs(["draft"]), /Usage/);
  assert.throws(() => parseArgs(["fund", "x"]), /Usage/);
});

test("review: reads and drafts; --write approves; declining and messaging are never the agent's", () => {
  const review = ["review", "Summer clips", "--criteria", "examples/criteria.md"];
  const parsed = parseArgs(review);
  assert.match(parsed.task, /Campaign: Summer clips/);
  assert.match(parsed.task, /United States or Canada/, "the criteria file is read");
  assert.ok(allowed(review, "participations.list", { campaignId: SAMPLE_ID, status: "applied" }));
  assert.ok(allowed(review, "creators.get", { id: SAMPLE_ID }));
  assert.ok(!allowed(review, "participations.approve", { id: SAMPLE_ID }));
  assert.ok(allowed([...review, "--write"], "participations.approve", { id: SAMPLE_ID }));
  for (const id of REFUSE) assert.ok(!allowed([...review, "--write"], id, {}), id);
  assert.throws(() => parseArgs(["review", "Summer clips"]), /--criteria/);
  assert.throws(() => parseArgs([...review, "--publish"]), /no --publish/);
  assert.throws(() => parseArgs([...review, "--fund", "--spend-cap", "100"]), /no --publish or --fund/);
});

test("the prompts and the banner say what the flags allow", () => {
  const off = parseArgs(["draft", "brief"]).options;
  const on = parseArgs(["draft", "brief", "--write", "--publish", "--fund", "--spend-cap", "5000"]).options;
  assert.match(draftPrompt(off), /read-only/);
  assert.match(draftPrompt(off), /funding is off/);
  assert.match(draftPrompt(off), /publishing is off/);
  assert.match(draftPrompt(on), /at most 5000 cents/);
  assert.doesNotMatch(draftPrompt(on), /is off/);
  assert.match(banner(on), /publishing ON; funding ON, at most 5000 cents/);
  assert.match(banner(off), /read-only; publishing off; funding off/);
  assert.match(reviewPrompt(off), /Do not approve anyone/);
});

test("agent options: only the Click Ambassador server, no built-in tools, no local settings, the latest model", () => {
  const { options } = parseArgs(["draft", "brief"]);
  const sdk = agentOptions({ ...options, log: () => {} }, "prompt", env());
  assert.equal(sdk.model, DEFAULT_MODEL);
  assert.deepEqual(sdk.tools, []);
  assert.deepEqual(sdk.settingSources, []);
  assert.equal(sdk.strictMcpConfig, true);
  assert.deepEqual(Object.keys(sdk.mcpServers ?? {}), [SERVER]);
  assert.deepEqual(sdk.disallowedTools, hiddenTools(options));
  assert.ok(
    sdk.disallowedTools?.includes(toolName("campaigns.fund")) &&
      sdk.disallowedTools.includes(toolName("messages.send")),
  );
  assert.deepEqual(mcpServer(options, { CLICKAMBASSADOR_API_KEY: "ca_org_test" }), {
    type: "http",
    url: "https://clickambassador.com/api/mcp",
    headers: { Authorization: "Bearer ca_org_test" },
    alwaysLoad: true,
  });
});

test("the stdio server, started as the agent starts it: money tools only with --fund, a dry run is sent as one", async () => {
  const connect = async (argv: string[]) => {
    const server = mcpServer({ ...parseArgs(argv).options, stdio: true }, env());
    assert.ok(server.type === "stdio");
    const client = new Client({ name: "business-agent-test", version: "0.1.0" });
    await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: server.env }));
    return client;
  };
  const plain = await connect(["draft", "brief"]);
  try {
    const names = (await plain.listTools()).tools.map((t) => t.name);
    assert.ok(names.includes("campaigns_create") && names.includes("participations_list"));
    assert.ok(!names.includes("campaigns_fund"), "--no-money on the server side");
    const policy = createPolicy({ audience: "business" });
    assert.deepEqual(
      names.filter((n) =>
        /not a Click Ambassador tool/.test(
          (policy.decide(`mcp__${SERVER}__${n}`, {}) as { reason?: string }).reason ?? "",
        ),
      ),
      [],
    );

    const n = mock.calls.length;
    const result = await plain.callTool({ name: "campaigns_publish", arguments: { id: SAMPLE_ID, dry_run: true } });
    assert.equal(result.isError, false);
    assert.equal(mock.calls.slice(n).find((c) => c.id === "campaigns.publish")?.query.dry_run, "true");
  } finally {
    await plain.close();
  }
  const funding = await connect(["draft", "brief", "--write", "--fund", "--spend-cap", "5000"]);
  try {
    const fund = (await funding.listTools()).tools.find((t) => t.name === "campaigns_fund");
    assert.ok(
      fund && "dry_run" in (fund.inputSchema.properties ?? {}) && "amountCents" in (fund.inputSchema.properties ?? {}),
    );
  } finally {
    await funding.close();
  }
});
