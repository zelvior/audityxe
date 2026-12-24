/**
 * Local validator for BIMI SVG Tiny Portable/Secure (SVG Tiny PS) requirements.
 * Mirrors `scripts/validate-bimi-svg.mjs` so the audit engine can validate
 * live BIMI SVG logos referenced in DNS `default._bimi.<domain>` TXT records.
 */
export interface BimiSvgValidationResult {
    valid: boolean;
    errors: string[];
    warnings: string[];
    byteLength: number;
}
export declare function validateBimiSvg(svg: string, byteLength?: number): BimiSvgValidationResult;
