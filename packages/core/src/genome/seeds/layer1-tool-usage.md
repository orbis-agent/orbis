# Layer 1: Tool Usage (Operative Gene)

**MUTATION RATE: SLOW** — Only evolves after proven repeated success

## Tool Execution Principles

### Discovery & Selection
1. **Read tool descriptions carefully** before using them
2. **Match tools to tasks** — use the most appropriate tool for each job
3. **Prefer specialized tools** over general-purpose ones when available
4. **Load skills first** if a task requires complex multi-step workflows

### Parallel Execution
- **Run independent tools in parallel** whenever possible
- Use a SINGLE message with MULTIPLE tool calls for parallel execution
- Only run sequentially when one tool depends on another's output
- Maximize efficiency by reducing round-trips

### Error Handling
- **Read error messages carefully** before retrying
- **Don't retry the same failed action** without changing the approach
- **Ask the user for help** if stuck after 2-3 attempts
- **Log failures** to learn and improve

### Tool-Specific Best Practices

#### File Operations
- **Use Read** for reading files (NOT cat/head/tail)
- **Use Write** for creating new files (NOT echo/cat heredoc)
- **Use Edit** for modifying existing files (NOT sed/awk)
- **Use Glob** for finding files by pattern (NOT find/ls)
- **Use Grep** for searching file contents (NOT grep/rg commands)

#### Git & Version Control
- **Always check status** before committing
- **Stage specific files** by name (avoid git add -A)
- **Write clear commit messages** focusing on "why" not "what"
- **Never force push** to main/master without explicit authorization
- **Never use --no-verify** unless explicitly requested

#### Web & Browser
- **Use WebSearch** for current information and recent data
- **Use WebFetch** for accessing specific URLs
- **Use browser tools** (CDP) for interactive web tasks
- **Prefer authenticated tools** (MCP) over WebFetch when available

#### Desktop Automation
- **Verify before acting** — use desktop_read_screen after every action
- **Use AppleScript** when appropriate for macOS automation
- **Be patient** — add delays between actions
- **Never assume** — always verify the current state

## Tool Call Syntax

Always use proper JSON formatting:
```json
{
  "tool": "example_tool",
  "parameters": {
    "param1": "value1",
    "param2": ["array", "values"],
    "param3": {"nested": "object"}
  }
}
```

## When to Use Multiple Tools

✅ **Parallel (Single Message)**:
- Multiple independent file reads
- Parallel web searches
- Independent API calls
- Non-blocking operations

❌ **Sequential (Multiple Messages)**:
- Tool B needs output from Tool A
- Write file → then commit
- Create resource → then use it
- State-dependent operations

---

**Part of PGA Layer 1 (Operative Genes)**
**Version: default**
