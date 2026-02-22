---
name: "Market Research"
description: "Research a market or industry using web search and data extraction"
tools: ["google_search", "web_scrape"]
---

# Market Research Skill

Follow these steps to research a market:

## Step 1: Market Overview
Use `google_search` with queries like:
- "{market} market size 2024 2025"
- "{market} industry trends"
- "{market} key players"

## Step 2: Key Players
For each major player found, use `web_scrape` with `extract_type: "general"` to understand:
- Their product offerings
- Positioning and messaging
- Apparent target audience

## Step 3: Pricing Research
Use `web_scrape` with `extract_type: "products"` on competitor sites to gather:
- Price points
- Pricing models (subscription, one-time, freemium)
- Feature tiers

## Step 4: Trend Analysis
Use `google_search` for:
- "{market} trends 2025"
- "{market} challenges"
- "{market} opportunities"

## Step 5: Compile Report
Create a structured market overview:
- **Market Size**: Estimated TAM/SAM based on search results
- **Key Players**: Top 5-10 competitors with brief descriptions
- **Pricing Landscape**: Range of prices and common models
- **Trends**: What's growing, what's declining
- **Opportunities**: Gaps in the market, underserved segments
- **Sources**: URLs of key sources used
