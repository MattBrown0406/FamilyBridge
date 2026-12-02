/**
 * A link, an email address or a code that is too long for its line may break after a "/", an "@" or a ".", and
 * nowhere else: its parts, each to be kept whole ("https://", "familybridgeapp.com/", "connect/", "HARBOR24").
 * Joined, the parts are the text again, character for character.
 */
export const unsplitParts = (text: string): string[] => text.match(/[^/@.]*[/@.]+|[^/@.]+/g) ?? [];
