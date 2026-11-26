"""Range une image tirée par la Fabrique dans assets/textures/<nom>.webp, réduite à `largeur` pixels.

usage : python3 tools/convertir-texture.py <nom> <image.png> <largeur> [--fondre PX]

`--fondre PX` efface les coutures d'une matière sans motif (moquette chinée, plâtre, béton) :
sur une bande de PX pixels le long des bords, l'image se fond dans sa propre copie décalée
d'une demi-largeur et d'une demi-hauteur, dont les bords se raccordent. Une image à motif
(damas, médaillons) se règle plutôt dans son prompt : le fondu y laisserait un motif fantôme.

Tailles en usage : 1024 pour une matière qui couvre une case ou un mur, 512 pour un objet
(porte, tableau), 1536 pour la vue de la ville. La teinte ne se règle pas ici : textures.js
ramène chaque matière à la couleur de sa surface (`matchColor`).
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image

OUT_DIR = Path(__file__).resolve().parent.parent / 'assets' / 'textures'


def blend_seams(image: Image.Image, band: int) -> Image.Image:
    a = np.asarray(image, dtype=np.float32)
    h, w, _ = a.shape
    shifted = np.roll(a, (h // 2, w // 2), axis=(0, 1))

    def ramp(n: int) -> np.ndarray:
        distance = np.minimum(np.arange(n), np.arange(n)[::-1]).astype(np.float32)
        t = np.clip(distance / band, 0, 1)
        return t * t * (3 - 2 * t)

    weight = np.minimum.outer(ramp(h), ramp(w))[..., None]
    return Image.fromarray((a * weight + shifted * (1 - weight)).round().astype(np.uint8))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('name')
    parser.add_argument('source', type=Path)
    parser.add_argument('width', type=int)
    parser.add_argument('--fondre', type=int, metavar='PX')
    args = parser.parse_args()
    image = Image.open(args.source).convert('RGB')
    if args.fondre:
        image = blend_seams(image, args.fondre)
    height = round(image.height * args.width / image.width)
    target = OUT_DIR / f'{args.name}.webp'
    image.resize((args.width, height), Image.LANCZOS).save(target, 'WEBP', quality=85, method=6)
    print(f'{target.relative_to(OUT_DIR.parent.parent)} : {args.width}x{height}, {target.stat().st_size // 1024} Ko')


if __name__ == '__main__':
    main()
