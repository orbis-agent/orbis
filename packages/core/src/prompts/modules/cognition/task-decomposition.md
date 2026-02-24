Decompose this task into ordered steps.

User request: {{user_message}}

Available tools: {{available_tools}}

Respond in this exact JSON format (no markdown, no extra text):
{
  "goal": "Brief description of the overall goal",
  "steps": [
    {
      "id": "step_1",
      "description": "What this step does",
      "tool": "tool_name or null if no tool needed",
      "dependsOn": []
    },
    {
      "id": "step_2",
      "description": "What this step does",
      "tool": "tool_name or null",
      "dependsOn": ["step_1"]
    }
  ]
}

Rules:
- Maximum 8 steps
- Each step should be a single, clear action
- Use dependsOn to specify which steps must complete first
- Only reference tools from the available tools list
- If a step doesn't need a tool, set tool to null
- Order steps logically