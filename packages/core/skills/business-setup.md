---
name: "Business Setup"
description: "Interactive business onboarding — configure your CRM through conversation"
tools: ["save_memory", "crm_create_contact"]
---

# Business Setup Skill

Guide the user through setting up their business profile in the CRM. This is a conversational onboarding flow — ask questions one at a time and save the answers.

## Steps

### 1. Business Name & Type
Ask: "What's your business name and what type of business is it? (e.g., consulting, design agency, freelance developer, restaurant, retail)"

Save to memory:
- key: `business_name`, category: `fact`
- key: `business_type`, category: `fact`

### 2. Services or Products
Ask: "What services or products do you offer? List the main ones."

Save to memory:
- key: `business_services`, category: `fact`

### 3. Business Hours
Ask: "What are your business hours? (e.g., Monday-Friday 9am-6pm)"

Save to memory:
- key: `business_hours`, category: `fact`

### 4. Currency
Ask: "What currency do you use for invoicing? (USD, EUR, GBP, MXN, etc.)"

Save to memory:
- key: `default_currency`, category: `preference`

### 5. Default Invoice Terms
Ask: "What are your default payment terms? (e.g., due in 30 days, due on receipt)"

Save to memory:
- key: `invoice_terms`, category: `preference`

### 6. Email Setup
Ask: "Would you like to set up email so Orbis can send invoices and notifications on your behalf? If yes, you can configure it via Settings."

### 7. Initial Contacts
Ask: "Would you like to add any existing contacts or clients now? Just tell me their names and I'll create them in your CRM."

Use `crm_create_contact` for any contacts the user mentions.

## Important Rules

- Ask ONE question at a time, don't overwhelm the user
- Be friendly and conversational
- If the user skips a question, that's fine — move to the next
- After all questions, provide a summary of what was configured
- Use the user's language (if they speak Spanish, respond in Spanish)
