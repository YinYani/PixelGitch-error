# PixelGitch-error

A browser-based editor that turns pictures into pixel art and digital glitch effects. Everything is processed on your device: files are never uploaded.

## Features

- **Editor**: 26 effects (pixelation, dithering, pixel sorting, JPEG damage, melting, halftone and more), presets, custom curves, undo and full-resolution export to PNG, JPG and WebP.
- **Backgrounds**: a fractal generator and ten procedural pixel styles, up to 4K.
- **GIF Effects**: animates any effect or background over a picture and saves a looping GIF.
- **Media Studio**: image conversion (PNG, JPG, WebP, AVIF, TIFF, GIF), enhancement and upscaling, optional AI models, and FFmpeg tools for video and sound.
- **Video Studio**: a multi-track timeline with video, pictures, GIF, sound and nested compositions, automatic montage to the beat of the music, a live preview and export to MP4, MOV, WebM and GIF.
- English and Russian interface.

## Run

Requires [Node.js](https://nodejs.org) 22.12 or newer.

```sh
npm ci
npm run dev
```

Open the address printed in the terminal.

## Build

```sh
npm run build
npm run preview
```

The finished site is written to `dist`. Every push to `main` publishes it to GitHub Pages; choose **GitHub Actions** as the source in **Settings → Pages**.

## Structure

| Path              | Contents                                                     |
| ----------------- | ------------------------------------------------------------ |
| `src/components`  | Interface                                                    |
| `src/effects`     | Picture effects                                              |
| `src/engine`      | Rendering pipeline, JPEG codec, background generator, export |
| `src/fractals`    | Fractal generator                                            |
| `src/gif`         | GIF animation, encoding and decoding                         |
| `src/media`       | Conversion, enhancement, AI models, FFmpeg                   |
| `src/video`       | Video Studio: compositions, timeline, preview, export        |
| `src/store`       | Application state and presets                                |
| `public/models`   | AI models                                                    |
| `public/licenses` | Third-party licences                                         |

## License

The code is released under the [MIT License](LICENSE), © 2026 YinYani.

The built app also contains third-party parts under their own licences. In particular, the FFmpeg core is distributed under GPL-2.0-or-later. See [THIRD-PARTY-NOTICES.txt](public/licenses/THIRD-PARTY-NOTICES.txt) for the details and source code links.
