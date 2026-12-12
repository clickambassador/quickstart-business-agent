// A business agent with two jobs:
//
//   npm run agent -- draft examples/brief.md
//       Drafts a campaign from a product brief. Read-only by default: it shows the campaign it would create.
//       --write      creates it as a draft (invisible to creators, moves no money) and dry-runs publishing it
//       --publish    may then publish it for real, if the dry run passed
//       --fund --spend-cap 200000   may fund it, up to the cap in integer cents (here 2,000.00), dry run first
//
//   npm run agent -- review "Summer clips" --criteria examples/criteria.md
//       Reviews the creators waiting for an answer against your criteria and drafts a reply to each.
//       --write      may approve the applicants who clearly meet the criteria
//       Declining an applicant and sending a message are always left to you: the replies are drafts.
//
//   --stdio   the local MCP package instead of the hosted server
//
// Needs CLICKAMBASSADOR_API_KEY (an organization token, ca_org_...) and Anthropic credentials (ANTHROPIC_API_KEY).
// What each flag unlocks is decided in code: see src/policy.ts.
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { type RunOptions, run } from "./run.js";

const COMMON = `You are an agent acting for one business on Click Ambassador, a marketplace where businesses run clipping campaigns (paid per verified view) and ambassador campaigns (paid per referral outcome) and creators join, publish and get paid. You work only through the Click Ambassador tools. Call me_get first to see whom you act as and what the token may do.

Money is integer cents next to a currency: 2,000.00 USD is budgetCents 200000. Never send a float, and quote amounts exactly.
If a tool call is refused, do not try to get around it; say what was refused and why. Finish with a short report that states what you read, what you changed (or that you changed nothing), and what is left for a person to do.`;

export const draftPrompt = (o: RunOptions) => `${COMMON}

Your job: turn the product brief into one campaign.
1. Look at the organization's brands and existing campaigns so the new one fits and does not duplicate one.
2. Decide the type (clipping or ambassador), platforms, access mode, eligibility, budget and pay from the brief. Where the brief leaves something open, choose a sensible default and say so.
3. Show the exact input you would send to campaigns_create, as JSON.
${
  o.write
    ? `4. Create it with campaigns_create. A new campaign is a draft: invisible to creators, and no money moves.
5. Call campaigns_publish with dry_run: true and report what the API answered: ready, or what is missing.`
    : "4. Do not create it: this run is read-only, and campaigns_create will be refused. Say that --write would create the draft and dry-run publishing it."
}
${o.fund ? `6. You may fund the campaign with campaigns_fund, at most ${o.spendCapCents} cents in total for this run. Call it with dry_run: true first and report the answer before the real call.` : "Do not fund the campaign: funding is off in this run."}
${o.publish ? "7. If the publish dry run passed, you may publish the campaign for real. Never publish when the dry run failed." : "Do not publish the campaign for real: publishing is off in this run."}`;

export const reviewPrompt = (o: RunOptions) => `${COMMON}

Your job: review the creators waiting for an answer on one campaign, against the criteria given.
1. Find the campaign by the name or id given (campaigns_list, campaigns_get).
2. List who is waiting: participations_list for that campaign with status "applied", and again with status "pending_approval". Read each creator's profile where it helps.
3. For each applicant give a verdict: approve, decline, or needs a person. One or two sentences of reasons, tied to the criteria. Judge only on what the criteria ask; if the data does not show it, the verdict is "needs a person".
4. Draft a short, friendly reply to each applicant: a welcome with the next step for an approval, a respectful decline that names the reason. These are drafts for a person to send. Do not send messages and do not decline anyone: both will be refused.
${o.write ? '5. You may approve, with participations_approve, the applicants whose verdict is a clear "approve". Leave everyone else untouched.' : "5. Do not approve anyone: this run is read-only, and an approval will be refused. Say that --write would approve the clear passes."}`;

/** What this agent never does, whatever the flags: declining people and sending messages stay with a person. */
export const REFUSE = [
  "participations.reject",
  "participations.suspend",
  "messages.send",
  "conversations.start",
  "invitations.create",
];

const text = (value: string) => (existsSync(value) ? readFileSync(value, "utf8") : value);

export function parseArgs(argv: string[]): { task: string; systemPrompt: string; options: RunOptions } {
  const usage =
    'Usage: npm run agent -- draft <brief file or text> [--write] [--publish] [--fund --spend-cap <cents>] [--stdio]\n       npm run agent -- review "<campaign name or id>" --criteria <file or text> [--write] [--stdio]';
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--spend-cap" || arg === "--criteria") values[arg] = argv[++i] ?? "";
    else if (["--write", "--publish", "--fund", "--stdio"].includes(arg)) flags.add(arg);
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}.\n${usage}`);
    else words.push(arg);
  }
  const [mode, ...rest] = words;
  const subject = rest.join(" ").trim();
  if ((mode !== "draft" && mode !== "review") || !subject) throw new Error(usage);

  const options: RunOptions = {
    audience: "business",
    write: flags.has("--write"),
    stdio: flags.has("--stdio"),
    refuse: REFUSE,
  };
  if (mode === "review") {
    if (flags.has("--publish") || flags.has("--fund"))
      throw new Error("review takes no --publish or --fund: it only reads, drafts replies and (with --write) approves");
    if (!values["--criteria"]) throw new Error(`review needs --criteria.\n${usage}`);
    return {
      task: `Campaign: ${subject}\n\nCriteria:\n${text(values["--criteria"])}`,
      systemPrompt: reviewPrompt(options),
      options,
    };
  }
  if (flags.has("--fund")) {
    // The cap is integer cents, written out in full: "2000.00" or "2e3" are refused, not guessed at.
    if (!/^[1-9]\d*$/.test(values["--spend-cap"] ?? ""))
      throw new Error("--fund needs --spend-cap <cents>, a whole number of cents: --spend-cap 200000 is 2,000.00");
    Object.assign(options, { fund: true, spendCapCents: Number(values["--spend-cap"]) });
  } else if (values["--spend-cap"] !== undefined) throw new Error("--spend-cap does nothing without --fund");
  if ((flags.has("--publish") || flags.has("--fund")) && !options.write)
    throw new Error(
      "--publish and --fund need --write: there is no campaign to publish or fund until the draft is created",
    );
  if (flags.has("--publish")) options.publish = true;
  return { task: `Product brief:\n\n${text(subject)}`, systemPrompt: draftPrompt(options), options };
}

export const banner = (o: RunOptions) =>
  `Business agent: ${o.write ? "may create drafts and approve applicants" : "read-only"}; publishing ${o.publish ? "ON" : "off"}; funding ${o.fund ? `ON, at most ${o.spendCapCents} cents` : "off"}.\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { task, systemPrompt, options } = parseArgs(process.argv.slice(2));
    console.log(banner(options));
    await run(task, systemPrompt, options); // prints as it goes; returns the report
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
