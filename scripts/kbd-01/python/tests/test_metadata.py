import pathlib, tomllib, unittest
class Metadata(unittest.TestCase):
    def test_project(self):
        self.assertEqual(tomllib.loads(pathlib.Path("pyproject.toml").read_text())["project"]["name"], "kbd-01")
