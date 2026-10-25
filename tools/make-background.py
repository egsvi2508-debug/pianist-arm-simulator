"""Builds the cheap background image from the Poly Haven tonemapped JPG of music_hall_01 (CC0):
4096×2048, light blur, white balance (keeps 30 % of the tungsten warmth, like the HDR used for
lighting), 35 % desaturation and darkening so the piano stays the subject, dithered against banding."""
from PIL import Image, ImageFilter
import numpy as np
im = Image.open('assets-src/music_hall_01_tonemapped.jpg').convert('RGB')
im = im.resize((4096, 2048), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.6))
a = np.asarray(im).astype(np.float32) / 255.0
lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
m = lin.reshape(-1, 3).mean(0); g = (m.mean() / m) ** 0.7
lin = lin * g
luma = (lin * [0.2126, 0.7152, 0.0722]).sum(-1, keepdims=True)
lin = np.clip((luma + (lin - luma) * 0.65) * 0.45, 0, 1)
srgb = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
rng = np.random.default_rng(1); srgb = srgb + rng.normal(0, 0.006, srgb.shape)
Image.fromarray((np.clip(srgb, 0, 1) * 255).astype(np.uint8)).save('public/env/music_hall_01_bg.jpg', quality=90)
