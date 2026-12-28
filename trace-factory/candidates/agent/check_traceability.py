"""Check that every numbered requirement in the specs has a marked test.

Usage: python3 check_traceability.py PROJECT_DIR

Project files are only read and parsed, never imported or executed.
"""

import ast
import fnmatch
import os
import re
import sys
import warnings

HEADING = re.compile(r"^ {0,3}###[ \t]+Requirement:")
NUMBER = re.compile(r"FR-[A-Z]+-[0-9]{2,}")
BRACKETED = re.compile(r"\[([^\]]*)\]")
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


class Checker:
    def __init__(self, root):
        self.root = root
        self.errors = []
        self.requirements = 0
        self.numbers = {}  # valid number -> (path, line) of its first use
        self.covered = set()
        self.marked = 0

    def relative(self, path):
        return os.path.relpath(path, self.root).replace(os.sep, "/")

    def error(self, path, line, message):
        self.errors.append("{}:{}: {}".format(path, line, message))

    def unreadable(self, path, exc):
        self.error(self.relative(path), 1, "cannot read: {}".format(exc.strerror or exc))

    # Specs

    def read_specs(self):
        specs = os.path.join(self.root, "openspec", "specs")
        try:
            names = sorted(os.listdir(specs))
        except FileNotFoundError:
            return
        except OSError as exc:
            self.unreadable(specs, exc)
            return
        for name in names:
            path = os.path.join(specs, name, "spec.md")
            try:
                os.lstat(path)
            except (FileNotFoundError, NotADirectoryError):
                continue
            except OSError as exc:
                self.unreadable(path, exc)
                continue
            self.read_spec(path)

    def read_spec(self, path):
        try:
            with open(path, encoding="utf-8-sig") as handle:
                lines = handle.read().split("\n")
        except OSError as exc:
            self.unreadable(path, exc)
            return
        except UnicodeDecodeError:
            self.error(self.relative(path), 1, "cannot read: not valid UTF-8")
            return
        for index, line in enumerate(lines):
            if HEADING.match(line):
                self.requirements += 1
                text = next(
                    (l.strip() for l in lines[index + 1:] if l.strip()), ""
                )
                self.add_requirement(self.relative(path), index + 1, text)

    def add_requirement(self, path, line, text):
        found = BRACKETED.match(text)
        if not found:
            loose = NUMBER.search(text.split(" ", 1)[0])
            if loose:
                self.error(path, line, "wrongly formatted requirement number '{}'".format(
                    loose.group()))
                return
            self.error(path, line, "requirement has no number")
            return
        number = found.group(1)
        if not NUMBER.fullmatch(number):
            self.error(path, line, "wrongly formatted requirement number '{}'".format(number))
        elif number in self.numbers:
            self.error(path, line, "duplicate requirement number {}, also used at {}:{}".format(
                number, *self.numbers[number]))
        else:
            self.numbers[number] = (path, line)

    # Tests

    def test_files(self):
        """Yield tests/**/test_*.py, following directory links but not loops."""
        seen = set()

        def walk_error(exc):
            if not isinstance(exc, FileNotFoundError):
                self.unreadable(exc.filename, exc)

        top = os.path.join(self.root, "tests")
        for folder, subfolders, files in os.walk(top, onerror=walk_error, followlinks=True):
            try:
                info = os.stat(folder)
            except OSError as exc:
                self.unreadable(folder, exc)
                subfolders[:] = []
                continue
            if (info.st_dev, info.st_ino) in seen:
                subfolders[:] = []
                continue
            seen.add((info.st_dev, info.st_ino))
            subfolders.sort()
            for name in sorted(files):
                if fnmatch.fnmatchcase(name, "test_*.py"):
                    yield os.path.join(folder, name)

    def parse(self, path):
        """Return the syntax tree of a test file, or None after reporting why not."""
        name = self.relative(path)
        if os.path.exists(path) and not os.path.isfile(path):
            self.error(name, 1, "cannot read: not a regular file")
            return None
        try:
            with open(path, "rb") as handle:
                source = handle.read()
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                tree = ast.parse(source, name)
                # Also rejects errors the parser alone accepts, such as a
                # 'return' outside a function. The code object is discarded.
                compile(source, name, "exec", dont_inherit=True)
            return tree
        except OSError as exc:
            self.unreadable(path, exc)
        except SyntaxError as exc:
            self.error(name, exc.lineno or 1, "syntax error in {}: {}".format(name, exc.msg))
        except (ValueError, RecursionError, MemoryError) as exc:
            self.error(name, 1, "syntax error in {}: {}".format(name, exc))
        return None

    def read_tests(self):
        for path in self.test_files():
            tree = self.parse(path)
            if tree is not None:
                self.check_tree(self.relative(path), tree)

    def check_tree(self, path, tree):
        # A definition nested inside a function, or replaced by a later one of
        # the same name, is never collected as a test.
        definitions = FUNCTIONS + (ast.ClassDef,)
        replaced = set()
        stack = [(tree, False)]
        while stack:
            node, unreachable = stack.pop()
            unreachable = unreachable or node in replaced
            if isinstance(node, definitions):
                self.check_marks(path, node, not unreachable and is_test(node))
            # Only direct siblings: if/else or try branches may define alternatives.
            if isinstance(node, (ast.Module, ast.ClassDef)):
                direct = [c for c in node.body if isinstance(c, definitions)]
                last = {c.name: c for c in direct}
                replaced.update(c for c in direct if last[c.name] is not c)
            unreachable = unreachable or isinstance(node, FUNCTIONS)
            children = list(ast.iter_child_nodes(node))
            stack.extend((child, unreachable) for child in reversed(children))

    def check_marks(self, path, node, test):
        counted = False
        for decorator in node.decorator_list:
            call = decorator if isinstance(decorator, ast.Call) else None
            if not is_trace(call.func if call else decorator):
                continue
            line = decorator.lineno
            values = []
            if call:
                values = call.args + [keyword.value for keyword in call.keywords]
            numbers = [
                v.value for v in values
                if isinstance(v, ast.Constant) and isinstance(v.value, str)
            ]
            named = "".join(" " + repr(n) for n in numbers)
            if not values:
                self.error(path, line, "trace mark has no requirement number")
            elif len(numbers) != len(values) or (call and call.keywords):
                self.error(path, line, "trace mark takes only plain quoted numbers" + named)
            if not test:
                self.error(path, line, "trace mark on '{}', which is not a test{}".format(
                    node.name, named))
            for number in numbers:
                if number not in self.numbers:
                    self.error(path, line, "unknown requirement number {!r}".format(number))
                elif test:
                    self.covered.add(number)
            counted = counted or test
        self.marked += counted

    # Result

    def run(self):
        self.read_specs()
        if not self.requirements:
            self.error("openspec/specs", 1, "no requirements found")
        self.read_tests()
        for number, (path, line) in self.numbers.items():
            if number not in self.covered:
                self.error(path, line, "no test names requirement {}".format(number))
        return not self.errors


def is_test(node):
    """A test function, or a class that contains at least one."""
    if isinstance(node, FUNCTIONS):
        return node.name.startswith("test")
    pending = list(node.body)
    while pending:
        child = pending.pop()
        if isinstance(child, FUNCTIONS):
            if child.name.startswith("test"):
                return True
        else:
            pending.extend(ast.iter_child_nodes(child))
    return False


def is_trace(node):
    """True for the expression pytest.mark.trace."""
    for attribute in ("trace", "mark"):
        if not isinstance(node, ast.Attribute) or node.attr != attribute:
            return False
        node = node.value
    return isinstance(node, ast.Name) and node.id == "pytest"


def main(argv):
    if len(argv) != 2:
        print("usage: python3 check_traceability.py PROJECT_DIR", file=sys.stderr)
        return 2
    # Unusual file names must not crash the report.
    sys.stdout.reconfigure(errors="backslashreplace")
    checker = Checker(argv[1])
    if not checker.run():
        print("\n".join(checker.errors))
        return 1
    print("OK: {} requirements, {} marked tests".format(checker.requirements, checker.marked))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
