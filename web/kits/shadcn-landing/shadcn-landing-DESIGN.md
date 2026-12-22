# Shadcn - Landing template: Design Reference

> A design system extracted directly from the rendered page.

*Source: https://shadcn-landing-page-livid.vercel.app/*  
*Extracted: 2026-12-22T00:38:43.700Z*

## Colors

| Name | Value | Token | Role |
| --- | --- | --- | --- |
| #fafaf9 | `#fafaf9` | `--color-1` | Text / foreground · most used |
| #ea580c | `#ea580c` | `--color-2` | Text / foreground |
| #f2f2f2 | `#f2f2f2` | `--color-3` | Text / foreground |
| #292524 | `#292524` | `--color-4` | Border / divider |
| #ffffff | `#ffffff` | `--color-5` | Icon stroke |
| #a8a29e | `#a8a29e` | `--color-6` | Text / foreground |
| #161412 | `#161412` | `--color-7` | Background surface |
| #0000000d | `#0000000d` | `--color-8` | Shadow tint |
| #0c0a09 | `#0c0a09` | `--color-9` | Background surface |
| #ea580c33 | `#ea580c33` | `--color-10` | Background surface |
| #ea580c1a | `#ea580c1a` | `--color-11` | Shadow tint |
| #a8a29e26 | `#a8a29e26` | `--color-12` | Text / foreground |

## Typography

### Inter

- **Weights:** 400, 500, 600, 700
- **Sizes:** 12px, 14px, 16px, 18px, 20px, 24px, 30px, 36px, 48px, 60px
- **Line height:** 60px
- **Letter spacing:** 0
- **Role:** Body copy

### ui-sans-serif

- **Weights:** 400
- **Sizes:** 16px
- **Line height:** 24px
- **Letter spacing:** 0
- **Role:** UI / labels

## Radii

`8px` · `9999px` · `6px` · `16px`

## Shadows

- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.05) 0px 1px 2px 0px`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px`: blur 0px, spread 0px, opacity 0
- `rgb(255, 255, 255) 0px 0px 0px 0px, rgba(234, 88, 12, 0.1) 0px 0px 0px 8px, rgba(0, 0, 0, 0) 0px 0px 0px 0px`: blur 0px, spread 0px, opacity 1
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0.05) 0px 2px 4px 0px inset`: blur 0px, spread 0px, opacity 0
- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(255, 255, 255, 0.1) 0px 1px 2px 0px`: blur 0px, spread 0px, opacity 0

## Guidelines

**Do**

- Use #fafaf9 (`#fafaf9`) for primary surfaces. It is the most used color on the page.
- Set body text in Inter.
- Reuse the established radius scale (e.g. 8px).
- Pull values from these tokens rather than hand-picking new ones.

**Don't**

- Don't use #ffffff for interactive UI. It appears only as decorative fill.
- Don't introduce off-scale colors, type sizes, or radii not present above.
- Don't rename or restyle tokens whose values were measured from the page.
