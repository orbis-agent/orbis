---
name: "Email"
description: "Send, read, and verify email using the user's configured email account"
tools: ["run_script"]
---

# Email Skill

This skill lets you send and read emails using the user's configured email provider.
The user must configure their email account first via the settings/API before using this skill.

## Available Scripts

### smtp-send
Send an email to one or more recipients.
**Parameters**: to (required), subject (required), body (required), cc (optional), bcc (optional)

### imap-read
Read recent emails from the user's inbox.
**Parameters**: folder (default: INBOX), limit (default: 10), search (optional filter text)

### smtp-verify
Test if the email configuration is working. No parameters needed.

## Usage Flow

1. Run `smtp-verify` first to check if email is configured
2. If not configured, tell the user to set up their email via Settings or the API endpoint `POST /api/email/config`
3. For sending: use `smtp-send` with to, subject, and body
4. For reading: use `imap-read` with optional folder/search filters
5. Always confirm the action with the user before sending emails
