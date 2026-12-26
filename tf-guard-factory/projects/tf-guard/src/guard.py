import json
import sys

plan = json.load(sys.stdin)
blocked, review = [], []
for item in plan.get("resource_changes", []):
    actions = item["change"]["actions"]
    if actions == ["delete"]:
        blocked.append(item["address"])
    elif actions == ["update"]:
        review.append(item["address"])
verdict = "BLOCK" if blocked else "REVIEW" if review else "SAFE"
print(json.dumps({"verdict": verdict, "blocked": sorted(blocked), "review": sorted(review)}))
