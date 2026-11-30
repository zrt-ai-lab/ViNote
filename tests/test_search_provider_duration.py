import unittest

from backend.services.search_providers.local_provider import LocalSearchProvider as Provider


class BilibiliDurationTests(unittest.TestCase):
    def fmt(self, value):
        return Provider._format_duration(Provider._duration_seconds(value))

    def test_minute_second_text_becomes_a_clock_time(self):
        self.assertEqual(self.fmt('164:0'), '2:44:00')
        self.assertEqual(self.fmt('804:12'), '13:24:12')
        self.assertEqual(self.fmt('62:1'), '1:02:01')
        self.assertEqual(self.fmt('39:28'), '39:28')
        self.assertEqual(self.fmt('1:02:03'), '1:02:03')

    def test_numbers_pass_through_and_junk_is_empty(self):
        self.assertEqual(self.fmt(95), '1:35')
        for junk in ('', None, 'abc', True, '1:2:3:4'):
            self.assertEqual(self.fmt(junk), '')


if __name__ == '__main__':
    unittest.main()
