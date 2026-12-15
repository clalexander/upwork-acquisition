---
type: strategy
id: general
name: General
status: active
revision: 1
default: true
applies_when:
  contract_types: [hourly, fixed]
  categories: any
  proposals_tiers: any
  invitation: any
pricing:
  model: hourly
  min_rate: 50
  max_rate: 100
bidding:
  boost: never
  share_of_ceiling: 0
---

## When to use

When nothing more specific fits.

## Opening approach

Start with the client's situation.
