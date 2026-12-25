const PATHS = {
  undo: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6v1',
  redo: 'm15 7 5 5-5 5M20 12H10a6 6 0 0 0-6 6v1',
  reset: 'M4 5v5h5M4.6 10A8 8 0 1 1 4 13',
  shuffle: 'M3 7h3c6 0 6 10 12 10h3M3 17h3c2 0 3.3-1.2 4.4-2.8M13.6 9.8C14.7 8.2 16 7 18 7h3M18 4l3 3-3 3M18 14l3 3-3 3',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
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
