"""python -m v3.images yoko.pdf — render each PDF page to a PNG for extraction and review."""

import argparse
import hashlib
from pathlib import Path

from .models import ROOT


def image_path(sha256: str, page: int) -> Path:
    return ROOT / "local" / "pages" / sha256[:12] / f"p{page:03}.png"


def render(pdf: Path, dpi: int = 200) -> list[Path]:
    import pypdfium2

    sha = hashlib.sha256(pdf.read_bytes()).hexdigest()
    paths = []
    for i, page in enumerate(pypdfium2.PdfDocument(pdf), start=1):
        out = image_path(sha, i)
        out.parent.mkdir(parents=True, exist_ok=True)
        page.render(scale=dpi / 72).to_pil().save(out)
        paths.append(out)
    print(f"sha256 {sha}\n{len(paths)} pages -> {paths[0].parent}")
    return paths


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("pdf", type=Path)
    ap.add_argument("--dpi", type=int, default=200)
    a = ap.parse_args()
    render(a.pdf, a.dpi)
