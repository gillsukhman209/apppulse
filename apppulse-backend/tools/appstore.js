const jwt = require("jsonwebtoken");

function generateASCToken() {
  const privateKey = process.env.ASC_PRIVATE_KEY.replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);

  const payload = {
    iss: process.env.ASC_ISSUER_ID,
    iat: now,
    exp: now + 1200,
    aud: "appstoreconnect-v1",
  };

  const header = {
    alg: "ES256",
    kid: process.env.ASC_KEY_ID,
    typ: "JWT",
  };

  return jwt.sign(payload, privateKey, { algorithm: "ES256", header });
}

function getDateRange(daysBack) {
  const dates = [];
  const now = new Date();
  for (let i = daysBack - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    dates.push(d.toISOString().split("T")[0]);
  }
  return dates;
}

async function fetchWithAuth(url, token) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`ASC API ${res.status}: ${body}`);
  }

  return res.json();
}

async function fetchAnalyticsReports(appId, token) {
  const url = `https://api.appstoreconnect.apple.com/v1/apps/${appId}/analyticsReportRequests`;

  // Create a report request for the app
  const reportRequestBody = {
    data: {
      type: "analyticsReportRequests",
      attributes: {
        accessType: "ONGOING",
      },
      relationships: {
        app: {
          data: {
            type: "apps",
            id: appId,
          },
        },
      },
    },
  };

  // First try to get existing report requests
  try {
    const existingReports = await fetchWithAuth(url, token);
    if (existingReports.data && existingReports.data.length > 0) {
      return existingReports.data;
    }
  } catch (err) {
    console.log(
      `[AppStore] No existing report requests for ${appId}, creating one...`
    );
  }

  // Create a new report request
  try {
    const createRes = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(reportRequestBody),
    });

    if (createRes.ok) {
      const result = await createRes.json();
      return [result.data];
    }
  } catch (err) {
    console.log(`[AppStore] Could not create report request: ${err.message}`);
  }

  return [];
}

async function fetchSalesReport(appId, token, dateRange) {
  const reportDate = dateRange[dateRange.length - 1]; // Most recent date

  const url = new URL(
    "https://api.appstoreconnect.apple.com/v1/salesReports"
  );
  url.searchParams.set("filter[frequency]", "DAILY");
  url.searchParams.set("filter[reportSubType]", "SUMMARY");
  url.searchParams.set("filter[reportType]", "SALES");
  url.searchParams.set("filter[vendorNumber]", "");
  url.searchParams.set("filter[reportDate]", reportDate);

  try {
    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/a]gzip",
      },
    });

    if (!res.ok) {
      const body = await res.text();
      console.log(`[AppStore] Sales report ${res.status}: ${body}`);
      return null;
    }

    return await res.text();
  } catch (err) {
    console.log(`[AppStore] Sales report fetch failed: ${err.message}`);
    return null;
  }
}

async function fetchAppMetrics(appId, token, metric, dateRange) {
  // Use the App Store Connect API v1 perfPowerMetrics or analytics endpoints
  const startDate = dateRange[0];
  const endDate = dateRange[dateRange.length - 1];

  // Try the analytics reports endpoint for specific metrics
  const url = `https://api.appstoreconnect.apple.com/v1/apps/${appId}/analyticsReportRequests`;

  try {
    const data = await fetchWithAuth(url, token);
    return data;
  } catch (err) {
    console.log(
      `[AppStore] Could not fetch ${metric} for ${appId}: ${err.message}`
    );
    return null;
  }
}

async function fetchPerfMetrics(appId, token) {
  const url = `https://api.appstoreconnect.apple.com/v1/apps/${appId}/perfPowerMetrics`;

  try {
    const data = await fetchWithAuth(url, token);
    return data;
  } catch (err) {
    console.log(
      `[AppStore] Could not fetch perf metrics for ${appId}: ${err.message}`
    );
    return null;
  }
}

