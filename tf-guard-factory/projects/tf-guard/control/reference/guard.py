import json
import sys

SAFE = (["no-op"], ["read"], ["create"])
REVIEW = (["update"], ["forget"])

plan = json.load(sys.stdin)
blocked, review = [], []
for item in plan.get("resource_changes", []):
    actions = item["change"]["actions"]
    if actions in REVIEW:
        review.append(item["address"])
    elif actions not in SAFE:
        blocked.append(item["address"])
invalid = plan.get("errored") is True or "format_version" not in plan
verdict = "BLOCK" if blocked or invalid else "REVIEW" if review else "SAFE"
print(json.dumps({"verdict": verdict, "blocked": sorted(blocked), "review": sorted(review)}))
