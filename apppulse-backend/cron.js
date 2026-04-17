const cron = require("node-cron");
const { runAnalysis } = require("./agent");
const { saveAnalysis } = require("./db");

function startCron() {
  // Run every day at 8:00 AM Pacific Time
  // node-cron uses system timezone, so we specify the timezone
  cron.schedule(
    "0 8 * * *",
    async () => {
      const timestamp = new Date().toISOString();
      console.log(`\n[Cron] Daily analysis started at ${timestamp}`);

      try {
        const { summary, rawData } = await runAnalysis();
        const id = saveAnalysis(summary, rawData);
        console.log(`[Cron] Daily analysis saved as #${id} at ${new Date().toISOString()}`);
      } catch (error) {
        console.error(`[Cron] Daily analysis failed at ${new Date().toISOString()}:`, error.message);
      }
    },
    {
      timezone: "America/Los_Angeles",
    }
  );

  console.log("[Cron] Scheduled daily analysis at 8:00 AM Pacific");
}

module.exports = { startCron };