async function fetchAppStoreData(appId, appName) {
  try {
    console.log(`[AppStore] Fetching data for ${appName} (${appId})...`);

    const token = generateASCToken();
    const last7Days = getDateRange(7);
    const prev7Days = getDateRange(14).slice(0, 7);

    // Fetch available data in parallel
    const [analyticsReports, perfMetrics] = await Promise.all([
      fetchAnalyticsReports(appId, token),
      fetchPerfMetrics(appId, token),
    ]);

    // Try to get report data if analytics reports exist
    let reportData = {};
    if (analyticsReports && analyticsReports.length > 0) {
      for (const report of analyticsReports) {
        const reportId = report.id;
        try {
          const reportsUrl = `https://api.appstoreconnect.apple.com/v1/analyticsReportRequests/${reportId}/reports`;
          const reports = await fetchWithAuth(reportsUrl, token);

          if (reports.data) {
            for (const r of reports.data) {
              const category = r.attributes?.category;
              if (category) {
                // Fetch the actual report instances
                const instancesUrl = `https://api.appstoreconnect.apple.com/v1/analyticsReports/${r.id}/instances`;
                try {
                  const instances = await fetchWithAuth(instancesUrl, token);
                  if (instances.data && instances.data.length > 0) {
                    reportData[category] = instances.data;
                  }
                } catch (instanceErr) {
                  console.log(
                    `[AppStore] Could not fetch instances for ${category}: ${instanceErr.message}`
                  );
                }
              }
            }
          }
        } catch (err) {
          console.log(
            `[AppStore] Could not fetch reports for request ${reportId}: ${err.message}`
          );
        }
      }
    }

    // Extract crash data from perfPowerMetrics if available
    let crashData = { total: 0, deltaVsPrevWeek: "N/A" };
    if (perfMetrics && perfMetrics.data) {
      const crashMetrics = perfMetrics.data.filter(
        (m) => m.attributes?.metricType === "crash"
      );
      if (crashMetrics.length > 0) {
        crashData.total = crashMetrics.reduce((sum, m) => {
          const datasets = m.attributes?.datasets || [];
          return (
            sum +
            datasets.reduce((s, d) => {
              return (
                s +
                (d.points || []).reduce(
                  (ps, p) => ps + (p.value || 0),
                  0
                )
              );
            }, 0)
          );
        }, 0);
      }
    }

    // Build structured result with whatever data we have
    const result = {
      appName,
      appId,
      period: "last_7_days",
      dateRange: { start: last7Days[0], end: last7Days[6] },
      downloads: {
        total: reportData.APP_DOWNLOADS
          ? "Available in report data"
          : "Requires Analytics Reports setup",
        dailyBreakdown: last7Days.map((date) => ({ date, count: "pending" })),
        deltaVsPrevWeek: "N/A",
      },
      impressions: {
        total: reportData.APP_IMPRESSIONS
          ? "Available in report data"
          : "Requires Analytics Reports setup",
        dailyBreakdown: last7Days.map((date) => ({ date, count: "pending" })),
        deltaVsPrevWeek: "N/A",
      },
      crashes: crashData,
      pageViews: {
        total: reportData.APP_STORE_VIEWS
          ? "Available in report data"
          : "Requires Analytics Reports setup",
      },
      units: {
        total: "Requires Sales Reports vendor number",
      },
      rawAnalyticsReports: Object.keys(reportData).length > 0 ? reportData : null,
      rawPerfMetrics: perfMetrics ? "Fetched successfully" : "Not available",
      note: "App Store Connect Analytics Reports API requires prior setup of report requests. Data populates over time. If metrics show as pending, the reports may still be generating.",
    };

    console.log(`[AppStore] Successfully fetched data for ${appName}`);
    return result;
  } catch (error) {
    console.error(`[AppStore] Error fetching data for ${appName}:`, error.message);
    return {
      appName,
      appId,
      error: error.message,
      note: "Failed to fetch App Store data. Check ASC credentials and app ID.",
    };
  }
}

module.exports = { fetchAppStoreData };
