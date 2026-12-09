"""Fixtures shared verbatim with the TypeScript SDK."""
import json
import unittest
from pathlib import Path

from ois.core import OISError, metadata

CASES = json.loads((Path(__file__).parent / "fixtures/idea-cases.json").read_text(encoding="utf-8"))


class SharedConformance(unittest.TestCase):
    def test_idea_cases(self):
        for case in CASES["cases"]:
            with self.subTest(case=case["name"]):
                self.check_idea_case(case, '0.1.0')
            with self.subTest(case=case["name"], profile="1.0 draft"):
                self.check_idea_case(case, '1.0.0')

    def check_idea_case(self, case, version):
        lines = [
            case.get("replace", {}).get(line.split(":")[0], line)
            for line in CASES["base"].replace('ois_version: 0.1.0', f'ois_version: {version}', 1).splitlines()
        ]
        if "extra" in case:
            extra = case["extra"]
            if "depth" in case:
                n = case["depth"]
                extra = extra.replace("DEPTH", "[" * n + "0" + "]" * n)
            lines.append(extra)
        text = "---\n" + "\n".join(lines) + "\n---\n" + case.get("body", "# Résumé\n")
        if case.get("crlf"):
            text = text.replace("\n", "\r\n")
        content = text.encode("utf-8") + (b"\xff" if case.get("invalid_utf8") else b"")
        files = {name: data.encode("utf-8") for name, data in case.get("files", {}).items()}
        files["IDEA.md"] = content
        if "error" in case:
            with self.assertRaisesRegex(OISError, "^" + case["error"] + ":"):
                metadata(files)
        else:
            self.assertEqual(metadata(files)["name"], "Conformance")
            self.assertEqual(metadata(files)["ois_version"], version)
