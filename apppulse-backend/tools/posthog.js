const POSTHOG_BASE_URL = "https://us.posthog.com/api";

function getHeaders() {
  return {
    Authorization: `Bearer ${process.env.POSTHOG_PERSONAL_KEY}`,
    "Content-Type": "application/json",
  };
}

function getProjectUrl(path = "") {
  return `${POSTHOG_BASE_URL}/projects/${process.env.POSTHOG_PROJECT_ID}${path}`;
}

async function posthogQuery(queryPayload) {
  const url = getProjectUrl("/query");
  const res = await fetch(url, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ query: queryPayload }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`PostHog API ${res.status}: ${body}`);
  }

  return res.json();
}

async function fetchPostHogData() {
  try {
    console.log("[PostHog] Fetching overview data...");

    // Fetch top 20 events by count (last 7 days)
    const topEventsQuery = {
      kind: "EventsQuery",
      select: ["event", "count()"],
      after: "-7d",
      orderBy: ["count() DESC"],
      limit: 20,
    };

    // Fetch daily active users (last 14 days)
    const dauQuery = {
      kind: "TrendsQuery",
      series: [
        {
          kind: "EventsNode",
          event: null, // all events
          math: "dau",
        },
      ],
      dateRange: {
        date_from: "-14d",
        date_to: "now",
      },
      interval: "day",
    };

    // Fetch new installs via "Application Installed" event (last 14 days)
    const installsQuery = {
      kind: "TrendsQuery",
      series: [
        {
          kind: "EventsNode",
          event: "Application Installed",
          math: "total",
        },
      ],
      dateRange: {
        date_from: "-14d",
        date_to: "now",
      },
      interval: "day",
    };

    // Fetch session count (last 7 days)
    const sessionsQuery = {
      kind: "TrendsQuery",
      series: [
        {
          kind: "EventsNode",
          event: "$session_start",
          math: "total",
        },
      ],
      dateRange: {
        date_from: "-7d",
        date_to: "now",
      },
      interval: "day",
    };

    const [topEvents, dau, installs, sessions] = await Promise.all([
      posthogQuery(topEventsQuery),
      posthogQuery(dauQuery),
      posthogQuery(installsQuery),
      posthogQuery(sessionsQuery),
    ]);

    const result = {
      topEvents: {
        description: "Top 20 events by count (last 7 days)",
        data: topEvents.results || topEvents.columns
          ? { columns: topEvents.columns, results: topEvents.results }
          : topEvents,
      },
      dailyActiveUsers: {
        description: "Daily active users (last 14 days)",
        data: dau.results || dau,
      },
      newInstalls: {
        description: "New installs via Application Installed event (last 14 days)",
        data: installs.results || installs,
      },
      sessionCount: {
        description: "Session count (last 7 days)",
        data: sessions.results || sessions,
      },
    };

    console.log("[PostHog] Successfully fetched overview data");
    return result;
  } catch (error) {
    console.error("[PostHog] Error fetching overview data:", error.message);
    return {
      error: error.message,
      note: "Failed to fetch PostHog data. Check API key and project ID.",
    };
  }
}

async function fetchFunnel() {
  try {
    console.log("[PostHog] Fetching funnel data...");

    const funnelQuery = {
      kind: "FunnelsQuery",
      series: [
        {
          kind: "EventsNode",
          event: "onboarding_page_viewed",
        },
        {
          kind: "EventsNode",
          event: "prepaywall_page_viewed",
        },
        {
          kind: "EventsNode",
          event: "paywall_shown",
        },
        {
          kind: "EventsNode",
          event: "subscription_active",
        },
      ],
      dateRange: {
        date_from: "-14d",
        date_to: "now",
      },
      funnelWindowInterval: 14,
      funnelWindowIntervalUnit: "day",
    };

    const data = await posthogQuery(funnelQuery);

    // Parse funnel results into structured format
    const funnelSteps = [];
    const results = data.results || data;

    if (Array.isArray(results) && results.length > 0) {
      const steps = Array.isArray(results[0]) ? results[0] : results;
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        funnelSteps.push({
          step: i + 1,
          event: step.name || step.action_id || `Step ${i + 1}`,
          count: step.count || 0,
          conversionRate: step.conversion_rate
            ? `${(step.conversion_rate * 100).toFixed(1)}%`
            : step.converted_people_url
              ? "See PostHog dashboard"
              : "N/A",
          dropOff: step.droppedOff || step.dropped_off || 0,
        });
      }
    }

    const result = {
      description: "Onboarding → Prepaywall → Paywall → Subscription funnel (last 14 days)",
      steps: funnelSteps.length > 0 ? funnelSteps : "No funnel data available - events may not be tracked yet",
      raw: data,
    };

    console.log("[PostHog] Successfully fetched funnel data");
    return result;
  } catch (error) {
    console.error("[PostHog] Error fetching funnel data:", error.message);
    return {
      error: error.message,
      note: "Failed to fetch funnel data. Check that funnel events are being tracked.",
    };
  }
}

async function fetchRetention() {
  try {
    console.log("[PostHog] Fetching retention data...");

    const retentionQuery = {
      kind: "RetentionQuery",
      retentionFilter: {
        retentionType: "retention_first_time",
        totalIntervals: 8,
        period: "Day",
        targetEntity: {
          id: "Application Installed",
          type: "events",
        },
        returningEntity: {
          id: null, // any event
          type: "events",
        },
      },
      dateRange: {
        date_from: "-14d",
        date_to: "now",
      },
    };

    const data = await posthogQuery(retentionQuery);

    // Parse retention data into day 1, 3, 7 format
    const retention = {
      description: "Retention cohorts based on Application Installed (last 14 days)",
      day1: "N/A",
      day3: "N/A",
      day7: "N/A",
    };

    const results = data.results || data;
    if (Array.isArray(results) && results.length > 0) {
      // Aggregate across cohorts
      let totalUsers = 0;
      let day1Retained = 0;
      let day3Retained = 0;
      let day7Retained = 0;

      for (const cohort of results) {
        const values = cohort.values || [];
        if (values.length > 0) {
          const cohortSize = values[0]?.count || 0;
          totalUsers += cohortSize;

          if (values.length > 1) day1Retained += values[1]?.count || 0;
          if (values.length > 3) day3Retained += values[3]?.count || 0;
          if (values.length > 7) day7Retained += values[7]?.count || 0;
        }
      }

      if (totalUsers > 0) {
        retention.day1 = `${((day1Retained / totalUsers) * 100).toFixed(1)}%`;
        retention.day3 = `${((day3Retained / totalUsers) * 100).toFixed(1)}%`;
        retention.day7 = `${((day7Retained / totalUsers) * 100).toFixed(1)}%`;
        retention.totalUsersInCohorts = totalUsers;
      }
    }

    retention.raw = data;

    console.log("[PostHog] Successfully fetched retention data");
    return retention;
  } catch (error) {
    console.error("[PostHog] Error fetching retention data:", error.message);
    return {
      error: error.message,
      note: "Failed to fetch retention data. Check that Application Installed events are being tracked.",
    };
  }
}

module.exports = { fetchPostHogData, fetchFunnel, fetchRetention };
