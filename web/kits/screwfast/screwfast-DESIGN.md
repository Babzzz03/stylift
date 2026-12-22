# ScrewFast: Design Reference

> A design system extracted directly from the rendered page.

*Source: https://screwfast.uk/*  
*Extracted: 2026-12-22T00:25:57.838Z*

## Colors

| Name | Value | Token | Role |
| --- | --- | --- | --- |
| #000000 | `#000000` | `--color-1` | Text / foreground · most used |
| #fbbf24 | `#fbbf24` | `--color-2` | Text / foreground |
| #6b7280 | `#6b7280` | `--color-3` | Icon / decorative fill |
| #ea580c | `#ea580c` | `--color-4` | Text / foreground |
| #0000000d | `#0000000d` | `--color-5` | Shadow tint |
| #0000001a | `#0000001a` | `--color-6` | Shadow tint |
| #a3a3a3 | `#a3a3a3` | `--color-7` | Text / foreground |
| #ffffff | `#ffffff` | `--color-8` | Icon / decorative fill |
| #4285f4 | `#4285f4` | `--color-9` | Icon / decorative fill |
| #34a853 | `#34a853` | `--color-10` | Icon / decorative fill |
| #fbbc05 | `#fbbc05` | `--color-11` | Icon / decorative fill |
| #eb4335 | `#eb4335` | `--color-12` | Icon / decorative fill |

## Typography

### -apple-system

- **Weights:** 400, 500, 700
- **Sizes:** 12px, 14px, 16px, 18px, 20px, 24px, 30px, 36px, 48px, 60px
- **Line height:** 75px
- **Letter spacing:** -1.5px
- **Role:** Body copy

## Radii

`8px` · `9999px` · `12px` · `4px` · `36px`

## Shadows

- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, oklch(0.274 0.006 286.033) 0px 0px 0px 2px, rgba(0, 0, 0, 0) 0px 0px 0px 0px`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, oklab(0.205 0 0 / 0.2) 0px 20px 25px -5px, oklab(0.205 0 0 / 0.2) 0px 8px 10px -6px`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.1) 0px 4px 6px -1px, rgba(0, 0, 0, 0.1) 0px 2px 4px -2px`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.1) 0px 20px 25px -5px, rgba(0, 0, 0, 0.1) 0px 8px 10px -6px`: blur 0px, spread 0px, opacity 0

## Guidelines

**Do**

- Use #000000 (`#000000`) for primary surfaces. It is the most used color on the page.
- Set body text in -apple-system.
- Reuse the established radius scale (e.g. 8px).
- Pull values from these tokens rather than hand-picking new ones.

**Don't**

- Don't use #6b7280 for interactive UI. It appears only as decorative fill.
- Don't introduce off-scale colors, type sizes, or radii not present above.
- Don't rename or restyle tokens whose values were measured from the page.
