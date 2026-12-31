import { Application, BitmapText, Container, Graphics } from 'pixi.js';
import type { Catalog } from '../data/catalog';
import { expectedAt } from '../data/expected';
import { checkLayout, type Analysis } from '../engine/checker';
import { addClip, endPoint, partBox, pipeAt, pipeRun, sameRef, TileIndex, wireNodes, type Box, type Clip } from '../engine/edit';
import { endsTouch, placedEnds, placedNodes, rotatedSize } from '../engine/geometry';
import { rate as exactly, splitting } from '../engine/guide';
import { innerBox } from '../engine/border';
import { paintOf } from '../engine/paint';
import { joinNodes, moveArrow, nodesOf, sameArrows, type Piped, type PipeNode } from '../engine/piping';
import { traceLayout, type Flow, type Trace } from '../engine/trace';
import type { Area, Connection, Layout, PartDef, PlacedPart, Point, PortRef, ProductPort } from '../engine/types';
import { usePlanner, type Tip, type TipRow } from '../state/store';
import { rate } from '../ui/labels';
import { drawNodes, COLORS, isValve, laneLines, nodeSize, PIPE_COLORS, pipeNode, NODE_COLORS, partGraphics, U, takeTheme, labelOf } from './draw';
import { useLayers } from '../state/layers';
import { THEME_EVENT } from '../ui/theme';

interface Shown { part: PlacedPart; def: PartDef | undefined; box: Container; label?: BitmapText; paint?: string }
const MIN_ZOOM = 1.5, MAX_ZOOM = 90;
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const distanceToLine = (p: Point, a: Point, b: Point) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

type Gesture =
  | { kind: 'pan'; from: Point; camera: Point; click: boolean; button: number }
  | { kind: 'move'; from: Point; id: string; moved: boolean; ids: ReadonlySet<string>; offset: Point }
  | { kind: 'box'; from: Point; to: Point; lock?: boolean }
  | { kind: 'pipe'; from: Point; to: Point }
  | { kind: 'paint'; last: string; at: Point; /** The layout before the stroke. */ from: Layout }
  /** Leads a new arrow from a node, or one end of an arrow to another node. */
  | { kind: 'arrow'; from: Spot; start: Point; move?: { id: string; which: 'from' | 'to' } };
interface Spot { node: PipeNode; at: Point }

/** Pixels for each tile from which on arrows and nodes can be read, so nothing may cover them. */
const CLOSE = 30;
/** How thick arrows are drawn. Up close they keep their width on screen, so that they do not cover each other. In steps, as each one draws them again. */
const thinness = (zoom: number) => Math.min(1, 1.2 ** -Math.round(Math.log(zoom / 26) / Math.log(1.2)));

const areaOf = (a: Point, b: Point): Area => { const x = Math.floor(Math.min(a.x, b.x)), y = Math.floor(Math.min(a.y, b.y)); return { x, y, width: Math.floor(Math.max(a.x, b.x)) - x + 1, height: Math.floor(Math.max(a.y, b.y)) - y + 1 }; };

/** Where the view was when the grid was last closed, for which design, and after which jump to a place. */
let left: { camera: { x: number; y: number; zoom: number }; design: string; focus: number } | null = null;

/** The grid: drawing, mouse and keyboard. Everything it changes goes through the store. */
export class Scene {
  private readonly app = new Application();
  private readonly world = new Container();
  private readonly grid = new Graphics();
  private readonly parts = new Container();
  private readonly links = new Graphics();
  /** Arrows on ordinary joints. There are very many, so they are kept apart and hidden when too small to see. */
  private readonly glows = new Graphics();
  private readonly flows = new Graphics();
  private readonly marks = new Graphics();
  /** The pipeline under the pointer, and the names at the ends of the machine under it. */
  private readonly glow = new Graphics();
  /** The same, but behind the arrows, for a close view. */
  private readonly under = new Graphics();
  private readonly names = new Container();
  private lit: { key: string; flow: Flow | null; machine: string | null } = { key: '', flow: null, machine: null };
  private named = '';
  private traced: { layout: Layout; catalog: Catalog; trace: Trace } | null = null;
  private readonly outside = new Container();
  private readonly ghost = new Container();
  private readonly top = new Graphics();
  private readonly shown = new Map<string, Shown>();
  private readonly off: (() => void)[] = [];
  private camera = { x: 0, y: 0, zoom: 20 };
  private index = new TileIndex({ parts: [] }, new Map());
  private indexed: { layout: Layout | null; catalog: Catalog | null } = { layout: null, catalog: null };
  private pointer: Point | null = null;
  private gesture: Gesture | null = null;
  private pending: { ref: PortRef; at: Point } | null = null;
  /** The node that an arrow starts from, after a first click on it. */
  private begun: Spot | null = null;
  private frame = 0;
  private dead = false;
  /** Whether the camera has been set, so that it is worth keeping. */
  private placed = false;
  private stale = { parts: true, links: true };
  /** How thick the arrows were drawn. */
  private thin = 1;

  constructor(private readonly host: HTMLElement) {}

