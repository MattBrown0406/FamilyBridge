/**
 * A family invite code, a practice's connect code or a staff code, as the server keeps it: upper-case letters and
 * digits only. A code typed or pasted with a dash, spaces in the middle or the period after it in a message
 * ("AB12-CD34", "ab12 cd34", "AB12CD34.") is the same code (December 2: such a code was refused as "didn't match").
 */
export const cleanCode = (code: string | null | undefined): string => (code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
