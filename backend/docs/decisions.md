# Decisions

- Unknown or mixed file classifications are treated as functional and routed to review.
- Invalid config and gate failures do not authorize a merge.
- Protected paths are additive and built-in protected paths cannot be removed by repository configuration.
- Dry-run defaults to true. The global kill switch defaults to enabled.
- Functional plan decisions remain advisory; maintainers perform the merge.
