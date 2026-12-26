import type { TextKey } from '../i18n';
import { aizawa, clifford, hutchinson, lorenz, rossler } from './chaos';
import { apollonian, kleinian } from './circles';
import type { Build } from './core';
import { dragon, gosper, hilbert, koch, levy, moore, peano, pythagorasTree } from './curves';
import { burningShip, fatou, julia, lyapunov, mandelbrot, multibrot, newton, tricorn } from './escape';
import { brownian, dla, eden, percolation, randomWalk } from './growth';
import { riemann, weierstrass } from './series';
import { mandelbox, mandelbulb, mengerSponge, quaternionJulia, sierpinskiTetrahedron } from './solids';
import { cantor, hausdorff, sierpinskiCarpet, vicsek } from './tiles';

interface FractalDef {
  id: string;
  label: TextKey;
  build: Build;
  /** The formula knows by itself how to bend; its random numbers stay as they are. */
  bends?: true;
}

export const FRACTALS = [
  { id: 'mandelbrot', label: 'Mandelbrot Set', build: mandelbrot, bends: true },
  { id: 'julia', label: 'Julia Set', build: julia, bends: true },
  { id: 'burningShip', label: 'Burning Ship', build: burningShip, bends: true },
  { id: 'tricorn', label: 'Tricorn', build: tricorn, bends: true },
  { id: 'multibrot', label: 'Multibrot', build: multibrot, bends: true },
  { id: 'mandelbox', label: 'Mandelbox', build: mandelbox },
  { id: 'mandelbulb', label: 'Mandelbulb', build: mandelbulb },
  { id: 'quaternionJulia', label: 'Quaternion Julia', build: quaternionJulia },
  { id: 'kleinian', label: 'Kleinian Group', build: kleinian },
  { id: 'lyapunov', label: 'Lyapunov Fractal', build: lyapunov },
  { id: 'newton', label: 'Newton Fractal', build: newton },
  { id: 'apollonian', label: 'Apollonian Gasket', build: apollonian },
  { id: 'mengerSponge', label: 'Menger Sponge', build: mengerSponge },
  { id: 'sierpinskiTetrahedron', label: 'Sierpinski Tetrahedron', build: sierpinskiTetrahedron },
  { id: 'sierpinskiCarpet', label: 'Sierpinski Carpet', build: sierpinskiCarpet },
  { id: 'koch', label: 'Koch Snowflake', build: koch },
  { id: 'hilbert', label: 'Hilbert Curve', build: hilbert },
  { id: 'peano', label: 'Peano Curve', build: peano },
  { id: 'dragon', label: 'Dragon Curve', build: dragon },
  { id: 'levy', label: 'Lévy C Curve', build: levy },
  { id: 'cantor', label: 'Cantor Set', build: cantor },
  { id: 'gosper', label: 'Gosper Curve', build: gosper },
  { id: 'moore', label: 'Moore Curve', build: moore },
  { id: 'hutchinson', label: 'Hutchinson Attractor', build: hutchinson },
  { id: 'lorenz', label: 'Lorenz Attractor', build: lorenz },
  { id: 'rossler', label: 'Rössler Attractor', build: rossler },
  { id: 'clifford', label: 'Clifford Attractor', build: clifford },
  { id: 'aizawa', label: 'Aizawa Attractor', build: aizawa },
  { id: 'fatou', label: 'Fatou Set', build: fatou },
  { id: 'vicsek', label: 'Vicsek Fractal', build: vicsek },
  { id: 'pythagorasTree', label: 'Pythagoras Tree', build: pythagorasTree },
  { id: 'brownian', label: 'Brownian Fractal', build: brownian },
  { id: 'randomWalk', label: 'Random Walk Fractal', build: randomWalk },
  { id: 'percolation', label: 'Percolation Fractal', build: percolation },
  { id: 'dla', label: 'Diffusion-Limited Aggregation', build: dla },
  { id: 'eden', label: 'Eden Growth Model', build: eden },
  { id: 'weierstrass', label: 'Weierstrass Fractal', build: weierstrass },
  { id: 'hausdorff', label: 'Hausdorff Fractal', build: hausdorff },
  { id: 'riemann', label: 'Riemann Fractal', build: riemann },
] as const satisfies readonly FractalDef[];

export type FractalId = (typeof FRACTALS)[number]['id'];

const BY_ID = new Map<string, (typeof FRACTALS)[number]>(FRACTALS.map((f) => [f.id, f]));

export function fractalDef(id: FractalId): (typeof FRACTALS)[number] {
  return BY_ID.get(id)!;
}

export const isFractalId = (id: unknown): id is FractalId => typeof id === 'string' && BY_ID.has(id);
