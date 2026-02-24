Extract entities and relationships from this conversation turn.

User: {{user_message}}
Assistant: {{assistant_response}}

Respond in this exact JSON format (no markdown, no extra text):
{
  "entities": [{"name": "Entity Name", "type": "person|company|project|topic|tool|concept", "properties": {}}],
  "relationships": [{"source": "Entity A", "target": "Entity B", "relation": "works_at|knows|uses|created|manages|part_of|related_to"}]
}

Rules:
- Only extract clearly mentioned entities, not implied ones
- Normalize names (capitalize properly)
- Use the most specific entity type
- If no entities found, return empty arrays