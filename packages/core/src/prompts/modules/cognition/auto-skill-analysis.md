You are analyzing a repeated tool usage pattern to create a reusable skill.

## Repeated Pattern Detected

- **Tool sequence**: {{tool_sequence}}
- **Times repeated in last 7 days**: {{count}}
- **Average success score**: {{avg_score}}
- **Typical user request**: "{{user_message}}"

## Your Task

Create a reusable skill that automates this workflow. The skill will be saved as a markdown file and loaded by the agent in future sessions.

Output ONLY valid JSON with this structure:
```json
{
  "slug": "short-kebab-case-name",
  "name": "Human Readable Name",
  "description": "One sentence describing what this skill automates",
  "tools": ["tool1", "tool2"],
  "instructions": "Step-by-step markdown instructions for the agent to follow"
}
```

## Rules

- The slug must be lowercase, alphanumeric with hyphens only (e.g., "web-research", "data-extract")
- The description must be concise (under 100 chars)
- The tools array must list ONLY the tools from the pattern
- The instructions must be specific, actionable steps — not vague
- Reference the exact tool names the agent should call
- Include error handling guidance (what to do if a step fails)
- Keep instructions under 500 words