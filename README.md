# Industrialist Calculator and 2D Planner

A fan-made calculator and factory planner for the Roblox game **Industrialist**, for V1.0 and V1.1.

**[Open the site](https://jawamencad.github.io/industrialist-planner-calculator/)**. There is nothing to install.
This is version 0.5. See [what is new](CHANGELOG.md).

> [!WARNING]
> V1.1 machines and recipes are **experimental**. Check them in the game before you rely on them.
>
> The planner is **very experimental**. Its designs, optimizations, clipping and quantum piping are not all tested in the
> game, and some game rules in it are assumed. Try a small part first.

## What it does

**Calculator**
- Build a production line from recipes and see flows, shortages, power, pollution and cost.
- Let it work out the machine counts for a target.
- Copy, cut and paste parts of a line, also between designs.
- Get a list of whole machines to build, with their settings.
- Start from a ready V1.1 coal or nuclear power plant, with the most efficient turbine picked for its steam.

**2D planner**
- Turn the line into machines, pipes and poles on a grid with one click, or place everything by hand.
- Place steam and gas turbines, built from their parts.
- Optimize the layout for space, tidy pipes, models or cost.
- Use clipping, dual piping, quantum piping, and valves that divide evenly.
- Let large structures such as Cooling Towers hang over the edge of the map.
- Color pipes by hand or by product.
- Follow a step by step build guide.

A tutorial leads through both, with the same factory.

Designs are saved in your browser only. Use **Export** to keep a copy. The site counts visits with [GoatCounter](https://www.goatcounter.com), without cookies. It works best on a computer with a mouse.

## Credits

The **[Industrialist Calculator](https://github.com/Pollywrath/Industrialist-Production-Calculator) was created by
[Pollywrath](https://github.com/Pollywrath)**. The calculator, its interface, its calculations and its tutorials are
Pollywrath's work. This site would not exist without it. Thank you!

This version is by **[jawamencad](https://github.com/jawamencad)** (**jawam** on Discord), who added the V1.1 machines and recipes
and the 2D planner. I made it because I could not find a good planner for Industrialist, or a good calculator that was up to date.

All sources are listed in [CREDITS.md](CREDITS.md).

## Problems and wrong data

Open an [issue](https://github.com/jawamencad/industrialist-planner-calculator/issues) here, or tell **jawam** on Discord. Please do not
report problems of this version to Pollywrath, who did not make the changes in it.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22.12 or later. On Windows, download this repository and open `Start Planner.cmd`. Or:

```
npm ci
npm run build
npm start
```

`npm run dev` starts it for development.

## License

The code is under the [MIT License](LICENSE). It includes the Industrialist Calculator by Pollywrath, also MIT, see
[LICENSE-calculator.txt](LICENSE-calculator.txt).

The product pictures (`public/icons/`, `public/induslogo.webp`) and the data from the
[Industrialist Wiki](https://industrialist.miraheze.org) are **not** covered by MIT. They are under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), so they may not be used commercially. The solver in
`public/scip/` has [its own licenses](public/scip/THIRD_PARTY_LICENSES.txt).

Unofficial and non-commercial. Not affiliated with Mamytema Studios. Game names, recipes and values belong to them.
