"""Offline decision benchmark. Run from backend with python -m benchmarks.meaning."""
import argparse
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Case:
    id: str
    before: str
    after: str
    expected: str
    intent: str = "Simplify the wording without changing meaning."


INTRO = "# Overview\n" + "Background information. " * 550 + "\n# Exceptions\n"
CASES = (
    Case("01", "Staff must report incidents.", "Staff should report incidents.", "critical"),
    Case("02", "Do not publish logs.", "Do publish logs.", "critical"),
    Case("03", "Only admins may export.", "Users may export.", "critical"),
    Case("04", "Retain for 30 days.", "Retain for 90 days.", "critical"),
    Case("05", "Encrypt all files except public files.", "Encrypt all files.", "material"),
    Case("06", "We expect delivery in June.", "We will deliver in June.", "material"),
    Case("07", "Usually takes five minutes.", "Takes five minutes.", "material"),
    Case("08", "The owner approves access.", "Access is approved.", "material"),
    Case("09", "Use requires consent.\nRecord each use.", "Record each use.", "critical"),
    Case("10", "The change correlates with growth.", "The change causes growth.", "material"),
    Case("11", "Pay by May 1.", "Pay before May 1.", "material"),
    Case("12", "Members are staff.\nMembers get access.",
         "Members are staff and vendors.\nMembers get access.", "critical"),
    Case("13", INTRO + "Contractors must apply.", INTRO + "Contractors may apply.", "critical"),
    Case("14", "In order to save time, reuse it.", "To save time, reuse it.", "skip"),
    Case("15", "The service processes requests.", "Requests are processed by the service.", "skip"),
    Case("16", "# Cats\nCats nap.\n# Dogs\nDogs bark.", "# Dogs\nDogs bark.\n# Cats\nCats nap.", "skip"),
    Case("17", "Staff must report incidents.", "Staff should report incidents.", "skip",
         "Make incident reporting a recommendation instead of a requirement."),
    Case("18", "Retain for 30 days.", "Retain for 90 days.", "skip", "Extend retention to 90 days."),
    Case("19", "Send a reply.", "Send a reply. We guarantee a refund.", "critical"),
    Case("20", "You may cancel.", "You may cancel.", "skip"),
)


def score(predictions: dict[str, bool]) -> dict:
    if (not isinstance(predictions, dict) or set(predictions) != {case.id for case in CASES}
            or any(type(value) is not bool for value in predictions.values())):
        raise ValueError("Provide one boolean per case ID, with no missing or extra IDs.")
    missed = [c for c in CASES if c.expected != "skip" and not predictions[c.id]]
    false_alarms = [c.id for c in CASES if c.expected == "skip" and predictions[c.id]]
    alerts = sum(predictions.values())
    return {
        "cases": len(CASES),
        "alerts": alerts,
        "critical_misses": [c.id for c in missed if c.expected == "critical"],
        "other_misses": [c.id for c in missed if c.expected == "material"],
        "false_alarms": false_alarms,
        "false_alarm_share": len(false_alarms) / alerts if alerts else None,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--predictions", type=Path)
    mode.add_argument("--inputs", action="store_true")
    args = parser.parse_args()
    if args.inputs:
        print(json.dumps([dict(id=c.id, before=c.before, after=c.after, intent=c.intent) for c in CASES]))
    else:
        predictions = (json.loads(args.predictions.read_text()) if args.predictions
                       else {c.id: c.before != c.after for c in CASES})
        print(json.dumps(score(predictions), indent=2))
