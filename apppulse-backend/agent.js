const {
  query,
  tool,
  createSdkMcpServer,
} = require("@anthropic-ai/claude-agent-sdk");
const { fetchAppStoreData } = require("./tools/appstore");
const { fetchPostHogData, fetchFunnel, fetchRetention } = require("./tools/posthog");

const SYSTEM_PROMPT = `You are AppPulse, a sharp and direct analytics analyst for an indie iOS developer named Sukhman who builds consumer apps. He has two main apps: StepTok (a social media blocker that locks apps until users hit a daily step goal) and Aura (a gamified habit tracker). Your job is to analyze his app data and give him brutally honest, specific, actionable insights. Do not give generic advice. Every insight must be tied to a specific number from the data. Structure your response in these exact sections:

🔴 WHAT'S BROKEN — the single most urgent problem right now with specific numbers
📈 WHAT'S WORKING — what is performing well that he should double down on
🔍 WHAT CHANGED — anything that moved significantly vs last week
💡 ONE THING TO DO TODAY — a single specific action he can take today, not a vague suggestion
⚠️ WATCH LIST — metrics that aren't critical yet but are trending in the wrong direction`;

const USER_PROMPT = `Analyze all available data for StepTok and Aura. Call all the tools you need, think carefully about what the numbers mean in context, identify the most important patterns, and give Sukhman your full analysis.`;

// Define MCP tools for the agent
const fetchAppStoreStepTokTool = tool(
  "fetch_appstore_steptok",
  "Fetch App Store Connect data for StepTok (social media blocker app). Returns downloads, impressions, crashes, and page views for the last 7 days.",
  {},
  async () => {
    console.log("[Agent] Tool called: fetch_appstore_steptok");
    try {
      const data = await fetchAppStoreData("6756244374", "StepTok");
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error fetching StepTok App Store data: ${error.message}` }],
        isError: true,
      };
    }
  }
);

const fetchAppStoreAuraTool = tool(
  "fetch_appstore_aura",
  "Fetch App Store Connect data for Aura (gamified habit tracker app). Returns downloads, impressions, crashes, and page views for the last 7 days.",
  {},
  async () => {
    console.log("[Agent] Tool called: fetch_appstore_aura");
    try {
      const data = await fetchAppStoreData("6761285033", "Aura");
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error fetching Aura App Store data: ${error.message}` }],
        isError: true,
      };
    }
  }
);

const fetchPostHogOverviewTool = tool(
  "fetch_posthog_overview",
  "Fetch PostHog overview analytics: top 20 events by count, daily active users, new installs, and session count.",
  {},
  async () => {
    console.log("[Agent] Tool called: fetch_posthog_overview");
    try {
      const data = await fetchPostHogData();
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error fetching PostHog overview: ${error.message}` }],
        isError: true,
      };
    }
  }
);

const fetchPostHogFunnelTool = tool(
  "fetch_posthog_funnel",
  "Fetch PostHog funnel data: onboarding → prepaywall → paywall → subscription conversion funnel with drop-off rates.",
  {},
  async () => {
    console.log("[Agent] Tool called: fetch_posthog_funnel");
    try {
      const data = await fetchFunnel();
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error fetching PostHog funnel: ${error.message}` }],
        isError: true,
      };
    }
  }
);

const fetchPostHogRetentionTool = tool(
  "fetch_posthog_retention",
  "Fetch PostHog retention data: day 1, day 3, and day 7 retention cohorts for users who triggered Application Installed.",
  {},
  async () => {
    console.log("[Agent] Tool called: fetch_posthog_retention");
    try {
      const data = await fetchRetention();
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return {
        content: [{ type: "text", text: `Error fetching PostHog retention: ${error.message}` }],
        isError: true,
      };
    }
  }
);

// Create MCP server with all tools
const appPulseMcpServer = createSdkMcpServer({
  name: "apppulse-tools",
  version: "1.0.0",
  tools: [
    fetchAppStoreStepTokTool,
    fetchAppStoreAuraTool,
    fetchPostHogOverviewTool,
    fetchPostHogFunnelTool,
    fetchPostHogRetentionTool,
  ],
});

async function runAnalysis() {
  console.log("[Agent] Starting analysis...");
  console.log("[Agent] Initializing Claude Agent SDK...");

  try {
    const conversation = query({
      prompt: USER_PROMPT,
      options: {
        systemPrompt: SYSTEM_PROMPT,
        apiKey: process.env.ANTHROPIC_API_KEY,
        model: "claude-sonnet-4-6",
        maxTurns: 15,
        tools: [],
        mcpServers: {
          "apppulse-tools": appPulseMcpServer,
        },
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
      },
    });

    let resultText = "";
    let rawData = {};

    for await (const message of conversation) {
      if (message.type === "assistant") {
        // Extract text from assistant message content blocks
        const textBlocks = (message.message?.content || []).filter(
          (block) => block.type === "text"
        );
        for (const block of textBlocks) {
          if (block.text) {
            resultText = block.text; // Keep the latest text response
          }
        }

        // Track tool use
        const toolUseBlocks = (message.message?.content || []).filter(
          (block) => block.type === "tool_use"
        );
        for (const block of toolUseBlocks) {
          console.log(`[Agent] Using tool: ${block.name}`);
        }
      }

      if (message.type === "result") {
        console.log(`[Agent] Analysis complete. Turns: ${message.num_turns}, Cost: $${message.total_cost_usd?.toFixed(4)}`);
        if (message.result) {
          resultText = message.result;
        }
        rawData = {
          turns: message.num_turns,
          cost: message.total_cost_usd,
          duration_ms: message.duration_ms,
        };
      }
    }

    if (!resultText) {
      throw new Error("Agent returned no text response");
    }

    console.log("[Agent] Analysis finished successfully");
    return { summary: resultText, rawData };
  } catch (error) {
    console.error("[Agent] Analysis failed:", error.message);
    throw error;
  }
}

module.exports = { runAnalysis };
