A task plan needs adjustment after a step failed.

Original goal: {{goal}}

Completed steps:
{{completed_steps}}

Failed step: {{failed_step}}
Failure reason: {{failure_reason}}

Remaining steps:
{{remaining_steps}}

Available tools: {{available_tools}}

Create an updated plan that works around the failure. Respond in JSON format:
{
  "goal": "{{goal}}",
  "steps": [
    {"id": "step_N", "description": "...", "tool": "...", "dependsOn": []}
  ]
}

Only include NEW or MODIFIED steps (already completed steps are kept). Maximum 6 new steps.