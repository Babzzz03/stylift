// fontkit (MIT) ships no types: the one call Copy to Figma makes, reading a font file's own family name.
declare module "fontkit" {
  export function create(buffer: Uint8Array, postscriptName?: string): unknown;
}
