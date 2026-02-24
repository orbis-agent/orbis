Generate a simple JavaScript tool script for this task:

Task: {{description}}

The script must:
1. Read input from process.argv (JSON string as 3rd argument)
2. Perform the computation/transformation
3. Output result as JSON to stdout via console.log(JSON.stringify({success: true, data: result}))
4. Handle errors: console.log(JSON.stringify({success: false, error: message}))
5. Use ONLY built-in JavaScript features (no imports, no require, no fetch)
6. Be a pure function — no side effects, no file I/O, no network

Respond in this exact JSON format (no markdown):
{
  "name": "tool_name_snake_case",
  "description": "What this tool does",
  "parameters": [{"name": "param", "type": "string", "description": "...", "required": true}],
  "scriptContent": "const args = JSON.parse(process.argv[2] || '{}');\n// ... tool logic\nconsole.log(JSON.stringify({success: true, data: result}));"
}