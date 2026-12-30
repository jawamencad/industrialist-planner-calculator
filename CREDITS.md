# Credits

Industrialist Planner is an unofficial, non-commercial fan tool. It is not affiliated with or endorsed
by Mamytema Studios. Game names, recipes and values belong to Mamytema Studios. The only game art is
the product pictures that come with the calculator, see below.

- **Industrialist Calculator**, created by **Pollywrath**. Without it, this site would not exist. (https://github.com/Pollywrath/Industrialist-Production-Calculator),
  MIT licence, see `LICENSE-calculator.txt`. Machine, product and recipe data in `src/data/generated/`
  come from a locally updated copy of it. `server.mjs` is based on the local server of that copy.
- **Industrialist Wiki** (https://industrialist.miraheze.org), CC BY-NC-SA 4.0
  (https://creativecommons.org/licenses/by-nc-sa/4.0/). Used for pipe, pole and battery values, the
  building rules, and the clipping drawings that `solid-cores.json` was measured from. Only measured
  numbers are stored, and that data stays under the same licence. The product pictures in `public/icons/` and `public/induslogo.webp` come
  from the wiki by way of the calculator, are not covered by its MIT licence, and stay under CC BY-NC-SA 4.0.
- **Fizzy Gamer**: the readings and the setup of the V1.1 coal power plant come from the videos
  [Coal Power Plant Setup Tutorial](https://www.youtube.com/watch?v=eeT-B0NexpM) and [its startup guide](https://www.youtube.com/watch?v=n2ZpjPe4-58).
- **jawamencad** (https://github.com/jawamencad, jawam on Discord) made this version: the V1.1 machines and recipes,
  measured in game, and the 2D planner.

## Calculator

The Calculator view, interface and calculations, is the Industrialist Calculator itself. `src/calc/` is copied from the Industrialist Calculator (MIT, see `LICENSE-calculator.txt`),
with small changes for this site. The solver files in `public/scip/` come with it: SCIP, SoPlex and PaPILO
(Apache License 2.0). See `public/scip/THIRD_PARTY_LICENSES.txt`.
It uses React Flow, PixiJS, driver.js, html-to-image (MIT), Lucide icons (ISC) and elkjs (EPL-2.0).
