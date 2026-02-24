Score this agent turn's performance.

User asked: {{user_message}}
Tools used:
{{tool_summary}}
Agent responded: {{assistant_response}}

Respond in this exact JSON format (no markdown, no extra text):
{
  "score": 0.85,
  "taskType": "data_retrieval",
  "reasoning": "Brief explanation of the score",
  "lessonsLearned": ["Lesson if score < 0.8, otherwise empty array"],
  "toolPerformance": [{"tool": "tool_name", "success": true, "note": "optional"}]
}