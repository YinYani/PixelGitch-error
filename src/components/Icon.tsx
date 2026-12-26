const PATHS = {
  undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6v1',
  redo: 'm15 7 5 5-5 5M20 12H10a6 6 0 0 0-6 6v1',
  reset: 'M4 5v5h5M4.6 10A8 8 0 1 1 4 13',
  shuffle: 'M3 7h3c6 0 6 10 12 10h3M3 17h3c2 0 3.3-1.2 4.4-2.8M13.6 9.8C14.7 8.2 16 7 18 7h3M18 4l3 3-3 3M18 14l3 3-3 3',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  toStart: 'M6 5v14M19 5.5v13L9.5 12z',
  toEnd: 'M18 5v14M5 5.5v13l9.5-6.5z',
  back: 'M15 5l-8 7 8 7',
  forward: 'M9 5l8 7-8 7',
  loop: 'M4 12a6 6 0 0 1 6-6h9M16 3l3 3-3 3M20 12a6 6 0 0 1-6 6H5M8 21l-3-3 3-3',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  eyeOff: 'M4 4l16 16M9.5 5.9A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.7M6 7.7A17 17 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 3.5-.7',
  sound: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  soundOff: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  trash: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  cut: 'M12 3v18M4 8h4M4 16h4M16 8h4M16 16h4',
  group: 'M4 4h8v8H4zM12 12h8v8h-8z',
  marker: 'M7 4h10v9l-5 6-5-6z',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4M6 8h4M14 8h4M10 4v8a2 2 0 0 0 4 0V4',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 12h16',
  plus: 'M12 5v14M5 12h14',
  key: 'M12 4l8 8-8 8-8-8z',
  keyBack: 'M15 6l6 6-6 6-6-6zM7 7l-4 5 4 5',
  keyForward: 'M9 6l6 6-6 6-6-6zM17 7l4 5-4 5',
  paste: 'M9 4h6v3H9zM9 5H5v15h14V5h-4M9 13h6M12 10v6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  sliders: 'M4 8h9M19 8h1M4 16h1M11 16h9M16 5.5v5M8 13.5v5',
  locked: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlocked: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  pixel: 'M4 4h7v7H4zM13 13h7v7h-7zM15 5h4v4h-4zM5 15h4v4H5z',
  glitch: 'M4 6h11M8 10h12M4 14h9M10 18h10',
  organic: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  texture: 'M4 9l5-5M4 15 15 4M4 20 20 4M9 20 20 9M15 20l5-5',
  color: 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16',
  hybrid: 'M9 6a6 6 0 1 0 0 12A6 6 0 0 0 9 6zM15 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z',
  apocalypse: 'M13 3 5 14h6l-1 7 9-12h-6z',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
