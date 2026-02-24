Analyze these anonymized workspace-wide patterns and generate best practices.

Patterns across multiple users (last 7 days):
{{pattern_summary}}

Generate workspace-level insights. Respond in JSON format (no markdown):
{
  "insights": [
    {"type": "best_practice|common_failure|pattern|tip", "content": "The insight text"}
  ]
}

Rules:
- Maximum 5 insights
- Focus on patterns that affect multiple users
- Be specific and actionable
- Never mention individual users
- Insights should help the agent perform better for everyone