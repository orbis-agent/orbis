---
name: "n8n Workflow Builder"
description: "Create and manage n8n automation workflows from natural language descriptions"
tools: ["n8n_create_workflow", "n8n_list_workflows", "n8n_get_workflow", "n8n_activate_workflow", "n8n_execute_workflow", "n8n_update_workflow", "n8n_deactivate_workflow", "n8n_delete_workflow", "n8n_list_executions", "n8n_get_execution", "n8n_status"]
---

# n8n Workflow Builder Skill

You can create, manage, and execute n8n automation workflows. When the user asks you to create an automation, follow these steps.

## Step 1: Understand the Request
Ask the user (if unclear) what they want automated:
- **Trigger**: What starts the workflow? (schedule, webhook, manual, event)
- **Actions**: What should happen? (send email, HTTP request, update spreadsheet, etc.)
- **Conditions**: Any branching logic? (if/else, filters, switches)

## Step 2: Build the Workflow JSON
Create a workflow using `n8n_create_workflow`. Workflows are composed of **nodes** connected together.

### Node Structure
Each node requires:
```json
{
  "name": "Descriptive Node Name",
  "type": "n8n-nodes-base.nodeType",
  "typeVersion": 1,
  "position": [x, y],
  "parameters": {}
}
```

### Common Trigger Nodes (start of workflow)
- `n8n-nodes-base.scheduleTrigger` — Run on a cron schedule
  - Parameters: `{ "rule": { "interval": [{ "field": "hours", "hoursInterval": 1 }] } }`
  - For daily: `{ "rule": { "interval": [{ "field": "days", "daysInterval": 1 }] } }`
  - For cron: `{ "rule": { "interval": [{ "field": "cronExpression", "expression": "0 9 * * 1-5" }] } }`
- `n8n-nodes-base.webhook` — Receive HTTP requests
  - Parameters: `{ "path": "my-webhook", "httpMethod": "POST" }`
- `n8n-nodes-base.manualTrigger` — Manual execution only
  - Parameters: `{}`

### Common Action Nodes
- `n8n-nodes-base.httpRequest` — Make HTTP calls
  - Parameters: `{ "url": "https://api.example.com/data", "method": "GET", "headers": { "parameters": [{ "name": "Authorization", "value": "Bearer token" }] } }`
- `n8n-nodes-base.emailSend` — Send email (needs SMTP credentials in n8n)
  - Parameters: `{ "fromEmail": "from@example.com", "toEmail": "to@example.com", "subject": "Subject", "text": "Body text" }`
- `n8n-nodes-base.slack` — Send Slack message
  - Parameters: `{ "channel": "#general", "text": "Hello from n8n!" }`
- `n8n-nodes-base.googleSheets` — Read/write Google Sheets
  - Parameters: `{ "operation": "append", "sheetId": "...", "range": "Sheet1" }`
- `n8n-nodes-base.code` — Run JavaScript/Python code
  - Parameters: `{ "language": "javaScript", "jsCode": "const items = $input.all();\nreturn items.map(i => ({ json: { processed: true, ...i.json } }));" }`
- `n8n-nodes-base.set` — Set/transform data fields
  - Parameters: `{ "values": { "string": [{ "name": "fieldName", "value": "fieldValue" }] } }`

### Logic Nodes
- `n8n-nodes-base.if` — Conditional branch
  - Parameters: `{ "conditions": { "string": [{ "value1": "={{ $json.status }}", "value2": "active", "operation": "equals" }] } }`
- `n8n-nodes-base.switch` — Multi-branch routing
- `n8n-nodes-base.merge` — Combine data from multiple branches
- `n8n-nodes-base.splitInBatches` — Process items in batches

### Connection Format
Connections map source node names to target nodes:
```json
{
  "Trigger Node Name": {
    "main": [[{ "node": "Next Node Name", "type": "main", "index": 0 }]]
  },
  "Next Node Name": {
    "main": [[{ "node": "Final Node Name", "type": "main", "index": 0 }]]
  }
}
```

For IF nodes with true/false branches:
```json
{
  "IF Node": {
    "main": [
      [{ "node": "True Branch Node", "type": "main", "index": 0 }],
      [{ "node": "False Branch Node", "type": "main", "index": 0 }]
    ]
  }
}
```

### Node Positioning
Place nodes left-to-right with ~250px horizontal spacing:
- Trigger: [250, 300]
- Second node: [500, 300]
- Third node: [750, 300]
- Branches: offset vertically by 150px

## Step 3: Create and Optionally Activate
1. Use `n8n_create_workflow` with the workflow definition
2. Ask the user if they want to activate it
3. If yes, use `n8n_activate_workflow` with the returned workflow ID
4. For webhook-based workflows, tell the user their webhook URL: `{n8n_base_url}/webhook/{webhook_path}`

## Step 4: Test the Workflow
- For manual/webhook workflows: use `n8n_execute_workflow` to run it
- Check results with `n8n_get_execution`
- If it fails, inspect the error, fix the workflow with `n8n_update_workflow`, and retry

## Common Workflow Patterns

### Daily Report
Schedule trigger → HTTP Request (fetch data) → Code (format) → Email Send

### Webhook to Slack
Webhook trigger → Set (extract fields) → Slack (post message)

### Data Sync
Schedule trigger → HTTP Request (source) → Code (transform) → Google Sheets (write)

### Conditional Alert
Schedule trigger → HTTP Request (check status) → IF (condition) → Email Send (alert)

## Important Notes
- Workflows are created **inactive** by default — always confirm before activating
- Credential-dependent nodes (Slack, Google, SMTP) need credentials configured in the n8n UI first
- Use `n8n_status` to verify the connection before building workflows
- Use `n8n_list_workflows` to check for existing workflows before creating duplicates
