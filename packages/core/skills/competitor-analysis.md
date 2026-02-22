---
name: "Competitor Analysis"
description: "Analyze a competitor's website, products, pricing, and online presence"
tools: ["web_scrape", "google_search"]
---

# Competitor Analysis Skill

Follow these steps to analyze a competitor:

## Step 1: Website Overview
Use `web_scrape` with `extract_type: "general"` on the competitor's URL to get:
- Page title and description
- Main headings (value proposition, key messages)
- Overall content structure

## Step 2: Product/Pricing Analysis
Use `web_scrape` with `extract_type: "products"` to extract:
- Product names and prices
- Product categories
- Pricing tiers (if SaaS)

## Step 3: SEO & Technical Analysis
Use `web_scrape` with `extract_type: "meta"` to extract:
- Meta tags (title, description, keywords)
- Open Graph data
- JSON-LD structured data
- Technology hints (generator meta tag)

## Step 4: Contact Information
Use `web_scrape` with `extract_type: "contacts"` to find:
- Email addresses
- Phone numbers
- Social media links
- Physical address

## Step 5: Compile Report
Summarize all findings in a structured format:
- **Company Overview**: What they do, value proposition
- **Products/Pricing**: What they offer and at what price points
- **Online Presence**: Social media, SEO quality
- **Contact Info**: How to reach them
- **Key Takeaways**: Strengths, weaknesses, opportunities
