import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  ViewChild,
  inject,
} from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { api, NetworkError } from "./api";
import {
  Box,
  Layer,
  Point,
  Renderer,
  Scene,
  box,
  canvas,
  fresh,
  loadImage,
} from "./scene";
import { Icon } from "./icon";

type Tool = "adjust" | "crop" | "brush" | "text" | "move";
type Card = {
  id: string;
  name: string;
  preview: string;
  version: number;
  updated: number;
};
type SaveInfo = { id: string; version: number };
type Action = {
  start: Point;
  before: Scene;
  layer?: Layer;
  x?: number;
  y?: number;
};
type Page = "home" | "editor" | "catalog" | "settings";
type Modal = "auth" | "export" | "preview" | "new" | "";
type Profile = {
  email: string | null;
  displayName?: string;
  exportFormat?: "png" | "jpeg";
};
const paths: Record<Page, string> = {
  home: "/",
  editor: "/editor",
  catalog: "/catalog",
  settings: "/settings",
};
function currentPage(): Page {
  return (
    (Object.keys(paths) as Page[]).find(
      (key) => paths[key] === location.pathname.replace(/\/$/, ""),
    ) ?? "home"
  );
}

@Component({
  selector: "foto-app",
  imports: [Icon],
  templateUrl: "./studio.html",
})
class Studio implements AfterViewInit {
  @ViewChild("art") art!: ElementRef<HTMLCanvasElement>;
  @ViewChild("picker") picker!: ElementRef<HTMLInputElement>;
  private change = inject(ChangeDetectorRef);
  renderer = new Renderer();
  tools: { id: Tool; label: string }[] = [
    { id: "adjust", label: "Корекція" },
    { id: "crop", label: "Кадр" },
    { id: "brush", label: "Пензель" },
    { id: "text", label: "Текст" },
    { id: "move", label: "Рух" },
  ];
  sliders = [
    { key: "brightness", name: "Яскравість" },
    { key: "contrast", name: "Контраст" },
    { key: "saturation", name: "Насиченість" },
  ] as const;
  presets = [
    { name: "Оригінал", v: [100, 100, 100] },
    { name: "Плівка", v: [112, 86, 73] },
    { name: "Нуар", v: [103, 124, 0] },
  ];
  tool: Tool = "adjust";
  modal: Modal = "";
  page: Page = currentPage();
  displayName = "";
  preferredFormat: "png" | "jpeg" = "png";
  previewUrl = "";
  previewName = "";
  previewId = "";
  get greeting() {
    return this.displayName || this.email.split("@")[0];
  }
  date(value: number) {
    return new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(value);
  }
  applyProfile(p: Profile) {
    this.email = p.email || "";
    this.displayName = p.displayName || "";
    this.preferredFormat = p.exportFormat || "png";
    this.format = this.preferredFormat;
  }
  route(page: Page) {
    if (location.pathname !== paths[page])
      history.pushState(null, "", paths[page]);
    this.page = page;
    this.notice = "";
    this.show("");
    window.scrollTo(0, 0);
  }
  navigate(page: Page) {
    this.route(page);
    if ((page === "home" || page === "catalog") && this.email)
      void this.work(() => this.loadGallery());
  }
  @HostListener("window:popstate") historyPage() {
    this.navigate(currentPage());
  }
  async settings(endpoint: string, data: unknown, form: HTMLFormElement) {
    await this.work(async () => {
      this.applyProfile(await api<Profile>("account/" + endpoint, "PUT", data));
      for (const field of Array.from(
        form.querySelectorAll<HTMLInputElement>('input[type="password"]'),
      ))
        field.value = "";
      this.say(
        endpoint === "profile"
          ? "Налаштування збережено."
          : endpoint === "email"
            ? "Email оновлено."
            : "Пароль змінено.",
      );
    });
  }
  passwordChange(
    current: string,
    next: string,
    repeat: string,
    form: HTMLFormElement,
  ) {
    if (next !== repeat) {
      this.fail(Error("Нові паролі не збігаються."));
      return;
    }
    void this.settings(
      "password",
      { currentPassword: current, newPassword: next },
      form,
    );
  }
  title = "Перед стартом";
  email = "";
  notice = "";
  error = "";
  busy = false;
  ready = false;
  authMode: "login" | "register" = "login";
  pending: "save" | "" = "";
  format: "png" | "jpeg" = "png";
  source = "";
  srcWidth = 0;
  srcHeight = 0;
  scene: Scene = fresh(640, 427);
  original?: HTMLImageElement;
  id = "";
  version = 0;
  private uncertainUpdate?: { name: string; scene: string; version: number };
  private creationId = "";
  private copyCreationId = "";
  dirty = false;
  selected = "";
  undoStack: Scene[] = [];
  redoStack: Scene[] = [];
  action?: Action;
  guide?: Box;
  text = "Ваш текст";
  color = "#ff845e";
  size = 24;
  cards: Card[] = [];
  search = "";
  order: "recent" | "name" = "recent";
  get visibleCards() {
    const query = this.search.trim().toLocaleLowerCase("uk");
    const matches = this.cards.filter((c) =>
      c.name.toLocaleLowerCase("uk").includes(query),
    );
    return this.order === "name"
      ? matches.sort(
          (a, b) =>
            a.name.localeCompare(b.name, "uk") || a.id.localeCompare(b.id),
        )
      : matches.sort(
          (a, b) => b.updated - a.updated || a.id.localeCompare(b.id),
        );
  }
  get layer() {
    return this.scene.layers.find((l) => l.id === this.selected);
  }
  get width() {
    return this.scene.turn % 2 ? this.scene.crop.h : this.scene.crop.w;
  }
  get height() {
    return this.scene.turn % 2 ? this.scene.crop.w : this.scene.crop.h;
  }
  get layers() {
    return [...this.scene.layers].reverse();
  }
  val(e: Event) {
    return (e.target as HTMLInputElement).value;
  }
  async ngAfterViewInit() {
    try {
      const img = await loadImage("/launch.jpg");
      const c = canvas(img.naturalWidth, img.naturalHeight);
      c.getContext("2d")!.drawImage(img, 0, 0);
      const source = c.toDataURL("image/jpeg", 0.94);
      this.replace(await loadImage(source), source, "Перед стартом");
      this.applyProfile(await api<Profile>("account/me"));
      if (this.email && (this.page === "home" || this.page === "catalog"))
        await this.loadGallery();
    } catch (e) {
      this.fail(e);
    } finally {
      this.change.markForCheck();
    }
  }
  replace(
    img: HTMLImageElement,
    src: string,
    name: string,
    scene?: Scene,
    photos = new Map<string, HTMLImageElement>(),
  ) {
    this.creationId = "";
    this.copyCreationId = "";
    this.uncertainUpdate = undefined;
    this.source = src;
    this.original = img;
    this.srcWidth = img.naturalWidth;
    this.srcHeight = img.naturalHeight;
    this.renderer.setImage(img);
    this.renderer.photos = photos;
    this.scene = scene || fresh(this.srcWidth, this.srcHeight);
    this.title = name;
    this.id = "";
    this.version = 0;
    this.selected = "";
    this.guide = undefined;
    this.action = undefined;
    this.undoStack = [];
    this.redoStack = [];
    this.ready = true;
    this.dirty = false;
    this.paint();
  }
  paint() {
    if (this.ready)
      this.renderer.draw(this.art.nativeElement, this.scene, this.guide);
  }
  remember(prev: Scene) {
    this.undoStack.push(prev);
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    const retained = new Set(
      [this.scene, ...this.undoStack].flatMap((s) =>
        s.layers.filter((l) => l.kind === "photo").map((l) => l.id),
      ),
    );
    for (const id of this.renderer.photos.keys()) {
      if (!retained.has(id)) this.renderer.photos.delete(id);
    }
    this.notice = "";
  }
  edit(f: () => void) {
    const prev = structuredClone(this.scene);
    f();
    this.remember(prev);
    this.paint();
  }
  undo(redo = false) {
    const from = redo ? this.redoStack : this.undoStack,
      to = redo ? this.undoStack : this.redoStack;
    const target = from.pop();
    if (!target) return;
    to.push(this.scene);
    this.scene = target;
    this.guide = undefined;
    this.dirty = true;
    this.paint();
  }
  select(t: Tool) {
    this.tool = t;
    this.guide = undefined;
    this.paint();
  }
  setFilter(k: "brightness" | "contrast" | "saturation", n: number) {
    this.edit(() => (this.scene[k] = n));
  }
  setPreset(v: number[]) {
    this.edit(() => {
      [this.scene.brightness, this.scene.contrast, this.scene.saturation] = v;
    });
  }
  presetOn(v: number[]) {
    return (
      this.scene.brightness === v[0] &&
      this.scene.contrast === v[1] &&
      this.scene.saturation === v[2]
    );
  }
  rotate() {
    this.edit(() => (this.scene.turn = (this.scene.turn + 1) % 4));
    this.guide = undefined;
    this.paint();
  }
  mirror() {
    this.edit(() => (this.scene.flip = !this.scene.flip));
  }
  applyCrop() {
    if (this.guide) {
      const area = this.guide;
      this.guide = undefined;
      this.edit(() => (this.scene.crop = area));
    }
  }
  cropCentered(width: number, height: number) {
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || width > this.width || height < 1 || height > this.height) {
      this.say("Введіть цілі розміри в межах поточного кадру.");
      return;
    }
    if (width === this.width && height === this.height) return;
    const crop = this.scene.crop;
    const sideways = this.scene.turn % 2 === 1;
    const w = sideways ? height : width;
    const h = sideways ? width : height;
    this.guide = undefined;
    this.edit(() => {
      this.scene.crop = {
        x: crop.x + Math.floor((crop.w - w) / 2),
        y: crop.y + Math.floor((crop.h - h) / 2),
        w, h,
      };
    });
  }
  resetCrop() {
    this.guide = undefined;
    this.edit(() => {
      this.scene.crop = { x: 0, y: 0, w: this.srcWidth, h: this.srcHeight };
      this.scene.flip = false;
      this.scene.turn = 0;
    });
  }
  position(e: PointerEvent): Point {
    const c = this.art.nativeElement,
      r = c.getBoundingClientRect();
    const p = new DOMPoint(
      ((e.clientX - r.left) * c.width) / r.width,
      ((e.clientY - r.top) * c.height) / r.height,
    ).matrixTransform(this.renderer.transform(this.scene).inverse());
    const b = this.scene.crop;
    return {
      x: Math.round(Math.min(b.x + b.w, Math.max(b.x, p.x))),
      y: Math.round(Math.min(b.y + b.h, Math.max(b.y, p.y))),
    };
  }
  down(e: PointerEvent) {
    if (
      !this.ready ||
      this.busy ||
      this.tool === "adjust" ||
      e.button !== 0 ||
      this.action
    )
      return;
    const p = this.position(e);
    this.art.nativeElement.setPointerCapture(e.pointerId);
    if (this.tool === "text" || this.tool === "brush") {
      if (this.scene.layers.length >= 100) {
        this.say("Досягнуто межі у 100 шарів.");
        return;
      }
      if (this.tool === "text" && !this.text.trim()) {
        this.say("Введіть текст підпису.");
        return;
      }
      const base = {
        id: crypto.randomUUID(),
        x: p.x,
        y: p.y,
        visible: true,
        opacity: 100,
        color: this.color,
        size: this.size,
      };
      const layer: Layer =
        this.tool === "text"
          ? {
              ...base,
              kind: "text",
              name: this.text.trim(),
              text: this.text.trim(),
            }
          : { ...base, kind: "brush", name: "Мазок", points: [{ x: 0, y: 0 }] };
      const before = structuredClone(this.scene);
      this.scene.layers.push(layer);
      this.selected = layer.id;
      if (layer.kind === "brush") this.action = { start: p, before, layer };
      else this.remember(before);
    } else if (this.tool === "crop") {
      this.guide = undefined;
      this.action = { start: p, before: this.scene };
    } else if (this.layer) {
      this.action = {
        start: p,
        before: structuredClone(this.scene),
        layer: this.layer,
        x: this.layer.x,
        y: this.layer.y,
      };
    }
    this.paint();
  }
  move(e: PointerEvent) {
    const a = this.action;
    if (!a) return;
    const p = this.position(e);
    if (this.tool === "crop") this.guide = box(a.start, p);
    else if (this.tool === "brush" && a.layer?.kind === "brush") {
      const points = a.layer.points,
        x = p.x - a.start.x,
        y = p.y - a.start.y,
        last = points[points.length - 1];
      if (points.length < 6000 && (x !== last.x || y !== last.y))
        points.push({ x, y });
    } else if (this.tool === "move" && a.layer) {
      a.layer.x = a.x! + p.x - a.start.x;
      a.layer.y = a.y! + p.y - a.start.y;
    }
    this.paint();
  }
  up(e: PointerEvent) {
    if (!this.action) return;
    this.move(e);
    if (this.tool === "crop") {
      if (this.guide && (this.guide.w < 2 || this.guide.h < 2))
        this.guide = undefined;
    } else this.remember(this.action.before);
    this.action = undefined;
    this.paint();
  }
  cancel() {
    if (this.action) {
      this.scene = this.action.before;
      this.action = undefined;
      this.guide = undefined;
      this.paint();
    }
  }
  choose(l: Layer) {
    this.selected = l.id;
    this.select("move");
  }
  shift(n: number) {
    const i = this.scene.layers.findIndex((x) => x.id === this.selected),
      j = i + n;
    if (i < 0 || j < 0 || j >= this.scene.layers.length) return;
    this.edit(() => {
      const a = this.scene.layers;
      [a[i], a[j]] = [a[j], a[i]];
    });
  }
  private layerLimit(image?: HTMLImageElement) {
    if (this.scene.layers.length >= 100) return "Досягнуто ліміту у 100 шарів.";
    if (!image) return "";
    const photos = this.scene.layers.filter(l => l.kind === "photo");
    const used = photos.reduce((sum, l) => sum + this.renderer.photos.get(l.id)!.src.length, 0);
    return photos.length >= 12 || used + image.src.length > 6_000_000
      ? "У композиції поміщається до 12 фотошарів і до 6 МБ закодованих фото."
      : "";
  }
  duplicateLayer() {
    const original = this.layer;
    if (!original) return;
    const image = this.renderer.photos.get(original.id);
    const limit = this.layerLimit(image);
    if (limit) {
      this.say(limit);
      return;
    }
    const copy = structuredClone(original);
    copy.id = crypto.randomUUID();
    copy.name = original.name.slice(0, 150) + " (копія)";
    this.edit(() => {
      if (image) this.renderer.photos.set(copy.id, image);
      this.scene.layers.splice(this.scene.layers.indexOf(original) + 1, 0, copy);
    });
    this.choose(copy);
  }
  removeLayer() {
    if (this.layer)
      this.edit(() => {
        this.scene.layers = this.scene.layers.filter(
          (x) => x.id !== this.selected,
        );
        this.selected = "";
      });
  }
  toggle(l: Layer) {
    this.edit(() => (l.visible = !l.visible));
  }
  opacity(n: number) {
    if (this.layer) this.edit(() => (this.layer!.opacity = n));
  }
  layerText(event: Event) {
    const l = this.layer;
    if (l?.kind !== "text") return;
    const field = event.target as HTMLInputElement;
    const value = field.value.trim();
    if (!value || value.length > 160) {
      field.value = l.text;
      this.fail(Error("Підпис має містити від 1 до 160 символів."));
      return;
    }
    field.value = value;
    this.error = "";
    if (value !== l.text)
      this.edit(() => {
        l.text = value;
        l.name = value;
      });
  }
  setTitle(e: Event) {
    const field = e.target as HTMLInputElement;
    const name = field.value.trim();
    if (!name || name.length > 100) {
      field.value = this.title;
      this.fail(Error("Назва має містити від 1 до 100 символів."));
      return;
    }
    field.value = name;
    this.error = "";
    if (name !== this.title) {
      this.title = name;
      this.dirty = true;
    }
  }
  say(s: string) {
    this.notice = s;
    this.change.markForCheck();
  }
  fail(e: unknown) {
    this.error = e instanceof Error ? e.message : "Не вдалося завершити дію.";
    this.change.markForCheck();
  }
  canReplace() {
    return (
      !this.dirty ||
      confirm("Відкрити іншу роботу й відкинути незбережені зміни?")
    );
  }
  resizePhoto(width: number) {
    const layer = this.layer;
    if (layer?.kind === "photo") this.edit(() => (layer.width = width));
  }
  async createCanvas(width: number, height: number, transparent: boolean, color: string) {
    if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 2048)) {
      this.fail(Error("Кожна сторона полотна має становити від 1 до 2048 цілих пікселів."));
      return;
    }
    if (!this.canReplace()) return;
    await this.work(async () => {
      const surface = canvas(width, height);
      if (!transparent) {
        const ctx = surface.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
      }
      const source = surface.toDataURL("image/png");
      this.replace(await loadImage(source), source, "Нове полотно");
      this.dirty = true;
      this.route("editor");
    });
  }
  changeLayerStyle(color: string, size: number) {
    const layer = this.layer;
    if (!layer || layer.kind === "photo" || !/^#[0-9a-f]{6}$/i.test(color) ||
        !Number.isInteger(size) || size < 1 || size > 160) return;
    if (layer.color === color && layer.size === size) return;
    this.edit(() => {
      layer.color = color;
      layer.size = size;
    });
  }
  async upload(e: Event, asLayer = false) {
    const input = e.target as HTMLInputElement,
      file = input.files?.[0];
    input.value = "";
    if (!file || (!asLayer && !this.canReplace())) return;
    await this.work(async () => {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        file.size > 20_000_000
      )
        throw Error("Оберіть JPG, PNG або WebP до 20 МБ.");
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const begins = (...signature: number[]) =>
        signature.every((n, i) => bytes[i] === n);
      const matches =
        file.type === "image/jpeg"
          ? begins(255, 216, 255)
          : file.type === "image/png"
            ? begins(137, 80, 78, 71, 13, 10, 26, 10)
            : begins(82, 73, 70, 70) &&
              String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
      if (!matches)
        throw Error("Вміст файлу не відповідає формату зображення.");
      const url = URL.createObjectURL(file);
      try {
        const img = await loadImage(url);
        const scale = Math.min(
          1,
          (asLayer ? 1024 : 2048) / Math.max(img.width, img.height),
        );
        const c = canvas(
          Math.max(1, Math.round(img.width * scale)),
          Math.max(1, Math.round(img.height * scale)),
        );
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        const src = c.toDataURL(
          file.type === "image/jpeg" ? "image/jpeg" : "image/png",
          0.93,
        );
        if (src.length > 24_000_000)
          throw Error("Зменште розмір зображення й повторіть імпорт.");
        const name = file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "Фото";
        const image = await loadImage(src);
        if (asLayer) {
          const limit = this.layerLimit(image);
          if (limit) throw Error(limit);
          const crop = this.scene.crop,
            ratio = image.naturalHeight / image.naturalWidth;
          const width = Math.max(
            1,
            Math.round(Math.min(crop.w, crop.h / ratio) * 0.6),
          );
          const layer: Layer = {
            kind: "photo",
            id: crypto.randomUUID(),
            name,
            width,
            color: "#ffffff",
            size: 1,
            visible: true,
            opacity: 100,
            x: Math.round(crop.x + (crop.w - width) / 2),
            y: Math.round(crop.y + (crop.h - width * ratio) / 2),
          };
          this.renderer.photos.set(layer.id, image);
          this.edit(() => this.scene.layers.push(layer));
          this.choose(layer);
          this.say("Фото додано окремим шаром.");
          return;
        }
        this.replace(image, src, name);
        this.dirty = true;
        this.route("editor");
        this.say("Фото імпортовано.");
      } finally {
        URL.revokeObjectURL(url);
      }
    });
  }
  async work(f: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    try {
      await f();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
      this.change.markForCheck();
    }
  }
  show(m: Modal) {
    this.error = "";
    if (m !== "preview") this.previewUrl = "";
    this.modal = m;
  }
  auth(next: "save" | "") {
    this.pending = next;
    this.authMode = "login";
    this.show("auth");
  }
  async sign(email: string, password: string) {
    await this.work(async () => {
      const res = await api<Profile>("account/" + this.authMode, "POST", {
        email,
        password,
      });
      this.applyProfile(res);
      const next = this.pending;
      this.pending = "";
      this.show("");
      if (next === "save") await this.persist(false);
      if (this.page === "home" || this.page === "catalog")
        await this.loadGallery();
      this.change.markForCheck();
    });
  }
  async logout() {
    await this.work(async () => {
      await api("account/logout", "POST");
      this.applyProfile({ email: null });
      this.cards = [];
      this.previewUrl = "";
      this.route("home");
      const img = await loadImage("/launch.jpg");
      const c = canvas(img.width, img.height);
      c.getContext("2d")!.drawImage(img, 0, 0);
      const source = c.toDataURL("image/jpeg", 0.94);
      this.replace(await loadImage(source), source, "Перед стартом");
      this.show("");
      this.say("Ви вийшли з акаунта.");
    });
  }
  save(copy = false) {
    if (!this.email) {
      this.auth("save");
      return;
    }
    void this.work(() => this.persist(copy));
  }
  async persist(copy: boolean) {
    const c = canvas(1, 1);
    this.renderer.draw(c, this.scene);
    const scale = Math.min(1, 220 / Math.max(c.width, c.height));
    const thumb = canvas(
      Math.max(1, Math.round(c.width * scale)),
      Math.max(1, Math.round(c.height * scale)),
    );
    thumb.getContext("2d")!.drawImage(c, 0, 0, thumb.width, thumb.height);
    const isNew = !this.id || copy;
    const name = copy
      ? this.title.slice(0, 92).trimEnd() + " — копія"
      : this.title;
    const fields = {
      name,
      scene: {
        ...this.scene,
        layers: this.scene.layers.map(l => l.kind === "photo"
          ? { ...l, source: this.renderer.photos.get(l.id)!.src }
          : l),
      },
      preview: thumb.toDataURL("image/jpeg", 0.7),
    };
    let res: SaveInfo;
    if (isNew) {
      const creationId = copy
        ? (this.copyCreationId ||= crypto.randomUUID())
        : (this.creationId ||= crypto.randomUUID());
      const created = await api<SaveInfo & { matches?: boolean }>("projects", "POST", {
        ...fields, source: this.source, version: 0, creationId,
      });
      // A lost acknowledgement may be followed by more local edits. Apply those
      // to the originally-created revision, preserving later writes from other tabs.
      res = created.matches === false
        ? await api<SaveInfo>("projects/" + created.id, "PUT", { ...fields, version: 1 })
        : created;
      this.creationId = "";
      this.copyCreationId = "";
    } else {
      const path = "projects/" + this.id;
      const previous = this.uncertainUpdate;
      let confirmed = false;
      if (previous) {
        const saved = await api<SaveInfo & { name: string; scene: Scene }>(path);
        if (saved.version === previous.version + 1 && saved.name === previous.name &&
            JSON.stringify(saved.scene) === previous.scene) {
          this.version = saved.version;
          confirmed = saved.name === name && previous.scene === JSON.stringify(fields.scene);
        }
      }
      try {
        res = confirmed ? { id: this.id, version: this.version }
          : await api<SaveInfo>(path, "PUT", { ...fields, version: this.version });
      } catch (error) {
        if (error instanceof NetworkError)
          this.uncertainUpdate = { version: this.version, name, scene: JSON.stringify(fields.scene) };
        throw error;
      }
    }
    this.uncertainUpdate = undefined;
    this.id = res.id;
    this.title = name;
    this.version = res.version;
    this.dirty = false;
    this.say("Проєкт збережено.");
  }
  async loadGallery() {
    this.cards = await api<Card[]>("projects");
  }
  openProject(id: string) {
    if (!this.canReplace()) return;
    void this.work(async () => {
      const { p, image, scene, photos } = await this.readProject(id);
      this.replace(image, p.source, p.name, scene, photos);
      this.id = p.id;
      this.version = p.version;
      this.route("editor");
      this.say("Проєкт відкрито.");
    });
  }
  private async readProject(id: string) {
    const p = await api<
      SaveInfo & { name: string; source: string; scene: Scene }
    >("projects/" + id);
    const photos = new Map<string, HTMLImageElement>();
    const layers: Layer[] = [];
    for (const layer of p.scene.layers) {
      if (layer.kind === "photo") {
        const { source, ...geometry } = layer as typeof layer & {
          source: string;
        };
        if (!/^data:image\/(png|jpeg);base64,/.test(source))
          throw Error("Неправильний формат фотошару.");
        photos.set(layer.id, await loadImage(source));
        layers.push(geometry);
      } else layers.push(layer);
    }
    return {
      p,
      image: await loadImage(p.source),
      scene: { ...p.scene, layers },
      photos,
    };
  }
  preview(card: Card) {
    void this.work(async () => {
      const { p, image, scene, photos } = await this.readProject(card.id);
      const renderer = new Renderer();
      renderer.setImage(image);
      renderer.photos = photos;
      const surface = canvas(1, 1);
      renderer.draw(surface, scene);
      this.previewUrl = surface.toDataURL("image/png");
      this.previewName = p.name;
      this.previewId = p.id;
      this.show("preview");
    });
  }
  deleteProject(c: Card) {
    if (!confirm("Видалити «" + c.name + "» із галереї?")) return;
    void this.work(async () => {
      await api("projects/" + c.id + "?version=" + c.version, "DELETE");
      if (this.id === c.id) {
        this.id = "";
        this.version = 0;
        this.dirty = true;
      }
      await this.loadGallery();
    });
  }
  exportImage() {
    const c = canvas(1, 1);
    this.renderer.draw(c, this.scene);
    if (this.format === "jpeg") {
      const g = c.getContext("2d")!;
      g.globalCompositeOperation = "destination-over";
      g.resetTransform();
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
    }
    c.toBlob(
      (b) => {
        if (!b) {
          this.fail(Error("Помилка експорту."));
          return;
        }
        const url = URL.createObjectURL(b);
        const a = document.createElement("a");
        a.href = url;
        a.download = this.title + "." + (this.format === "png" ? "png" : "jpg");
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        this.show("");
        this.say("Файл підготовлено до завантаження.");
      },
      "image/" + this.format,
      0.94,
    );
  }
  account() {
    this.email ? this.navigate("settings") : this.auth("");
  }
  exitAccount() {
    if (this.canReplace()) void this.logout();
  }
  @HostListener("window:beforeunload", ["$event"]) leaving(
    e: BeforeUnloadEvent,
  ) {
    if (this.dirty) e.preventDefault();
  }
  @HostListener("window:keydown", ["$event"]) key(e: KeyboardEvent) {
    if (this.busy) return;
    if (e.key === "Escape") {
      this.show("");
      this.guide = undefined;
      this.paint();
      return;
    }
    if (
      this.modal ||
      this.page !== "editor" ||
      !this.ready ||
      (e.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA"].includes(e.target.tagName))
    )
      return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        this.undo(e.shiftKey);
      }
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        this.save();
      }
    }
  }
}
bootstrapApplication(Studio).catch(console.error);
