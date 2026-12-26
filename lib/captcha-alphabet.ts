// Shared by the server captcha (lib/captcha.ts) and the browser UI (lib/auto-pr-client.ts).
// No Node-only imports here, so it's safe in client bundles.
export const CAPTCHA_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CAPTCHA_LENGTH = 6;
