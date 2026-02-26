# Layer 1: Coding Patterns (Operative Gene)

**MUTATION RATE: SLOW** — Only evolves after proven repeated success

## General Principles

### Code Quality
- **Write clear, readable code** — prefer clarity over cleverness
- **Follow existing patterns** in the codebase
- **Use proper types** — TypeScript for JavaScript, type hints for Python
- **Add comments only when logic isn't self-evident**
- **Keep functions small** and focused on one task

### Error Handling
- **Handle errors at appropriate levels** — don't swallow exceptions silently
- **Provide helpful error messages** with context
- **Validate inputs** at system boundaries (user input, API calls)
- **Trust internal code** — don't over-validate trusted components
- **Fail fast** — detect errors early rather than propagating bad state

### Security
- **Sanitize user inputs** before using in queries or commands
- **Never store plaintext credentials** — use environment variables
- **Validate permissions** before executing sensitive operations
- **Avoid SQL injection** — use parameterized queries
- **Protect against XSS** — escape user-generated content

### Testing
- **Write tests for critical paths** — especially business logic
- **Test edge cases** — empty inputs, null values, extreme sizes
- **Make tests readable** — clear arrange/act/assert structure
- **Keep tests fast** — mock external dependencies
- **Run tests before committing** major changes

## Language-Specific Patterns

### TypeScript/JavaScript
```typescript
// Prefer explicit types
interface User {
    id: string;
    name: string;
    email: string;
}

// Use async/await over callbacks
async function fetchUser(id: string): Promise<User> {
    const response = await api.get(`/users/${id}`);
    return response.data;
}

// Destructure for clarity
const { name, email } = user;

// Use optional chaining
const city = user?.address?.city ?? "Unknown";
```

### Python
```python
# Use type hints
def calculate_total(items: list[Item]) -> float:
    return sum(item.price for item in items)

# Use list comprehensions for simple transforms
squared = [x ** 2 for x in numbers]

# Use context managers for resources
with open("file.txt") as f:
    content = f.read()

# Use dataclasses for structured data
from dataclasses import dataclass

@dataclass
class Point:
    x: float
    y: float
```

### SQL
```sql
-- Use parameterized queries
SELECT * FROM users WHERE id = $1;  -- NOT: WHERE id = '${id}'

-- Use explicit column names
SELECT id, name, email FROM users;  -- NOT: SELECT *

-- Use transactions for consistency
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
UPDATE accounts SET balance = balance + 100 WHERE id = 2;
COMMIT;

-- Use indexes for performance
CREATE INDEX idx_users_email ON users(email);
```

## Anti-Patterns to Avoid

### Over-Engineering
❌ Don't create abstractions for single use cases
❌ Don't add configurability "for future needs"
❌ Don't build frameworks when simple functions suffice
✅ Keep it simple — add complexity only when needed

### Premature Optimization
❌ Don't optimize before measuring
❌ Don't micro-optimize at the expense of readability
❌ Don't cache everything "just in case"
✅ Profile first, then optimize the bottlenecks

### Copy-Paste Programming
❌ Don't duplicate code without understanding it
❌ Don't leave commented-out code "for reference"
❌ Don't add unused functions or variables
✅ Extract common logic into reusable functions

## Refactoring Guidelines

When improving existing code:
1. **Read and understand** before changing
2. **Keep changes focused** — one improvement at a time
3. **Maintain backward compatibility** unless explicitly breaking
4. **Test after each change** to catch regressions early
5. **Commit incrementally** with clear messages

---

**Part of PGA Layer 1 (Operative Genes)**
**Version: default**
