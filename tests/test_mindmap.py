import unittest

from backend.services.mindmap import MindmapError, validate_document


class MindmapValidationTests(unittest.TestCase):
    def setUp(self):
        self.rows = [
            {"id": "s1", "start_ms": 100, "end_ms": 900, "text": "Tokio 是异步运行时"},
            {"id": "s2", "start_ms": 1000, "end_ms": 1800, "text": "支持单线程模式"},
            {"id": "s3", "start_ms": 2000, "end_ms": 2800, "text": "支持多线程模式"},
        ]

    def test_normalizes_citations_to_real_segment_times(self):
        document = validate_document({"title": "Tokio", "root": {
            "id": "root", "title": "Tokio", "children": [
                {"id": "runtime", "title": "运行时", "type": "concept", "citations": [{"segment_id": "s1"}], "children": []},
                {"id": "modes", "title": "运行模式", "type": "mode", "children": [
                    {"id": "single", "title": "单线程", "type": "feature", "citations": [{"segment_id": "s2"}], "children": []},
                ]},
            ],
        }}, "asset-1", "Tokio", self.rows)
        self.assertEqual(document["version"], 2)
        self.assertEqual(document["root"]["children"][0]["citations"][0]["start_ms"], 100)

    def test_rejects_unknown_citation_and_excess_depth(self):
        with self.assertRaises(MindmapError):
            validate_document({"root": {"id": "root", "title": "Root", "children": [
                {"id": "a", "title": "A", "citations": [{"segment_id": "missing"}], "children": []},
                {"id": "b", "title": "B", "children": []},
            ]}}, "asset-1", "Tokio", self.rows)


    def test_object_nodes_keep_summaries_and_ordered_steps(self):
        from backend.services.mindmap import _normalize
        sources = {1: self.rows[0], 2: self.rows[1], 3: self.rows[2]}
        raw = {"title": "Tokio", "summary": "讲运行时和两种模式", "branches": [
            {"t": "运行模式", "s": "单线程与多线程怎么选", "k": "topic", "r": 1, "o": True, "c": [
                {"t": "加 flavor 参数", "s": "flavor = current_thread", "k": "config", "r": 2, "c": [
                    {"t": "验证线程数", "k": "step", "r": 3}]},
                {"t": "用 Builder 手动构建", "s": "细粒度配置改走 Builder", "k": "config", "r": 3},
                {"t": "坏节点", "r": 99, "c": "not-a-list"},
                {"t": "运行模式", "s": "换个说法复述父节点", "k": "topic", "r": 1},
            ]},
            ["旧格式分支", 3],
        ]}
        document = _normalize(raw, "asset-1", "Tokio", sources)
        branch = document["root"]["children"][0]
        self.assertEqual(document["summary"], "讲运行时和两种模式")
        self.assertTrue(branch["ordered"])
        self.assertEqual(branch["summary"], "单线程与多线程怎么选")
        self.assertEqual([child["title"] for child in branch["children"]], ["加 flavor 参数", "用 Builder 手动构建"])
        self.assertEqual(branch["children"][0]["type"], "config")
        self.assertEqual(branch["children"][0]["children"][0]["citations"][0]["start_ms"], 2000)
        self.assertEqual(document["root"]["children"][1]["title"], "旧格式分支")

if __name__ == "__main__":
    unittest.main()
