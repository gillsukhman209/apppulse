# AppPulse Backend

AI-powered iOS app analytics backend that uses the Claude Agent SDK to analyze data from App Store Connect and PostHog.

## Setup

1. Install dependencies:
```bash
cd apppulse-backend
npm install
```

2. Configure environment variables:
```bash
cp .env.example .env
# Edit .env with your actual credentials
```

Required credentials:
- `ANTHROPIC_API_KEY` - Claude API key
- `ASC_KEY_ID` - App Store Connect API key ID
- `ASC_ISSUER_ID` - App Store Connect issuer ID
- `ASC_PRIVATE_KEY` - App Store Connect private key (ES256)
- `POSTHOG_PERSONAL_KEY` - PostHog personal API key
- `POSTHOG_PROJECT_ID` - PostHog project ID

3. Start the server:
```bash
npm start
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Health check |
| POST | `/analyze` | Run a new AI analysis |
| GET | `/latest` | Get the most recent analysis |
| GET | `/history` | Get last 30 analyses |

## How It Works

1. The iOS app calls `POST /analyze`
2. The Claude Agent SDK autonomously calls tools to fetch data from App Store Connect and PostHog
3. Claude analyzes the data and returns structured insights
4. Results are saved to SQLite and returned to the app
5. A daily cron job runs the analysis at 8 AM Pacific

## Apps Tracked

- **StepTok** (ID: 6756244374) - Social media blocker
- **Aura** (ID: 6761285033) - Gamified habit tracker
