from pathlib import Path
import re
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]


def test_readme_and_guide_links():
    readme = ROOT / 'README.md'
    intro = readme.read_text().splitlines()
    assert len(intro) <= 150
    assert any('[Try the demo]' in line and '?demo=1' in line for line in intro[:40])

    for guide in (readme, *(ROOT / 'docs').glob('*.md')):
        text = guide.read_text()
        links = re.findall(r'\]\(([^\s)]+)\)|(?:src|href)="([^"]+)"', text)
        for markdown, html in links:
            link = urlsplit(markdown or html)
            if link.scheme or link.netloc:
                continue
            target = guide.parent / unquote(link.path) if link.path else guide
            assert target.exists(), (guide.name, markdown or html)
            if link.fragment:
                headings = re.findall(r'^#{1,6} (.+)$', target.read_text(), re.M)
                anchors = {re.sub(r'[^\w -]', '', heading.lower()).replace(' ', '-') for heading in headings}
                assert link.fragment in anchors, (guide.name, markdown or html)
