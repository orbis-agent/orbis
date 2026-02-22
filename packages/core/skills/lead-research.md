---
name: "Lead Research"
description: "Research a potential lead or business using Google Search and web scraping"
tools: ["google_search", "google_maps_search", "web_scrape"]
---

# Lead Research Skill

Follow these steps to research a lead:

## Step 1: Google Search
Use `google_search` with the company or person name to find:
- Official website
- Social media profiles
- News articles or press releases
- Review sites

## Step 2: Google Maps (for local businesses)
If it's a local business, use `google_maps_search` to find:
- Business address and phone
- Google rating and review count
- Business category/type
- Operating hours

## Step 3: Website Analysis
Use `web_scrape` on their website with `extract_type: "general"` to understand:
- What the company does
- Their value proposition
- Team size hints
- Recent blog posts or news

## Step 4: Contact Extraction
Use `web_scrape` with `extract_type: "contacts"` to find:
- Email addresses (support, sales, founder)
- Phone numbers
- Social media profiles
- Physical address

## Step 5: Compile Lead Profile
Organize findings into:
- **Company**: Name, website, industry, size estimate
- **Key People**: Names, roles, LinkedIn profiles
- **Contact Info**: Best email, phone, social
- **Notes**: Pain points, recent news, potential angle for outreach
