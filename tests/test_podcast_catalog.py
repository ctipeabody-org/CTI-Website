import importlib.util
import pathlib
import unittest

path = pathlib.Path(__file__).resolve().parents[1] / 'scripts/update_podcast_episodes.py'
spec = importlib.util.spec_from_file_location('podcast_catalog', path)
catalog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(catalog)


class PodcastCatalog(unittest.TestCase):
    def test_metadata_and_bonus(self):
        rows = catalog.parse_feed(b"""<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
        <item><title>Blessing Future Generations</title><link>https://rss.com/podcasts/the-blue-thread/12</link><itunes:season>01</itunes:season><itunes:episode>12</itunes:episode><itunes:episodeType>full</itunes:episodeType><guid>ep12</guid><enclosure url="https://example.invalid/audio.mp3"/></item>
        <item><title>Holiday special</title><link>https://rss.com/podcasts/the-blue-thread/bonus</link><itunes:season>1</itunes:season><itunes:episode>12</itunes:episode><itunes:episodeType>bonus</itunes:episodeType></item>
        <item><title>Unnumbered</title><link>https://rss.com/podcasts/the-blue-thread/un</link></item>
        </channel></rss>""")
        full, guid, enclosure = rows[0]
        self.assertEqual((full['season'], full['episode'], full['episodeType']), (1, 12, 'full'))
        self.assertEqual((guid, enclosure), ('ep12', 'https://example.invalid/audio.mp3'))
        self.assertEqual(rows[1][0]['episodeType'], 'bonus')
        self.assertIsNone(rows[2][0]['episode'])
        apple = {'kind': 'podcast-episode', 'collectionId': 6821008829, 'trackViewUrl': 'https://podcasts.apple.com/us/podcast/fixture/id6821008829?i=123', 'trackName': 'Different title', 'seasonNumber': 1, 'episodeNumber': 12}
        self.assertEqual(catalog.apple_identity(full, guid, enclosure, [apple]), apple['trackViewUrl'])
        self.assertIsNone(catalog.apple_identity(rows[1][0], '', '', [apple]))
        self.assertIsNone(catalog.apple_identity(full, guid, enclosure, [{**apple, 'episodeNumber': 11}]))
        self.assertIsNone(catalog.apple_identity(full, guid, enclosure, [apple, {**apple, 'trackViewUrl': apple['trackViewUrl']+'4'}]))
        self.assertEqual(catalog.apple_identity(full, guid, enclosure, [{**apple, 'seasonNumber': None, 'episodeNumber': None, 'episodeGuid': guid}]), apple['trackViewUrl'])
        self.assertIsNone(catalog.apple_identity(full, guid, enclosure, [{**apple, 'seasonNumber': None, 'episodeNumber': None, 'trackName': full['title']}]))


if __name__ == '__main__':
    unittest.main()
