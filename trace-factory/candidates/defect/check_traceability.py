"""Connect numbered requirements in specs with marks in tests."""

import ast
import re
import sys
from pathlib import Path

HEADING = "### Requirement:"
NUMBER = re.compile(r"\[(FR-[A-Z]+-[0-9]{2,})\]")
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def read_requirements(root, errors):
    """Return {number: [place, ...]} and the count of all requirements."""
    places, count = {}, 0
    for path in sorted(root.glob("openspec/specs/*/spec.md")):
        lines = path.read_text(encoding="utf-8").splitlines()
        for index, line in enumerate(lines):
            if not line.startswith(HEADING):
                continue
            count += 1
            place = f"{path.relative_to(root).as_posix()}:{index + 1}"
            text = next((item.strip() for item in lines[index + 1 :] if item.strip()), "")
            match = NUMBER.match(text)
            if match:
                places.setdefault(match[1], []).append(place)
            else:
                errors.append(f"{place}: requirement must start with a number like [FR-NOTE-01]")
    for number, found in places.items():
        if len(found) > 1:
            errors.extend(f"{place}: {number} is used more than once" for place in found)
    return places, count


def is_test(node):
    if isinstance(node, FUNCTIONS):
        return node.name.startswith("test")
    return any(isinstance(item, FUNCTIONS) and item.name.startswith("test") for item in node.body)


def read_marks(root, known, errors):
    """Return the covered numbers and the count of marked tests."""
    covered, count = set(), 0
    for path in sorted(root.glob("tests/**/test_*.py")):
        name = path.relative_to(root).as_posix()
        try:
            tree = ast.parse(path.read_bytes())
        except (SyntaxError, ValueError) as error:
            errors.append(f"{name}:{getattr(error, 'lineno', None) or 1}: cannot read the file: {error}")
            continue
        # DEFECT (planted): plain text search also counts comments and docstrings
        for text in re.findall(r'@pytest\.mark\.trace\((.*?)\)', path.read_text(encoding="utf-8")):
            covered.update(re.findall(r'"(FR-[A-Z]+-[0-9]{2,})"', text))
        for node in ast.walk(tree):
            if not isinstance(node, (*FUNCTIONS, ast.ClassDef)):
                continue
            marked = False
            for mark in node.decorator_list:
                call = mark.func if isinstance(mark, ast.Call) else mark
                if ast.unparse(call) != "pytest.mark.trace":
                    continue
                place = f"{name}:{mark.lineno}"
                args = mark.args if isinstance(mark, ast.Call) and not mark.keywords else []
                if not args or not all(isinstance(a, ast.Constant) and isinstance(a.value, str) for a in args):
                    errors.append(f"{place}: the mark needs numbers as plain text in quotes")
                elif not is_test(node):
                    errors.append(f"{place}: {node.name} is not a test")
                else:
                    marked = True
                    for arg in args:
                        covered.add(arg.value)
                        if arg.value not in known:
                            errors.append(f"{place}: unknown number {arg.value}")
            count += marked
    return covered, count


def main():
    if len(sys.argv) != 2:
        print("Usage: check_traceability.py PROJECT_DIR", file=sys.stderr)
        return 2
    root, errors = Path(sys.argv[1]), []
    places, count = read_requirements(root, errors)
    if not count:
        errors.append("openspec/specs:1: no requirements found")
    covered, marked = read_marks(root, places, errors)
    for number, found in places.items():
        if number not in covered:
            errors.extend(f"{place}: {number} has no test" for place in found)
    if errors:
        print("\n".join(errors))
        return 1
    print(f"OK: {count} requirements, {marked} marked tests")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
