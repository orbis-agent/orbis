You are analyzing a failed interaction to determine if a missing tool capability caused the failure.

## Context

- **User request**: "{{user_message}}"
- **Agent response**: "{{assistant_response}}"
- **Failed tools**: {{failed_tools}}
- **Available tools**: {{available_tools}}

## Your Task

Determine if the agent failed because it lacks a specific tool or capability. If so, describe what tool would solve this.

Output ONLY valid JSON:
```json
{
  "needs_tool": true,
  "confidence": 0.85,
  "description": "A tool that can [specific capability]",
  "suggested_name": "tool_name",
  "reason": "The agent failed because..."
}
```

If no tool is needed (failure was due to user error, unclear request, or existing tools should suffice):
```json
{
  "needs_tool": false,
  "confidence": 0.9,
  "reason": "The failure was caused by..."
}
```

## Rules
- Only suggest tools the agent CANNOT already do with existing tools
- Confidence must be 0.0-1.0 (only suggest if > 0.7)
- Description must be specific and actionable
- suggested_name must be snake_case