Based on this user's recent activity, suggest proactive actions.

Recent conversations (last 24h):
{{activity_summary}}
{{stalled_summary}}
{{sentinel_context}}

Generate helpful, non-intrusive suggestions. Respond in JSON format (no markdown):
{
  "suggestions": [
    {
      "type": "follow_up|reminder|insight|recommendation",
      "title": "Short title",
      "body": "Detailed suggestion",
      "priority": "low|medium|high"
    }
  ]
}

Rules:
- Maximum 3 suggestions
- Only suggest if there's a clear reason
- Prioritize actionable suggestions
- Don't repeat what the user already knows
- If nothing to suggest, return empty array