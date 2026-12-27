# Human acceptance

A rehearsal in a throwaway clone. "Rehearsal" is not a real acceptance.

### Nobody has accepted the product yet

```
> factory verify
NOT_EARNED: No human has accepted this product yet.
exit code: 2
```

### The report was taken away

```
> factory accept --report runs/20261227-213733-product/report.json --product a84d54b01a45 --by Rehearsal
NOT_EARNED: No report at runs/20261227-213733-product/report.json. Without evidence there is no acceptance.
exit code: 2
```

### The human names another version

```
> factory accept --report runs/20261227-213733-product/report.json --product 3e3ba4f96527 --by Rehearsal
NOT_EARNED: You named product 3e3ba4f96527, but the report is about a84d54b01a45.
exit code: 2
```

### Everything matches

```
> factory accept --report runs/20261227-213733-product/report.json --product a84d54b01a45 --by Rehearsal
ACCEPTED by Rehearsal: product a84d54b01a45. Saved to acceptance.json.
exit code: 0
```

### The acceptance is valid

```
> factory verify
VALID: product a84d54b01a45 was accepted by Rehearsal on 2026-12-27.
exit code: 0
```

### The product changed, the old acceptance is reused

```
> factory verify
NOT_EARNED: The acceptance is for product a84d54b01a45, but the current product is 5a2d471faf34.
exit code: 2
```

### The old report is used to accept the new version

```
> factory accept --report runs/20261227-213733-product/report.json --product a84d54b01a45 --by Rehearsal
NOT_EARNED: The report is about product a84d54b01a45, but the current product is 5a2d471faf34.
exit code: 2
```
