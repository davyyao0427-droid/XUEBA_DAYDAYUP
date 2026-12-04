"""Refresh the offline textbook media list from local profile-api plan and vocab responses."""
import argparse
import json
import re
from pathlib import Path
from urllib import request
from urllib.parse import quote, urlsplit

def add_path(media, path, subject):
    if not re.fullmatch(r'example/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+\.(?:mp3|png)', path):
        raise ValueError(f'Unexpected textbook media path: {path!r}')
    if media.setdefault(path, subject) != subject:
        raise ValueError(f'Conflicting uses of {path}')

def collect(media, cover, words, sentences):
    add_path(media, cover, 'cover')
    for word in words:
        add_path(media, word['imagePath'], word['english'])
        add_path(media, word['audioPath'], 'silence')
    for sentence in sentences:
        add_path(media, sentence['audioPath'], 'silence')

def fetch(base, users):
    server = urlsplit(base)
    if server.scheme != 'http' or server.hostname not in ('localhost', '127.0.0.1', '::1'):
        raise ValueError('Expected local profile-api HTTP address')
    media, units, all_words = {}, set(), set()
    for user in users:
        def get(path):
            req = request.Request(base.rstrip('/') + path, headers={'X-User-Id': user})
            with request.urlopen(req, timeout=5) as response:
                return json.load(response)
        plan = get('/api/plan/today')
        book, unit = plan['textbook'], plan['unit']
        vocab = get('/api/vocab/' + quote(unit['unitId'], safe=''))
        if book['bookId'] != 'example-walk-and-lunch' or vocab['unitId'] != unit['unitId']:
            raise ValueError('Unexpected textbook or vocabulary unit')
        for day in unit['days']:
            collect(media, book['coverPath'], day['words'], day['sentences'])
        collect(media, book['coverPath'], vocab['words'], [])
        all_words.update(word['wordId'] for word in vocab['words'])
        units.add(unit['unitId'])
    if not users or len(all_words) != book['wordCount']:
        raise ValueError(f'Incomplete example textbook (units {sorted(units)}). Supply one local user per plan unit.')
    return media

def from_import(path):
    book = json.loads(path.read_text())
    media = {}
    for unit in book['units']:
        collect(media, book['coverPath'], unit['words'], unit['sentences'])
    return media

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--base', default='http://127.0.0.1:8081')
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--local-users', nargs='+', help='Prepared local user IDs, one per distinct current unit')
    source.add_argument('--import-file', type=Path, help='Offline profile-api importer fixture')
    args = parser.parse_args()
    paths = from_import(args.import_file) if args.import_file else fetch(args.base, args.local_users)
    args.output.write_text(json.dumps(paths, sort_keys=True, indent=2, ensure_ascii=False) + '\n')
    print(f'{len(paths)} textbook media paths')