  async start() {
    await this.app.init({ backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1, preference: 'webgl', autoStart: false, width: this.host.clientWidth || 800, height: this.host.clientHeight || 600 });
    if (this.dead) { this.app.destroy(true); return; }
    this.recolour(false);
    this.app.ticker.stop();
    this.app.canvas.setAttribute('aria-label', 'Layout grid');
    this.host.appendChild(this.app.canvas);
    this.world.addChild(this.grid, this.parts, this.under, this.glows, this.flows, this.links, this.marks, this.glow, this.outside, this.names, this.ghost, this.top);
    this.app.stage.addChild(this.world);
    const listen = <K extends keyof WindowEventMap>(t: Window | HTMLElement, type: K, f: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, f as EventListener, o);
      this.off.push(() => t.removeEventListener(type, f as EventListener, o));
    };
    const c = this.app.canvas;
    listen(c, 'pointerdown', (e) => this.down(e));
    listen(c, 'pointermove', (e) => this.moved(e));
    listen(c, 'pointerup', (e) => this.up(e));
    listen(c, 'pointercancel', () => { this.gesture = null; this.refresh(); });
    listen(c, 'pointerleave', () => { if (!this.gesture) { this.pointer = null; usePlanner.setState({ hover: '' }); this.look(null); this.redraw(); } });
    listen(c, 'contextmenu', (e) => e.preventDefault());
    listen(c, 'wheel', (e) => this.wheel(e), { passive: false });
    listen(window, 'keydown', (e) => this.key(e));
    this.off.push(useLayers.subscribe(() => { this.stale.links = true; this.look(null); this.redraw(); }));
    const themed = () => this.recolour(true);
    window.addEventListener(THEME_EVENT, themed);
    this.off.push(() => window.removeEventListener(THEME_EVENT, themed));
    const size = new ResizeObserver(() => { this.app.renderer.resize(this.host.clientWidth || 1, this.host.clientHeight || 1); this.redraw(); });
    size.observe(this.host);
    this.off.push(() => size.disconnect());
    this.off.push(usePlanner.subscribe((s, old) => {
      if (s.design.layout !== old.design.layout || s.catalog !== old.catalog) { this.stale.parts = true; this.stale.links = true; }
      if (s.analysis !== old.analysis || s.selection !== old.selection || s.building !== old.building) this.stale.links = true;
      // What was lit may be gone or changed.
      if (s.design.layout !== old.design.layout || s.tool !== old.tool) this.look(null);
      if (s.tool !== old.tool || s.design.id !== old.design.id) { this.pending = null; this.begun = null; this.stale.links = true; }
      if (s.design.layout !== old.design.layout) this.begun = null;
      if (s.focus && s.focus.n !== old.focus?.n) this.zoomTo(s.focus.box);
      if (s.hover === old.hover && s.tip === old.tip) this.redraw();
    }));
    const { focus } = usePlanner.getState();
    // Back from the calculator, the view is where it was, unless something else has to be in view now.
    if (left && left.design === usePlanner.getState().design.id && left.focus === (focus?.n ?? 0)) this.camera = left.camera;
    else if (focus) this.zoomTo(focus.box);
    this.placed = true;
    this.redraw();
  }

  destroy() {
    this.dead = true;
    const { design, focus } = usePlanner.getState();
    if (this.placed) left = { camera: this.camera, design: design.id, focus: focus?.n ?? 0 };
    cancelAnimationFrame(this.frame);
    this.off.forEach((f) => f());
    if (this.app.renderer) this.app.destroy(true, { children: true });
  }

  /** Takes the colours of the theme, and draws everything again. */
  private recolour(again: boolean) {
    const style = getComputedStyle(document.documentElement);
    takeTheme((name) => style.getPropertyValue(name));
    if (!again) return;
    for (const s of this.shown.values()) s.box.destroy({ children: true });
    this.shown.clear();
    this.named = '';
    this.stale = { parts: true, links: true };
    this.redraw();
  }

  // Camera

  private toWorld(e: { clientX: number; clientY: number }): Point {
    const r = this.app.canvas.getBoundingClientRect();
    return { x: this.camera.x + (e.clientX - r.left) / this.camera.zoom, y: this.camera.y + (e.clientY - r.top) / this.camera.zoom };
  }

  private zoomTo(box: Box) {
    // The controls cover the bottom of the grid.
    const w = this.host.clientWidth || 800, full = this.host.clientHeight || 600, h = Math.max(full / 2, full - (this.host.parentElement?.querySelector<HTMLElement>('.tray')?.offsetHeight ?? 0));
    const zoom = Math.max(MIN_ZOOM, Math.min(40, w / (box.width + 6), h / (box.height + 6)));
    this.camera = { zoom, x: box.x + box.width / 2 - w / zoom / 2, y: box.y + box.height / 2 - h / zoom / 2 };
    this.redraw();
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const p = this.toWorld(e), zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.camera.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))));
    const k = this.camera.zoom / zoom;
    this.camera = { zoom, x: p.x - (p.x - this.camera.x) * k, y: p.y - (p.y - this.camera.y) * k };
    this.redraw();
  }

  // Input

  private hit(p: Point): string | null {
    const { catalog, design: { layout } } = usePlanner.getState();
    const by = this.byId(), near = 7 / this.camera.zoom, layers = useLayers.getState();
    if (layers.pipes === 'show') for (const c of layout.connections) {
      const l = this.linkLine(c, by, catalog);
      // Short joints sit on top of pipes, so they need a closer click than long lines.
      if (l && distanceToLine(p, l.from, l.to) < (l.touching ? Math.min(near, 0.13) : near)) return c.id;
    }
    if (layers.wires === 'show') for (const w of layout.wires) {
      const l = this.wireLine(w.from, w.to, by, catalog);
      if (l && !this.index.part(p) && distanceToLine(p, l.from, l.to) < near) return w.id;
    }
    return this.index.part(p)?.id ?? layout.wires.find((w) => { const l = layers.wires === 'show' && this.wireLine(w.from, w.to, by, catalog); return l && distanceToLine(p, l.from, l.to) < near; })?.id ?? null;
  }

  private down(e: PointerEvent) {
    this.reindex();
    const s = usePlanner.getState(), p = this.toWorld(e);
    this.pointer = p;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    this.app.canvas.setPointerCapture(e.pointerId);
    const pan = (click: boolean) => { this.gesture = { kind: 'pan', from: { x: e.clientX, y: e.clientY }, camera: { ...this.camera }, click, button: e.button }; };
    if (e.button !== 0) { pan(true); return; }
    if (s.tool === 'pipe') {
      // The pipe follows the kind of end it starts at.
      const { tile, style } = pipeAt(this.index, p, s.pipeStyle);
      if (style !== s.pipeStyle) usePlanner.setState({ pipeStyle: style });
      this.gesture = { kind: 'pipe', from: tile, to: tile };
    }
    else if (s.tool === 'connect') {
      const spot = this.spotAt(p), arrow = spot ? null : this.arrowAt(p);
      if (spot) this.gesture = { kind: 'arrow', from: spot, start: p };
      else if (arrow) {
        // The nearer end of the arrow comes along, the other one stays.
        const which = Math.hypot(p.x - arrow.from.x, p.y - arrow.from.y) < Math.hypot(p.x - arrow.to.x, p.y - arrow.to.y) ? 'from' : 'to';
        this.gesture = { kind: 'arrow', from: { node: { part: '', ports: [] }, at: which === 'from' ? arrow.to : arrow.from }, start: p, move: { id: arrow.c.id, which } };
      } else { pan(true); return; }
      this.look(null);
    }
    else if (s.tool === 'paint') {
      const at = this.pipeEnd(p);
      if (!at) { pan(true); return; }
      this.gesture = { kind: 'paint', last: `${at.part}|${at.port}`, at: p, from: s.design.layout };
      s.paint(at);
    }
    else if (s.tool === 'lock') this.gesture = { kind: 'box', from: p, to: p, lock: true };
    else if (s.tool !== 'select') pan(true);
    else if (e.shiftKey && !this.hit(p)) this.gesture = { kind: 'box', from: p, to: p };
    else {
      const id = this.hit(p);
      if (!id) { pan(true); return; }
      if (e.shiftKey || e.ctrlKey || e.metaKey) { s.select([id], true); return; }
      if (!s.selection.has(id)) s.select([id]);
      const ids = usePlanner.getState().selection;
      if (s.design.layout.parts.some((x) => x.id === id)) this.gesture = { kind: 'move', from: p, id, moved: false, ids, offset: { x: 0, y: 0 } };
      else s.select([id]);
    }
    this.redraw();
  }

  private moved(e: PointerEvent) {
    const p = this.toWorld(e), g = this.gesture;
    this.pointer = p;
    if (g?.kind === 'pan') {
      const dx = e.clientX - g.from.x, dy = e.clientY - g.from.y;
      if (Math.hypot(dx, dy) > 4) g.click = false;
      if (!g.click) this.camera = { ...this.camera, x: g.camera.x - dx / this.camera.zoom, y: g.camera.y - dy / this.camera.zoom };
    } else if (g?.kind === 'move') {
      const offset = { x: Math.round(p.x - g.from.x), y: Math.round(p.y - g.from.y) };
      if (offset.x !== g.offset.x || offset.y !== g.offset.y) { g.offset = offset; g.moved = true; this.refresh(); }
    } else if (g?.kind === 'paint') {
      // Along the whole way, as a quick stroke jumps over pieces.
      const n = Math.min(200, Math.ceil(Math.hypot(p.x - g.at.x, p.y - g.at.y) / 0.4));
      for (let i = 1; i <= n; i++) {
        const at = this.pipeEnd({ x: g.at.x + ((p.x - g.at.x) * i) / n, y: g.at.y + ((p.y - g.at.y) * i) / n }), key = at && `${at.part}|${at.port}`;
        if (at && key !== g.last) { g.last = key!; const s = usePlanner.getState(); s.paint(at, s.design.layout !== g.from); }
      }
      g.at = p;
    } else if (g?.kind === 'box') g.to = p;
    else if (g?.kind === 'pipe') g.to = pipeAt(this.index, p, usePlanner.getState().pipeStyle).tile;
    const hover = this.describe(p);
    if (hover !== usePlanner.getState().hover) usePlanner.setState({ hover });
    this.look(g ? null : p, e);
    this.redraw();
  }

  private up(e: PointerEvent) {
    const g = this.gesture, s = usePlanner.getState(), p = this.toWorld(e);
    this.gesture = null;
    if (!g) return;
    // The stroke is done already.
    if (g.kind === 'paint') { this.redraw(); return; }
    if (g.kind === 'arrow') {
      const target = this.spotAt(p), still = Math.hypot(p.x - g.start.x, p.y - g.start.y) < 0.15;
      if (g.move) { if (still) s.select([g.move.id]); else if (target) this.pipe(moveArrow(s.design.layout, s.catalog, g.move.id, g.move.which, target.node)); }
      else if (!still) { this.begun = null; if (target) this.pipe(joinNodes(s.design.layout, s.catalog, g.from.node, target.node)); }
      // Two clicks do the same as dragging.
      else if (!this.begun) this.begun = g.from;
      else { const first = this.begun; this.begun = null; if (first.node.part !== g.from.node.part || first.node.ports[0] !== g.from.node.ports[0]) { this.pipe(joinNodes(s.design.layout, s.catalog, first.node, g.from.node)); if (e.ctrlKey || e.metaKey) this.begun = g.from; } }
    }
    else if (g.kind === 'pan') { if (g.click) this.click(p, g.button, e); }
    else if (g.kind === 'move') {
      this.refresh();
      // A plain click on one of several selected parts selects just that one.
      if (g.moved) s.nudge(g.offset.x, g.offset.y); else s.select([g.id]);
    }
    else if (g.kind === 'pipe') s.addParts({ parts: pipeRun(s.pipeStyle, g.from, pipeAt(this.index, p, s.pipeStyle).tile, s.acrossFirst), connections: [], wires: [] });
    else if (g.lock) {
      // Whole tiles, from the one it starts on to the one it ends on.
      const a = areaOf(g.from, p);
      if (Math.hypot(p.x - g.from.x, p.y - g.from.y) * this.camera.zoom < 5) s.unlockAreaAt(a.x, a.y); else s.lockArea(a);
    } else {
      const x0 = Math.min(g.from.x, p.x), x1 = Math.max(g.from.x, p.x), y0 = Math.min(g.from.y, p.y), y1 = Math.max(g.from.y, p.y);
      s.select(s.design.layout.parts.filter((part) => { if (this.isHidden(s.catalog.get(part.partId))) return false; const b = partBox(part, s.catalog); return b.x < x1 && b.x + b.width > x0 && b.y < y1 && b.y + b.height > y0; }).map((x) => x.id), true);
    }
    this.redraw();
  }

  private click(p: Point, button: number, e: PointerEvent) {
    const s = usePlanner.getState();
    this.reindex();
    if (button === 1) { const part = this.index.part(p); if (part) s.pickPart(part.partId, part.rotation); return; }
    if (button === 2 && s.tool === 'connect') {
      const arrow = this.begun ? null : this.arrowAt(p);
      if (this.begun) this.begun = null; else if (arrow) s.change((l) => ({ ...l, connections: l.connections.filter((c) => c.id !== arrow.c.id) }), []);
      this.redraw();
      return;
    }
    if (button === 2) { if (this.pending) this.pending = null; else s.setTool('select'); this.redraw(); return; }
    if (s.tool === 'select') s.select([]);
    else if (s.tool === 'place') { const at = this.placeAt(p); if (at) s.placeAt(at.x, at.y); }
    else if (s.tool === 'connect') { this.begun = null; s.select([]); }
    else if (s.tool === 'wire') this.link(this.nodeAt(p), e, (a, b) => this.wire(a, b));
  }

  /** First click picks an end, second click links it. Ctrl continues from the second, Shift keeps the first. */
  private link(target: { ref: PortRef; at: Point } | null, e: PointerEvent, make: (a: PortRef, b: PortRef) => boolean) {
    if (!target) this.pending = null;
    else if (!this.pending) this.pending = target;
    else if (sameRef(this.pending.ref, target.ref)) this.pending = null;
    else if (make(this.pending.ref, target.ref)) this.pending = e.ctrlKey || e.metaKey ? target : e.shiftKey ? this.pending : null;
    this.redraw();
  }

  private wire(a: PortRef, b: PortRef): boolean {
    const s = usePlanner.getState(), { layout, added } = wireNodes(s.design.layout, s.catalog, a, b, s.wireNode);
    if (added) s.change(() => layout); else s.notify('These nodes are already wired.');
    return true;
  }

  private key(e: KeyboardEvent) {
    if (isTyping(e.target) || document.querySelector('dialog[open]')) return;
    const s = usePlanner.getState(), key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    // A focused button keeps its own keys.
    if (e.target instanceof HTMLButtonElement && (key === ' ' || key === 'enter')) return;
    const run = (f: () => void) => { e.preventDefault(); f(); this.redraw(); };
    if (ctrl) {
      if (key === 'z') run(e.shiftKey ? s.redo : s.undo);
      else if (key === 'y') run(s.redo);
      else if (key === 'c' && !window.getSelection()?.toString()) run(s.copy);
      else if (key === 'x') run(() => { s.copy(); s.remove(); });
      else if (key === 'v') run(s.paste);
      else if (key === 'd') run(s.duplicate);
      else if (key === 'a') run(() => s.select(s.design.layout.parts.map((p) => p.id)));
      return;
    }
    const step = e.shiftKey ? 5 : 1;
    const arrows: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    if (arrows[key]) run(() => s.nudge(...arrows[key]!));
    else if (key === 'r') run(() => s.rotate(!e.shiftKey));
    else if (key === 'delete' || key === 'backspace' || key === 'x') run(s.remove);
    else if (key === 'escape') run(() => {
      if (this.gesture) { this.gesture = null; this.refresh(); } else if (this.pending) this.pending = null; else if (s.tool !== 'select') s.setTool('select'); else s.select([]);
    });
    else if (key === 'v' || key === '1') run(() => s.setTool('select'));
    else if (key === 'p' || key === '2') run(() => s.setTool('pipe'));
    else if (key === 'c' || key === '3') run(() => s.setTool('connect'));
    else if (key === 'w' || key === '4') run(() => s.setTool('wire'));
    else if (key === 'l' || key === '5') run(() => s.setTool('lock'));
    else if (key === 'b' || key === '6') run(() => s.setTool('paint'));
    else if (key === 'f') run(() => s.zoomTo(s.selection.size ? s.selection : undefined));
  }

  private describe(p: Point): string {
    const s = usePlanner.getState();
    this.reindex();
    const part = this.index.part(p);
    const at = `${Math.floor(p.x)}, ${Math.floor(p.y)}`;
    if (!part) return at;
    const def = s.catalog.get(part.partId)!, end = this.index.end(p);
    const what = end && { input: 'input', output: 'output', both: 'end' }[end.end.port.direction];
    const type = end && (end.end.port.product_type === 'Item' ? 'Item' : end.end.port.width > 1 ? 'Large fluid' : 'Fluid');
    return `${at}   ${def.name}${end ? `   ${type} ${what}` : ''}`;
  }

  // What the pointer is over

  private trace(): Trace {
    const { design: { layout }, catalog } = usePlanner.getState();
    if (this.traced?.layout !== layout || this.traced.catalog !== catalog) this.traced = { layout, catalog, trace: traceLayout(layout, catalog) };
    return this.traced.trace;
  }

  /** Lights up the pipeline under the pointer and says what it carries. */
  private look(p: Point | null, e?: PointerEvent) {
    const s = usePlanner.getState(), clear = () => { this.lit = { key: '', flow: null, machine: null }; if (s.tip) usePlanner.setState({ tip: null }); };
    if (!p || !e || (s.tool !== 'select' && s.tool !== 'connect' && s.tool !== 'paint')) { clear(); return; }
    this.reindex();
    const end = this.index.end(p), top = this.index.part(p), part = end && s.catalog.get(end.part.partId)?.kind === 'machine' ? end.part : top, def = part && s.catalog.get(part.partId);
    if (!part || !def || (def.kind !== 'pipe' && def.kind !== 'machine')) { clear(); return; }
    let port = end?.part.id === part.id ? end.end.port.id : null;
    if (def.kind === 'pipe') port = this.nearEnd(part, def, p);
    const r = this.app.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, key = `${part.id}|${port}`;
    if (key !== this.lit.key || this.traced?.layout !== s.design.layout) {
      const found = port ? this.trace().at({ part: part.id, port }) : null;
      // While piping, only the arrows matter.
      this.lit = { key, flow: s.tool === 'connect' ? null : (found?.flow ?? null), machine: def.kind === 'machine' ? part.id : null };
      usePlanner.setState({ tip: { ...(def.kind === 'pipe' ? this.pipeTip(part, def, found) : this.machineTip(part, def, port)), x, y, docked: this.camera.zoom >= CLOSE } });
    } else if (s.tip) usePlanner.setState({ tip: { ...s.tip, x, y } });
  }

  /** The end nearest to a point, so that the two pipes of a crossing can be told apart. */
  private nearEnd(part: PlacedPart, def: PartDef, p: Point): string | null {
    let near = Infinity, port: string | null = null;
    for (const q of placedEnds(part, def)) { const at = endPoint(q), d = Math.hypot(at.x - p.x, at.y - p.y); if (d < near) { near = d; port = q.port.id; } }
    return port;
  }

  /** The pipe under a point, by the nearest end of its piece. */
  private pipeEnd(p: Point): PortRef | null {
    this.reindex();
    const part = this.index.part(p), def = part && usePlanner.getState().catalog.get(part.partId), port = part && def?.kind === 'pipe' ? this.nearEnd(part, def, p) : null;
    return part && port ? { part: part.id, port } : null;
  }

  private productName(id: string | null) { return (id && usePlanner.getState().data?.products.find((x) => x.id === id)?.name) || 'Unknown product'; }

  /** The machines at both sides of a flow, with equal ones counted together. */
  private ends(flow: Flow): TipRow[] {
    const { design: { layout }, catalog } = usePlanner.getState(), parts = this.byId(), rows: TipRow[] = [];
    for (const [list, way, word] of [[flow.from, 'output', 'From'], [flow.to, 'input', 'To']] as const) {
      const sum = new Map<string, { n: number; amount: number }>();
      const add = (name: string, amount: number) => { const o = sum.get(name) ?? { n: 0, amount: 0 }; o.n++; o.amount += amount; sum.set(name, o); };
      for (const x of list) add(catalog.get(parts.get(x.ref.part)?.partId ?? '')?.name ?? '', x.amount);
      for (const o of flow.outside) if ((o.way === 'in') === (way === 'output')) add('outside', o.amount);
      const all = [...sum].sort((a, b) => b[1].amount - a[1].amount);
      for (const [name, o] of all.slice(0, 5)) rows.push({ way, text: `${word} ${o.n > 1 && name !== 'outside' ? `${o.n} x ` : ''}${name}`, amount: layout.connections.length && (o.amount || flow.known) ? rate(o.amount, false) : '' });
      if (all.length > 5) rows.push({ way, text: `and ${all.length - 5} more`, amount: '' });
    }
    return rows;
  }

  private pipeTip(part: PlacedPart, def: PartDef, found: { flow: Flow; amount: number } | null): Omit<Tip, 'x' | 'y'> {
    const split = splitting(part, usePlanner.getState().design.layout.connections);
    if (split) return { title: found ? `${def.name}, ${this.productName(found.flow.product)}` : def.name, text: split.lines.join('\n'), rows: split.outputs.map((o) => ({ way: 'output' as const, text: o.name, amount: `${exactly(o.amount)}/s` })) };
    if (!found) return { title: def.name, text: 'Not connected to anything.', rows: [] };
    const { flow, amount } = found;
    return { title: this.productName(flow.product), text: flow.known || amount ? `${rate(amount, false)} through this pipe${flow.total > amount * 1.000001 ? `, ${rate(flow.total, false)} in the whole line` : ''}` : 'The amount is not known.', rows: this.ends(flow) };
  }

  /** What each end of a machine carries, or should carry. */
  private portRow(part: PlacedPart, def: PartDef, port: ProductPort): TipRow | null {
    const s = usePlanner.getState(), way = port.direction === 'output' ? 'output' : 'input', found = this.trace().at({ part: part.id, port: port.id });
    if (found) return { way, text: this.productName(found.flow.product), amount: found.amount || found.flow.known ? rate(found.amount, false) : '' };
    if (part.unused?.includes(port.id)) return { way, text: 'Not needed', amount: '', note: 'unused' };
    if (!s.data) return null;
    const x = expectedAt(def, port, s.data, s.design.line.steps.find((q) => q.id === part.step)?.recipeId);
    const kind = port.product_type === 'Item' ? 'item' : port.width > 1 ? 'large fluid' : 'fluid';
    return { way, text: x.products.length ? `${x.products.join(' or ')}${x.more ? ` or ${x.more} more` : ''}` : `Any ${kind}`, amount: x.rate === null ? '' : rate(x.rate, false), note: 'not connected' };
  }

  private machineTip(part: PlacedPart, def: PartDef, port: string | null): Omit<Tip, 'x' | 'y'> {
    const ports = def.ports.filter((p): p is ProductPort => p.type === 'product'), at = ports.find((p) => p.id === port);
    if (at) {
      const row = this.portRow(part, def, at), flow = this.lit.flow;
      return { title: `${def.name}, ${at.direction === 'output' ? 'output' : 'input'}`, rows: [...(row ? [row] : []), ...(flow ? this.ends(flow).filter((r) => (r.way === 'input') === (at.direction === 'output')) : [])] };
    }
    const rows = ports.map((p) => this.portRow(part, def, p)).filter((r): r is TipRow => r !== null && r.note !== 'unused').sort((a, b) => Number(a.way === 'output') - Number(b.way === 'output'));
    // Several ends for the same thing need one line only.
    const once = rows.filter((r, i) => !rows.slice(0, i).some((q) => q.way === r.way && q.text === r.text && q.note === r.note && r.note));
    return { title: def.name, ...(rows.length ? {} : { text: 'It has no pipe ends.' }), rows: once };
  }

  private drawLit() {
    const close = this.camera.zoom >= CLOSE, { tool, brush } = usePlanner.getState();
    // With the paint tool, the light shows what a click would color. One piece gets a frame instead.
    const light = tool === 'paint' ? (brush.color ? parseInt(brush.color.slice(1), 16) : COLORS.select) : COLORS.lit;
    this.glow.clear(); this.under.clear();
    const g = close ? this.under : this.glow, { flow, machine } = this.lit, s = usePlanner.getState(), by = this.byId(), px = U / this.camera.zoom;
    if (flow && !this.gesture && !(tool === 'paint' && brush.scope === 'piece') && useLayers.getState().pipes === 'show') {
      const lines = () => {
        for (const { part, lane } of flow.lanes) {
          const p = by.get(part), def = p && s.catalog.get(p.partId);
          if (!p || !def) continue;
          const { middle, points } = laneLines(def, p.rotation, lane);
          for (const q of points) g.moveTo((q.x + p.x) * U, (q.y + p.y) * U).lineTo((middle.x + p.x) * U, (middle.y + p.y) * U);
        }
        // Links that jump, as with quantum piping.
        for (const id of flow.connections) { const c = this.jumps().get(id), l = c && this.linkLine(c, by, s.catalog); if (l) g.moveTo(l.from.x * U, l.from.y * U).lineTo(l.to.x * U, l.to.y * U); }
      };
      // Close by, the light stays behind the arrows and nodes.
      if (close) {
        lines(); g.stroke({ width: 9, color: light });
        // Only what is in view, as a line can have thousands of pieces.
        const v = this.view(), seen = (p: Point) => p.x > v.x - 6 && p.y > v.y - 6 && p.x < v.x + v.width && p.y < v.y + v.height;
        for (const { part, lane } of flow.lanes) { const p = by.get(part), def = p && s.catalog.get(p.partId); if (p && def?.kind === 'pipe' && seen(p)) drawNodes(g, def, p.rotation, lane, p); }
      }
      else {
        lines(); g.stroke({ width: Math.max(26, 9 * px), color: light, alpha: 0.35, cap: 'round' });
        lines(); g.stroke({ width: Math.max(9, 3 * px), color: light, cap: 'round' });
      }
      for (const [list, color] of [[flow.from, COLORS.output], [flow.to, COLORS.input]] as const) for (const { ref } of list) {
        const p = by.get(ref.part), def = p && s.catalog.get(p.partId), end = p && def && placedEnds(p, def).find((x) => x.port.id === ref.port);
        if (!end) continue;
        const x = Math.min(...end.tiles.map((t) => t.x)), y = Math.min(...end.tiles.map((t) => t.y)), w = Math.max(...end.tiles.map((t) => t.x)) - x + 1, h = Math.max(...end.tiles.map((t) => t.y)) - y + 1, grow = Math.max(4, 2 * px);
        g.rect(x * U - grow, y * U - grow, w * U + 2 * grow, h * U + 2 * grow).stroke({ width: close ? 3 * px : Math.max(6, 2.5 * px), color: close ? light : color });
        if (!close) g.rect(x * U - grow, y * U - grow, w * U + 2 * grow, h * U + 2 * grow).stroke({ width: Math.max(2, px), color: light });
      }
    }
    // Names at the ends of the machine, as in the game.
    const zoom = this.camera.zoom, key = machine && !this.gesture && zoom >= 11 ? `${machine}|${zoom}|${s.design.layout.connections.length}` : '';
    if (key === this.named) return;
    this.named = key;
    this.names.removeChildren().forEach((c) => c.destroy());
    const part = key ? by.get(machine!) : undefined, def = part && s.catalog.get(part.partId);
    if (!part || !def) return;
    const size = Math.min(14, zoom * 0.72) / zoom, back = new Graphics();
    this.names.addChild(back);
    for (const end of placedEnds(part, def)) {
      const row = this.portRow(part, def, end.port);
      if (!row || row.note === 'unused') continue;
      const color = row.way === 'output' ? COLORS.output : COLORS.input, at = endPoint(end, 1.5), upright = end.side === 'top' || end.side === 'bottom', first = end.side === 'left' || end.side === 'bottom';
      const label = new BitmapText({ text: `${row.text}${row.amount ? ` ${row.amount}` : ''}`, style: { fontFamily: 'Segoe UI, Arial, sans-serif', fontSize: 32, fontWeight: '600', fill: COLORS.text } });
      label.scale.set((size * U) / 40);
      label.anchor.set(first ? 1 : 0, 0.5);
      label.rotation = upright ? -Math.PI / 2 : 0;
      label.position.set(at.x * U, at.y * U);
      const long = label.width, thick = size * U * 1.25, x = at.x * U, y = at.y * U, pad = 4 * px;
      const w = upright ? thick : long + 2 * pad, h = upright ? long + 2 * pad : thick;
      back.roundRect(upright ? x - w / 2 : first ? x - w + pad : x - pad, upright ? (first ? y - pad : y - h + pad) : y - h / 2, w, h, 3 * px).fill({ color: COLORS.background, alpha: 0.9 }).stroke({ width: 1.5 * px, color, alpha: row.note ? 0.5 : 1 });
      this.names.addChild(label);
    }
  }

  /** Connections whose ends do not meet. */
  private jumps(): Map<string, Connection> {
    const { design: { layout }, analysis } = usePlanner.getState();
    if (this.far?.layout !== layout || this.far.kinds !== analysis?.kinds) this.far = { layout, kinds: analysis?.kinds, list: new Map(layout.connections.filter((c) => (analysis?.kinds.get(c.id) ?? 'normal') !== 'normal').map((c) => [c.id, c])) };
    return this.far.list;
  }
  private far: { layout: Layout; kinds: Analysis['kinds'] | undefined; list: Map<string, Connection> } | null = null;

  // Helpers

  private reindex() {
    const { design: { layout }, catalog } = usePlanner.getState();
    if (this.indexed.layout === layout && this.indexed.catalog === catalog) return;
    this.index = new TileIndex(layout, catalog);
    this.index.hidden = (def) => this.isHidden(def);
    this.indexed = { layout, catalog };
  }

  /** The pipe node nearest to a point. */
  private spotAt(p: Point): Spot | null {
    const seen = new Set<string>();
    this.reindex();
    let best: Spot | null = null, near = Math.max(0.26, Math.min(0.5, 7 / this.camera.zoom));
    for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) for (const { part, def } of this.index.at({ x: p.x + dx, y: p.y + dy })) {
      if (seen.has(part.id) || this.isHidden(def) || (def.kind !== 'pipe' && def.kind !== 'machine')) continue;
      seen.add(part.id);
      for (const node of nodesOf(part.id, def)) {
        const end = placedEnds(part, def).find((x) => x.port.id === node.ports[0])!, own = def.kind === 'pipe' ? pipeNode(def, part.rotation, def.joinedLanes ? null : (end.port.lane ?? ''), end.port.id).at : null, at = own ? { x: own.x + part.x, y: own.y + part.y } : endPoint(end, 0), d = Math.hypot(at.x - p.x, at.y - p.y);
        if (d < near) { near = d; best = { node, at }; }
      }
    }
    return best;
  }

  /** The arrow nearest to a point. */
  private arrowAt(p: Point): { c: Connection; from: Point; to: Point } | null {
    const { catalog, design: { layout } } = usePlanner.getState(), by = this.byId();
    let best: { c: Connection; from: Point; to: Point } | null = null, near = Math.min(0.3, 8 / this.camera.zoom);
    if (useLayers.getState().pipes === 'show') for (const c of layout.connections) {
      const a = by.get(c.from.part);
      // Far away parts are skipped, as there can be thousands of arrows.
      if (!a || Math.abs(a.x - p.x) > 40 || Math.abs(a.y - p.y) > 40) continue;
      const l = this.linkLine(c, by, catalog), d = l ? distanceToLine(p, l.from, l.to) : Infinity;
      if (d < near) { near = d; best = { c, from: l!.from, to: l!.to }; }
    }
    return best;
  }

  private pipe(done: Piped) {
    const s = usePlanner.getState();
    if (done.error !== undefined) s.notify(done.error); else s.change(() => done.layout);
  }

  private nodeAt(p: Point) {
    const hit = this.index.node(p);
    return hit && { ref: { part: hit.part.id, port: hit.node.port.id }, at: hit.node.centre };
  }

  /** Top-left tile of what is being placed, with its middle under the pointer. */
  private placeAt(p: Point): Point | null {
    const { placing, catalog } = usePlanner.getState();
    if (!placing) return null;
    let w = 1, h = 1;
    for (const part of placing.parts) { const b = partBox(part, catalog); w = Math.max(w, b.x + b.width); h = Math.max(h, b.y + b.height); }
    return { x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2) };
  }

  /** Parts by id, where they are drawn right now. */
  private byId(): Map<string, PlacedPart> {
    const g = this.gesture, { parts } = usePlanner.getState().design.layout, move = g?.kind === 'move' ? `${g.offset.x},${g.offset.y}` : '';
    if (this.where?.parts !== parts || this.where.move !== move || this.where.gesture !== (move ? g : null)) this.where = { parts, move, gesture: move ? g : null, map: this.locate() };
    return this.where.map;
  }
  private where: { parts: PlacedPart[]; move: string; gesture: Gesture | null; map: Map<string, PlacedPart> } | null = null;
  private locate() {
    const g = this.gesture;
    return new Map(usePlanner.getState().design.layout.parts.map((p) => [p.id, g?.kind === 'move' && g.ids.has(p.id) ? { ...p, x: p.x + g.offset.x, y: p.y + g.offset.y } : p]));
  }

  /** The arrow of a connection. It goes from node to node, in the colour of the node it leaves. */
  private linkLine(c: Connection, by: Map<string, PlacedPart>, catalog: Catalog) {
    const find = (r: PortRef) => {
      const p = by.get(r.part), def = p && catalog.get(p.partId), end = p && def && placedEnds(p, def).find((e) => e.port.id === r.port);
      if (!p || !def || !end) return null;
      if (def.kind !== 'pipe') return { end, at: endPoint(end, 0), gap: 0.4, color: null };
      const node = pipeNode(def, p.rotation, def.joinedLanes ? null : end.port.lane ?? '', end.port.id);
      // What leaves a bypass along the valve runs beside the output node, so that both can be seen.
      return { end, def, at: { x: node.at.x + p.x, y: node.at.y + p.y }, gap: nodeSize(def, def.joinedLanes ? null : end.port.lane ?? ''), color: node.color };
    };
    const a = find(c.from), b = find(c.to);
    if (!a || !b) return null;
    // The bypass node keeps its own double arrow.
    const bypass = 'def' in a && !!a.def && isValve(a.def) && a.end.port.id.startsWith('side_');
    if (bypass) {
      const flat = a.end.side === 'left' || a.end.side === 'right';
      if (flat ? Math.abs(b.at.x - a.at.x) < 0.3 : Math.abs(b.at.y - a.at.y) < 0.3) { const away = (a.end.side === 'left' || a.end.side === 'top' ? 1 : -1) * 0.27; for (const e of [a, b]) e.at = flat ? { x: e.at.x + away, y: e.at.y } : { x: e.at.x, y: e.at.y + away }; }
    }
    const dx = b.at.x - a.at.x, dy = b.at.y - a.at.y, l = Math.hypot(dx, dy) || 1, wide = Math.min(a.end.port.width, b.end.port.width) >= 2;
    // Between ends that nearly meet, the arrow keeps a little length.
    const room = Math.max(0, l - 0.24), fit = Math.min(1, room / (a.gap + b.gap)), at = (p: Point, d: number) => ({ x: p.x + (dx / l) * d, y: p.y + (dy / l) * d });
    return { touching: endsTouch(a.end, b.end), from: at(a.at, a.gap * fit), to: at(b.at, -b.gap * fit), node: bypass ? null : a.color && a.at, color: a.color ? PIPE_COLORS[a.color] : COLORS.output, wide };
  }

  private wireLine(from: PortRef, to: PortRef, by: Map<string, PlacedPart>, catalog: Catalog) {
    const find = (r: PortRef) => { const p = by.get(r.part), d = p && catalog.get(p.partId); return p && d && placedNodes(p, d).find((n) => n.port.id === r.port); };
    const a = find(from), b = find(to);
    if (!a || !b) return null;
    // Nodes of a pole share its middle, so their wires are drawn side by side.
    const color = a.port.color ?? b.port.color, lane = ['red', 'blue', 'green', 'yellow'].indexOf(color?.split('_')[0] ?? '');
    const dx = b.centre.x - a.centre.x, dy = b.centre.y - a.centre.y, l = Math.hypot(dx, dy) || 1, o = lane < 0 ? 0 : (lane - 1.5) * 0.18;
    const shift = (p: Point) => ({ x: p.x - (dy / l) * o, y: p.y + (dx / l) * o });
    return { from: shift(a.centre), to: shift(b.centre), color: NODE_COLORS[color?.split('_')[0] ?? ''] ?? 0xe0e0e0 };
  }

  // Drawing

  private refresh() { this.stale.parts = true; this.stale.links = true; this.redraw(); }
  private redraw() { if (!this.frame && !this.dead) this.frame = requestAnimationFrame(() => { this.frame = 0; if (!this.dead && this.app.renderer) this.draw(); }); }

  private draw() {
    const { x, y, zoom } = this.camera;
    this.world.scale.set(zoom / U);
    this.world.position.set(-x * zoom, -y * zoom);
    this.reindex();
    this.drawGrid();
    if (this.stale.parts) this.syncParts();
    const thin = thinness(zoom);
    if (thin !== this.thin) { this.thin = thin; this.stale.links = true; }
    if (this.stale.links) this.drawLinks();
    this.stale = { parts: false, links: false };
    this.cull();
    this.drawLit();
    this.drawTop();
    this.app.renderer.render(this.app.stage);
  }

  private view(): Box { return { x: this.camera.x, y: this.camera.y, width: this.app.screen.width / this.camera.zoom, height: this.app.screen.height / this.camera.zoom }; }

  private drawGrid() {
    const g = this.grid.clear(), v = this.view(), z = this.camera.zoom, px = U / z;
    const lines = (step: number, color: number, width: number) => {
      for (let x = Math.ceil(v.x / step) * step; x <= v.x + v.width; x += step) g.moveTo(x * U, v.y * U).lineTo(x * U, (v.y + v.height) * U);
      for (let y = Math.ceil(v.y / step) * step; y <= v.y + v.height; y += step) g.moveTo(v.x * U, y * U).lineTo((v.x + v.width) * U, y * U);
      g.stroke({ width: width * px, color });
    };
    // One dot per tile, like the calculator's background. The page draws them, which costs next to nothing.
    const { style } = this.host;
    style.setProperty('--tile', z >= 7 ? `${z}px` : '0');
    style.backgroundPosition = `${-v.x * z - z / 2}px ${-v.y * z - z / 2}px`;
    lines(z < 3 ? 50 : 10, COLORS.grid, 1);
  }

  private syncParts() {
    const { catalog, design: { layout } } = usePlanner.getState(), by = this.byId();
    if (this.paints?.layout !== layout || this.paints.catalog !== catalog) this.paints = { layout, catalog, map: paintOf(layout, catalog) };
    const paints = this.paints.map;
    for (const [id, old] of this.shown) if (!by.has(id)) { old.box.destroy({ children: true }); this.shown.delete(id); }
    for (const part of by.values()) {
      const def = catalog.get(part.partId), paint = paints.get(part.id), look = paint && JSON.stringify(paint);
      let s = this.shown.get(part.id);
      if (!s || s.paint !== look || s.def !== def || s.part.rotation !== part.rotation || s.part.partId !== part.partId) {
        s?.box.destroy({ children: true });
        s = { ...this.makePart(part, def, paint), ...(look ? { paint: look } : {}) };
        this.shown.set(part.id, s);
        this.parts.addChild(s.box);
      }
      s.part = part;
      s.box.position.set(part.x * U, part.y * U);
    }
  }

  private paints: { layout: Layout; catalog: Catalog; map: Map<string, Record<string, string>> } | null = null;

  private makePart(part: PlacedPart, def: PartDef | undefined, paint?: Record<string, string>): Shown {
    const box = new Container();
    if (!def) {
      box.addChild(new Graphics().rect(0, 0, U, U).fill({ color: COLORS.error, alpha: 0.4 }).stroke({ width: 2, color: COLORS.error }));
      return { part, def, box };
    }
    box.addChild(new Graphics(partGraphics(def, part.rotation, paint)));
    if (def.kind === 'pipe') return { part, def, box };
    const size = rotatedSize(def.size, part.rotation), tall = size.y > size.x * 1.4;
    const long = Math.max(size.x, size.y) * U * 0.9, short = Math.min(size.x, size.y) * U;
    const label = new BitmapText({ text: labelOf(def), style: { fontFamily: 'Segoe UI, Arial, sans-serif', fontSize: 32, fontWeight: '600', fill: COLORS.name } });
    label.scale.set(Math.min((tall ? long : size.x * U * 0.9) / label.width, (short * 0.4) / label.height, 4));
    label.anchor.set(0.5);
    label.rotation = tall ? -Math.PI / 2 : 0;
    label.position.set((size.x * U) / 2, (size.y * U) / 2 + (def.pole ? U * 0.62 : 0));
    box.addChild(label);
    return { part, def, box, label };
  }

  /** Whether a layer that is switched off holds this part. */
  private isHidden(def: PartDef | undefined): boolean {
    const l = useLayers.getState();
    return (def?.kind === 'pipe' ? l.pipes : l.machines) === 'hide';
  }

  /** Hides what is off screen or too small to read. */
  private cull() {
    const v = this.view(), scale = this.camera.zoom / U;
    const layers = useLayers.getState(), { building } = usePlanner.getState();
    this.flows.visible = layers.pipes === 'show' && this.camera.zoom >= 5 && this.gesture?.kind !== 'move';
    // Labels at the edge, once they can be read.
    for (const c of this.outside.children) if (c instanceof BitmapText) c.visible = 0.8 * 32 * scale > 6;
    for (const s of this.shown.values()) {
      const b = s.def ? rotatedSize(s.def.size, s.part.rotation) : { x: 1, y: 1 };
      // The margin covers masts that stand outside the listed size.
      // In a step of the build guide, only what it places stands out.
      s.box.alpha = Math.min(layers.machines === 'faded' && s.def?.kind !== 'pipe' ? 0.25 : 1, !building || building.ids.has(s.part.id) ? 1 : building.beside.has(s.part.id) ? 0.45 : 0.12);
      s.box.visible = !this.isHidden(s.def) && s.part.x < v.x + v.width + 3 && s.part.x + b.x > v.x - 3 && s.part.y < v.y + v.height + 3 && s.part.y + b.y > v.y - 3;
      if (s.label) s.label.visible = s.label.scale.y * 32 * scale > 5;
    }
  }

  /** A triangle around `at` that points the way from `from` to `to`. The caller fills it. */
  private triangle(g: Graphics, at: Point, from: Point, to: Point, size: number) {
    const dx = to.x - from.x, dy = to.y - from.y, l = Math.hypot(dx, dy) || 1, ux = (dx / l) * size, uy = (dy / l) * size, x = at.x * U, y = at.y * U;
    g.poly([x + ux, y + uy, x - ux - uy, y - uy + ux, x - ux + uy, y - uy - ux]);
  }

  /** An arrow with a shaft. The caller fills it. */
  private beam(g: Graphics, { from, to, wide }: { from: Point; to: Point; wide: boolean }) {
    const dx = (to.x - from.x) * U, dy = (to.y - from.y) * U, l = Math.hypot(dx, dy);
    if (!l) return;
    const size = (wide ? 2 : 1) * this.thin, head = Math.min(l, 9 * size), ux = dx / l, uy = dy / l, x = from.x * U, y = from.y * U, w = 2.5 * size, h = 6 * size;
    const mx = x + ux * (l - head), my = y + uy * (l - head);
    if (l > head) g.poly([x - uy * w, y + ux * w, mx - uy * w, my + ux * w, mx + uy * w, my - ux * w, x + uy * w, y - ux * w]);
    g.poly([mx - uy * h, my + ux * h, x + dx, y + dy, mx + uy * h, my - ux * h]);
  }

  private drawLinks() {
    const s = usePlanner.getState(), g = this.links.clear(), m = this.marks.clear(), by = this.byId(), { layout } = s.design, moving = this.gesture?.kind === 'move', f = moving ? this.flows : this.flows.clear();
    const problems = s.analysis?.problems.filter((p) => p.severity === 'error') ?? [];
    const badLinks = new Set(problems.flatMap((p) => [p.connection, p.wire]));
    const layers = useLayers.getState(), step = s.building?.ids, dim = (...ids: string[]) => !!step && !ids.some((id) => step.has(id));
    // Wires would only be in the way while piping.
    if (layers.wires === 'show' && s.tool !== 'connect') for (const w of layout.wires) {
      const l = this.wireLine(w.from, w.to, by, s.catalog);
      if (!l) continue;
      const bad = badLinks.has(w.id);
      if (s.selection.has(w.id)) g.moveTo(l.from.x * U, l.from.y * U).lineTo(l.to.x * U, l.to.y * U).stroke({ width: 10 * this.thin, color: COLORS.select, alpha: 0.6 });
      // Wires keep the colour of their node, which can be red, so a problem shows as a wide glow.
      if (bad) g.moveTo(l.from.x * U, l.from.y * U).lineTo(l.to.x * U, l.to.y * U).stroke({ width: 16 * this.thin, color: COLORS.error, alpha: 0.5 });
      g.moveTo(l.from.x * U, l.from.y * U).lineTo(l.to.x * U, l.to.y * U).stroke({ width: 3 * this.thin, color: l.color, alpha: dim(w.id) ? 0.1 : 0.9 });
    }
    // All arrows of one colour are drawn in one go, which keeps large layouts fast.
    const h = this.glows.clear(), beams = new Map<number, NonNullable<ReturnType<Scene['linkLine']>>[]>(), faint: NonNullable<ReturnType<Scene['linkLine']>>[] = [];
    if (layers.pipes === 'show') for (const c of layout.connections) {
      // While dragging, ordinary joints are hidden, which keeps large layouts smooth.
      if (moving && s.analysis?.kinds.get(c.id) === 'normal' && !s.selection.has(c.id)) continue;
      const l = this.linkLine(c, by, s.catalog);
      if (!l) continue;
      if (dim(c.from.part, c.to.part)) { faint.push(l); continue; }
      const kind = s.analysis?.kinds.get(c.id) ?? (l.touching ? 'normal' : 'simple');
      // Quantum piping, problems and the selection show as a glow behind the arrow.
      const glow = badLinks.has(c.id) ? COLORS.error : kind === 'normal' ? null : COLORS[kind];
      const line = () => h.moveTo(l.from.x * U, l.from.y * U).lineTo(l.to.x * U, l.to.y * U);
      if (s.selection.has(c.id)) line().stroke({ width: 26 * this.thin, color: COLORS.select, alpha: 0.8 });
      if (glow !== null) {
        const width = (badLinks.has(c.id) ? 22 : 13) * this.thin;
        // The dark rim keeps orange visible on the bronze of item pipes.
        line().stroke({ width: width + 5 * this.thin, color: COLORS.background });
        line().stroke({ width, color: glow });
      }
      const list = beams.get(l.color);
      if (list) list.push(l); else beams.set(l.color, [l]);
    }
    const on = moving ? g : f, tips = new Map([...beams.values()].flat().flatMap((l) => (l.node ? [[`${l.node.x},${l.node.y}`, l] as const] : [])));
    for (const l of faint) this.beam(on, l);
    if (faint.length) on.fill({ color: PIPE_COLORS.arrow, alpha: 0.07 });
    for (const [color, list] of beams) { for (const l of list) this.beam(on, l); on.fill({ color, alpha: 0.95 }); }
    // The white arrow on each node says where it sends things.
    for (const l of tips.values()) this.triangle(on, l.node!, l.from, l.to, l.wide ? 7 : 4);
    if (tips.size) on.fill(PIPE_COLORS.arrow);
    this.drawOutside(by);
    const outline = (id: string, color: number, width: number) => {
      const p = by.get(id);
      if (!p) return;
      const b = partBox(p, s.catalog);
      m.rect(b.x * U, b.y * U, b.width * U, b.height * U).stroke({ width, color });
    };
    // Tiles belong to the checked layout, so they are hidden while parts are being dragged.
    const current = s.analysed === layout && this.gesture?.kind !== 'move';
    if (current) for (const p of problems) {
      for (const t of p.tiles ?? []) m.rect(t.x * U, t.y * U, U, U).fill({ color: COLORS.error, alpha: 0.55 });
      if (!p.connection && !p.wire) for (const id of p.parts) outline(id, COLORS.error, 4);
    }
    for (const p of layout.parts) if (p.locked) outline(p.id, COLORS.locked, 3);
    for (const a of layout.areas ?? []) m.rect(a.x * U, a.y * U, a.width * U, a.height * U).fill({ color: COLORS.locked, alpha: 0.1 }).stroke({ width: 4, color: COLORS.locked });
    // The edge of the map, when something may stick out past it.
    if (layout.parts.some((p) => p.out)) { const b = innerBox([...by.values()], s.catalog); if (b) m.rect(b.x * U, b.y * U, b.width * U, b.height * U).stroke({ width: Math.max(6, 60 / this.camera.zoom), color: COLORS.error, alpha: 0.9 }); }
    for (const id of s.selection) outline(id, COLORS.select, this.camera.zoom >= CLOSE ? 3 : 7);
  }

  /** Marks where something enters or leaves the layout, with what and how much. */
  private drawOutside(by: Map<string, PlacedPart>) {
    const { design: { layout }, catalog } = usePlanner.getState();
    this.outside.removeChildren().forEach((c) => c.destroy({ children: true }));
    if (!layout.outside?.length) return;
    const g = new Graphics();
    this.outside.addChild(g);
    for (const o of layout.outside) {
      const part = by.get(o.at.part), def = part && catalog.get(part.partId);
      if (!part || !def || (o.power ? useLayers.getState().wires : useLayers.getState().pipes) === 'hide') continue;
      const color = o.way === 'in' ? COLORS.input : COLORS.output, end = placedEnds(part, def).find((e) => e.port.id === o.at.port);
      const amount = o.power ? `${(o.amount / (o.amount >= 1e6 ? 1e6 : 1e3)).toLocaleString('en-US', { maximumFractionDigits: 1 })} ${o.amount >= 1e6 ? 'MMF/s' : 'kMF/s'}` : `${o.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}/s`;
      const label = new BitmapText({ text: `${o.name} ${amount}`, style: { fontFamily: 'Segoe UI, Arial, sans-serif', fontSize: 32, fontWeight: '600', fill: color } });
      label.scale.set(0.8);
      if (end) {
        const near = endPoint(end, 1), far = endPoint(end, 3);
        g.moveTo(near.x * U, near.y * U).lineTo(far.x * U, far.y * U).stroke({ width: 6, color });
        const [a, b] = o.way === 'in' ? [far, near] : [near, far];
        this.triangle(g, { x: a.x + (b.x - a.x) * 0.6, y: a.y + (b.y - a.y) * 0.6 }, a, b, 14);
        g.fill(color);
        label.anchor.set(end.side === 'left' ? 1 : end.side === 'right' ? 0 : 0.5, 0.5);
        const at = endPoint(end, end.side === 'left' || end.side === 'right' ? 3.6 : 4.4);
        label.position.set(at.x * U, at.y * U);
      } else {
        const node = placedNodes(part, def).find((n) => n.port.id === o.at.port);
        if (!node) { label.destroy(); continue; }
        // Nodes of one pole share its middle, so the marks are stacked.
        const row = layout.outside.filter((x) => x.at.part === part.id).indexOf(o);
        g.circle(node.centre.x * U, node.centre.y * U, 40 + row * 8).stroke({ width: 5, color });
        label.anchor.set(0.5, 1);
        label.position.set(node.centre.x * U, (node.centre.y - 1.5 - row * 0.9) * U);
      }
      this.outside.addChild(label);
    }
  }

  private drawTop() {
    const s = usePlanner.getState(), g = this.top.clear(), p = this.pointer, px = U / this.camera.zoom, by = this.byId();
    this.ghost.removeChildren().forEach((c) => c.destroy({ children: true }));
    const range = (part: PlacedPart, def: PartDef | undefined) => {
      const radius = def?.pole?.range ?? def?.spacing ?? def?.reach;
      if (!def || !radius) return;
      const b = partBox(part, s.catalog);
      g.circle((b.x + b.width / 2) * U, (b.y + b.height / 2) * U, radius * U).fill({ color: 0x40e0d0, alpha: 0.05 }).stroke({ width: 2 * px, color: 0x40e0d0, alpha: 0.8 });
    };
    if (s.selection.size <= 20) for (const id of s.selection) { const part = by.get(id); if (part) range(part, s.catalog.get(part.partId)); }
    const show = (clip: Clip) => {
      const under = new Map<string, PlacedPart>();
      for (const part of clip.parts) {
        const def = s.catalog.get(part.partId), b = partBox(part, s.catalog);
        range(part, def);
        if (clip.parts.length <= 200) for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) for (const e of this.index.at({ x, y })) under.set(e.part.id, e.part);
        if (def) { const d = new Graphics(partGraphics(def, part.rotation)); d.position.set(part.x * U, part.y * U); d.alpha = 0.7; this.ghost.addChild(d); }
      }
      const test = checkLayout({ ...addClip({ parts: [...under.values()], connections: [], wires: [], settings: s.design.layout.settings }, { ...clip, connections: [], wires: [] }) }, s.catalog).filter((x) => x.severity === 'error');
      const mine = new Set(clip.parts.map((x) => x.id));
      for (const problem of test) if (problem.parts.some((id) => mine.has(id))) for (const t of problem.tiles ?? []) g.rect(t.x * U, t.y * U, U, U).fill({ color: COLORS.error, alpha: 0.6 });
    };
    const gesture = this.gesture;
    if (s.tool === 'paint' && s.brush.scope === 'piece' && p) {
      const at = this.pipeEnd(p), part = at && by.get(at.part);
      if (part) { const b = partBox(part, s.catalog); g.rect(b.x * U, b.y * U, b.width * U, b.height * U).stroke({ width: 3 * px, color: s.brush.color ? parseInt(s.brush.color.slice(1), 16) : COLORS.select }); }
    }
    if (s.tool === 'connect' && p) {
      const target = this.spotAt(p), ring = (at: Point, color: number) => g.circle(at.x * U, at.y * U, Math.max(0.27 * U, 7 * px)).stroke({ width: Math.max(0.05 * U, 2 * px), color });
      const moving = gesture?.kind === 'arrow' ? gesture : null, first = moving?.from ?? this.begun, arrow = !first && !target ? this.arrowAt(p) : null;
      if (first) {
        const a = first.at, b = target?.at ?? p, back = moving?.move?.which === 'from';
        // The same arrow once more takes it out, which shows in red.
        const color = target && !moving?.move && sameArrows(s.design.layout, s.catalog, first.node, target.node).length ? COLORS.error : COLORS.select;
        ring(a, color);
        g.moveTo(a.x * U, a.y * U).lineTo(b.x * U, b.y * U).stroke({ width: Math.max(0.09 * U * this.thin, 2 * px), color });
        if (Math.hypot(a.x - b.x, a.y - b.y) > 0.3) { const [m, n] = back ? [b, a] : [a, b]; this.triangle(g, { x: (m.x + n.x) / 2, y: (m.y + n.y) / 2 }, m, n, Math.max(0.2 * U * this.thin, 6 * px)); g.fill(color); }
      }
      if (target) ring(target.at, COLORS.select);
      // The arrow that a click would take.
      if (arrow) g.moveTo(arrow.from.x * U, arrow.from.y * U).lineTo(arrow.to.x * U, arrow.to.y * U).stroke({ width: Math.max(0.34 * U * this.thin, 8 * px), color: COLORS.select, alpha: 0.55 });
    }
    if (gesture?.kind === 'pipe') show({ parts: pipeRun(s.pipeStyle, gesture.from, gesture.to, s.acrossFirst), connections: [], wires: [] });
    else if (gesture?.kind === 'box') {
      const { from: a, to: b, lock } = gesture, r = lock ? areaOf(a, b) : { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
      g.rect(r.x * U, r.y * U, r.width * U, r.height * U).fill({ color: COLORS.select, alpha: 0.12 }).stroke({ width: 1.5 * px, color: COLORS.select });
    } else if (p && s.tool === 'pipe') { const { tile, style } = pipeAt(this.index, p, s.pipeStyle); show({ parts: pipeRun(style, tile, tile, true), connections: [], wires: [] }); }
    else if (p && s.tool === 'place' && s.placing) {
      const at = this.placeAt(p)!;
      show({ ...s.placing, parts: s.placing.parts.map((x, i) => ({ ...x, id: `ghost${i}`, x: x.x + at.x, y: x.y + at.y })) });
    } else if (s.tool === 'wire') {
      const target = p && this.nodeAt(p);
      if (target) g.circle(target.at.x * U, target.at.y * U, 0.42 * U).stroke({ width: 3 * px, color: COLORS.select });
      if (this.pending) {
        const a = this.pending.at, b = target?.at ?? p;
        g.circle(a.x * U, a.y * U, 0.42 * U).stroke({ width: 3 * px, color: COLORS.select });
        if (b) g.moveTo(a.x * U, a.y * U).lineTo(b.x * U, b.y * U).stroke({ width: 2 * px, color: COLORS.select });
      }
    }
  }
}

