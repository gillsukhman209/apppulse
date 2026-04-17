require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { runAnalysis } = require("./agent");
const { saveAnalysis, getLatestAnalysis, getAnalysisHistory } = require("./db");
const { startCron } = require("./cron");
const { fetchPostHogData, fetchFunnel, fetchRetention } = require("./tools/posthog");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Run a new analysis
app.post("/analyze", async (req, res) => {
  console.log("[Server] POST /analyze - Starting analysis...");

  try {
    const { summary, rawData } = await runAnalysis();
    const id = saveAnalysis(summary, rawData);

    res.json({
      success: true,
      id,
      summary,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[Server] Analysis failed:", error.message);
    res.status(500).json({
      success: false,
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// Get the most recent analysis
app.get("/latest", (req, res) => {
  try {
    const analysis = getLatestAnalysis();

    if (!analysis) {
      return res.json({
        success: true,
        data: null,
        message: "No analyses yet. Trigger one via POST /analyze.",
      });
    }

    res.json({
      success: true,
      data: analysis,
    });
  } catch (error) {
    console.error("[Server] Error fetching latest:", error.message);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// Get analysis history
app.get("/history", (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 30;
    const analyses = getAnalysisHistory(limit);

    res.json({
      success: true,
      count: analyses.length,
      data: analyses,
    });
  } catch (error) {
    console.error("[Server] Error fetching history:", error.message);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

// Get raw metrics for visual dashboard
app.get("/metrics", async (req, res) => {
  console.log("[Server] GET /metrics - Fetching raw metrics...");

  try {
    const [overview, funnel, retention] = await Promise.all([
      fetchPostHogData(),
      fetchFunnel(),
      fetchRetention(),
    ]);

    // Process DAU into clean array
    const dauData = [];
    const dauResults = overview.dailyActiveUsers?.data;
    if (Array.isArray(dauResults) && dauResults.length > 0) {
      const series = dauResults[0];
      const days = series.days || series.labels || [];
      const counts = series.data || series.count || [];
      for (let i = 0; i < days.length; i++) {
        dauData.push({ date: days[i], value: counts[i] || 0 });
      }
    }

    // Process installs into clean array
    const installsData = [];
    const installResults = overview.newInstalls?.data;
    if (Array.isArray(installResults) && installResults.length > 0) {
      const series = installResults[0];
      const days = series.days || series.labels || [];
      const counts = series.data || series.count || [];
      for (let i = 0; i < days.length; i++) {
        installsData.push({ date: days[i], value: counts[i] || 0 });
      }
    }

    // Process sessions into clean array
    const sessionsData = [];
    const sessionResults = overview.sessionCount?.data;
    if (Array.isArray(sessionResults) && sessionResults.length > 0) {
      const series = sessionResults[0];
      const days = series.days || series.labels || [];
      const counts = series.data || series.count || [];
      for (let i = 0; i < days.length; i++) {
        sessionsData.push({ date: days[i], value: counts[i] || 0 });
      }
    }

    // Process funnel into clean steps
    const funnelSteps = [];
    if (Array.isArray(funnel.steps)) {
      for (const step of funnel.steps) {
        funnelSteps.push({
          name: cleanEventName(step.event),
          count: step.count || 0,
        });
      }
    }

    // Process retention
    const retentionData = {
      day1: parsePercent(retention.day1),
      day3: parsePercent(retention.day3),
      day7: parsePercent(retention.day7),
    };

    // Calculate summary numbers
    const totalDAU = dauData.length > 0 ? dauData[dauData.length - 1].value : 0;
    const totalInstalls = installsData.reduce((sum, d) => sum + d.value, 0);
    const totalSessions = sessionsData.reduce((sum, d) => sum + d.value, 0);

    // Week-over-week DAU change
    const week1DAU = dauData.slice(0, 7).reduce((s, d) => s + d.value, 0) / Math.max(dauData.slice(0, 7).length, 1);
    const week2DAU = dauData.slice(7).reduce((s, d) => s + d.value, 0) / Math.max(dauData.slice(7).length, 1);
    const dauChange = week1DAU > 0 ? ((week2DAU - week1DAU) / week1DAU * 100) : 0;

    res.json({
      success: true,
      summary: {
        dau: totalDAU,
        dauChange: Math.round(dauChange),
        installs14d: totalInstalls,
        sessions7d: totalSessions,
        retentionDay1: retentionData.day1,
        retentionDay7: retentionData.day7,
      },
      charts: {
        dau: dauData,
        installs: installsData,
        sessions: sessionsData,
      },
      funnel: funnelSteps,
      retention: retentionData,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[Server] Metrics failed:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

function cleanEventName(name) {
  return (name || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace("Prepaywall Page Viewed", "Prepaywall")
    .replace("Onboarding Page Viewed", "Onboarding")
    .replace("Paywall Shown", "Paywall")
    .replace("Subscription Active", "Subscribed");
}

function parsePercent(str) {
  if (!str || str === "N/A") return 0;
  return parseFloat(str.replace("%", "")) || 0;
}

// Start server
app.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`  AppPulse Backend running on port ${PORT}`);
  console.log(`========================================`);
  console.log(`  Endpoints:`);
  console.log(`    GET  /health   - Health check`);
  console.log(`    POST /analyze  - Run new analysis`);
  console.log(`    GET  /latest   - Get latest analysis`);
  console.log(`    GET  /metrics  - Get raw metrics for dashboard`);
  console.log(`    GET  /history  - Get analysis history`);
  console.log(`========================================\n`);

  // Start the daily cron job
  startCron();
});
