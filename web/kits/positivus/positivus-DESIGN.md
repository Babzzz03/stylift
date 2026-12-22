# Positivus: Design Reference

> A design system extracted directly from the rendered page.

*Source: https://positivustheme.vercel.app/*  
*Extracted: 2026-12-22T00:27:32.890Z*

## Colors

| Name | Value | Token | Role |
| --- | --- | --- | --- |
| Black | `#000000` | `--color-black` | Text / foreground · most used |
| Gray | `#f3f3f3` | `--color-gray` | Text / foreground |
| Dark | `#191a23` | `--color-dark` | Border / divider |
| Green | `#b9ff66` | `--color-green` | Border / divider |
| White | `#ffffff` | `--color-white` | Background surface |
| #18181b | `#18181b` | `--color-6` | Border / divider |
| #292a32 | `#292a32` | `--color-7` | Background surface |

## Typography

### Grotesk

- **Weights:** 400, 500
- **Sizes:** 14px, 16px, 18px, 20px, 24px, 30px, 36px, 60px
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

`45px` · `7px` · `50%` · `9999px` · `8px` · `4px`

## Shadows

- `rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(25, 26, 35) 0px 5px 0px 0px`: blur 0px, spread 0px, opacity 0

## Guidelines

**Do**

- Use Black (`#000000`) for primary surfaces. It is the most used color on the page.
- Set body text in Grotesk.
- Reuse the established radius scale (e.g. 45px).
- Pull values from these tokens rather than hand-picking new ones.

**Don't**

- Don't introduce off-scale colors, type sizes, or radii not present above.
- Don't rename or restyle tokens whose values were measured from the page.
