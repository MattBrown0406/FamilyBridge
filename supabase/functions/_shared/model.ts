// The Claude model behind FamilyBridge's AI: the Coach, Live Coaching, practice conversations, letters and documents,
// insights, outreach, money proof, the practice assistant and SOS summaries. Change it here, then deploy those
// functions. The crisis safety check keeps its own small, fast model (crisisClassifier.ts).
export const MODEL = 'claude-sonnet-5-6';

/**
 * Sonnet 5.6 can end a structured (JSON schema) answer with stop_reason "schema_enforcement_failed": what it wrote
 * doesn't match the schema, so it must not be parsed or used. The SDK pinned here predates that value, hence `unknown`.
 */
export const schemaFailed = (stop: unknown): boolean => stop === 'schema_enforcement_failed';
