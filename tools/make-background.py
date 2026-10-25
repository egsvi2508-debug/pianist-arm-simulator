"""Builds the cheap background image: the Poly Haven tonemapped JPG of music_hall_01 (CC0),
downsampled, lightly blurred and white-balanced (keeping 30 % of the tungsten warmth),
matching the white balance applied to the HDR used for lighting (src/render/renderer.ts)."""
from PIL import Image, ImageFilter
import numpy as np
im = Image.open('assets-src/music_hall_01_tonemapped.jpg').convert('RGB')
im = im.resize((3072, 1536), Image.LANCZOS).filter(ImageFilter.GaussianBlur(2.2))
a = np.asarray(im).astype(np.float32) / 255.0
lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
m = lin.reshape(-1, 3).mean(0); g = (m.mean() / m) ** 0.7
lin = np.clip(lin * g * 0.6, 0, 1)
srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
Image.fromarray((srgb * 255).astype(np.uint8)).save('public/env/music_hall_01_bg.jpg', quality=88)
