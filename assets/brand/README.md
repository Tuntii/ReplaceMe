# ReplaceMe brand

## Official mark

**Cycle diamond** — thin frame (board / human) + solid copper chevron (bot takes the work). Handoff, not a robot face.

| File | Use |
|------|-----|
| `avatar-512.png` | GitHub bot + Jira profile (512²) |
| `logo.jpg` | Full-res raster |
| `logo.svg` | Vector source (edit / re-export) |

## Palette

| Token | Hex | Role |
|-------|-----|------|
| Charcoal | `#161411` | Field |
| Copper | `#C4783A` | Mark / accent |
| Wire | `#A67C52` | Thin cycle stroke |

## Export

```bash
rsvg-convert -w 512 -h 512 logo.svg -o avatar-512.png
```
