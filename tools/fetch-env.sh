#!/usr/bin/env bash
# CC0 assets from Poly Haven (https://polyhaven.com/license).
set -e
cd "$(dirname "$0")/.."
mkdir -p public/env public/tex assets-src
B=https://dl.polyhaven.org/file/ph-assets
get() { [ -s "$2" ] || curl -sfL -o "$2" "$1"; }
get $B/HDRIs/hdr/2k/music_hall_01_2k.hdr public/env/music_hall_01_2k.hdr
get $B/HDRIs/hdr/1k/music_hall_01_1k.hdr public/env/music_hall_01_1k.hdr
for m in diff rough nor_gl; do get $B/Textures/jpg/2k/herringbone_parquet/herringbone_parquet_${m}_2k.jpg public/tex/herringbone_parquet_${m}_2k.jpg; done
get $B/Textures/jpg/2k/fine_grained_wood/fine_grained_wood_col_2k.jpg public/tex/fine_grained_wood_diff_2k.jpg
for m in rough nor_gl; do get $B/Textures/jpg/2k/fine_grained_wood/fine_grained_wood_${m}_2k.jpg public/tex/fine_grained_wood_${m}_2k.jpg; done
# pre-blurred LDR background (cheap to draw; the HDR is only used for lighting)
get $B/HDRIs/extra/Tonemapped%20JPG/music_hall_01.jpg assets-src/music_hall_01_tonemapped.jpg
python3 -c "from PIL import Image,ImageFilter,ImageEnhance; im=Image.open('assets-src/music_hall_01_tonemapped.jpg').convert('RGB').resize((2048,1024)).filter(ImageFilter.GaussianBlur(5)); ImageEnhance.Brightness(im).enhance(0.62).save('public/env/music_hall_01_bg.jpg',quality=88)"
echo ok
