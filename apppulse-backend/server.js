require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { runAnalysis } = require("./agent");
const { saveAnalysis, getLatestAnalysis, getAnalysisHistory } = require("./db");
const { startCron } = require("./cron");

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

// Start server
app.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`  AppPulse Backend running on port ${PORT}`);
  console.log(`========================================`);
  console.log(`  Endpoints:`);
  console.log(`    GET  /health   - Health check`);
  console.log(`    POST /analyze  - Run new analysis`);
  console.log(`    GET  /latest   - Get latest analysis`);
  console.log(`    GET  /history  - Get analysis history`);
  console.log(`========================================\n`);

  // Start the daily cron job
  startCron();
});
