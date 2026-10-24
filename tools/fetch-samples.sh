#!/usr/bin/env bash
# Downloads a subset of Salamander Grand Piano V3 (Alexander Holm, CC-BY 3.0) and transcodes it.
# 30 notes (every minor third, A0..C8) x 5 velocity layers.
set -e
cd "$(dirname "$0")/.."
SRC=assets-src/salamander; OUT=public/audio/salamander
mkdir -p $SRC $OUT
NOTES="A0 C1 D#1 F#1 A1 C2 D#2 F#2 A2 C3 D#3 F#3 A3 C4 D#4 F#4 A4 C5 D#5 F#5 A5 C6 D#6 F#6 A6 C7 D#7 F#7 A7 C8"
LAYERS="2 6 10 13 16"
for n in $NOTES; do for v in $LAYERS; do
  f="${n}v${v}.flac"; enc=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$f")
  [ -s "$SRC/$f" ] || curl -sfL -o "$SRC/$f" "https://raw.githubusercontent.com/sfzinstruments/SalamanderGrandPiano/master/Samples/$enc"
done; done
echo downloaded
# Transcode: keep relative levels between velocity layers (no normalisation), trim by register.
for n in $NOTES; do
  oct=${n: -1}; len=7; [ $oct -le 2 ] && len=10; [ $oct -ge 6 ] && len=4
  fade=$(python3 -c "print($len-0.6)")
  for v in $LAYERS; do
    out="$OUT/${n/\#/s}v${v}.m4a"
    [ -s "$out" ] || ffmpeg -hide_banner -loglevel error -y -i "$SRC/${n}v${v}.flac" -t $len -af "afade=t=out:st=$fade:d=0.6" -ar 44100 -c:a aac -b:a 112k "$out"
  done
done
cp assets-src/salamander-LICENSE.txt $OUT/LICENSE.txt 2>/dev/null || true
echo transcoded
