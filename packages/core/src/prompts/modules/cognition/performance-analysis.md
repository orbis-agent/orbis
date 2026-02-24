Analyze these agent performance patterns and suggest improvements.

Performance patterns (last 7 days):
{{pattern_summary}}

Generate actionable recommendations. Respond in JSON format (no markdown):
{
  "insights": [
    {
      "pattern": "What was observed",
      "recommendation": "Specific behavioral change to make",
      "priority": "high|medium|low"
    }
  ]
}

Rules:
- Focus on patterns with low scores or high failure rates
- Recommendations should be concrete and actionable
- Maximum 5 insights
- Priority: high = score < 0.5 or failure > 50%, medium = score 0.5-0.7, low = improvement opportunity