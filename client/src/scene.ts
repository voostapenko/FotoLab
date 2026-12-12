export type Point = { x: number; y: number };
export type Box = Point & { w: number; h: number };
export type Layer = {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  color: string;
  size: number;
  x: number;
  y: number;
} & ({ kind: "text"; text: string } | { kind: "brush"; points: Point[] } | { kind: "photo"; width: number });
export type Scene = {
  crop: Box;
  turn: number;
  flip: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  layers: Layer[];
};

export function fresh(w: number, h: number): Scene {
  return {
    crop: { x: 0, y: 0, w, h },
    turn: 0,
    flip: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    layers: [],
  };
}
export function box(a: Point, b: Point): Box {
  return {
    x: Math.round(Math.min(a.x, b.x)),
    y: Math.round(Math.min(a.y, b.y)),
    w: Math.round(Math.abs(a.x - b.x)),
    h: Math.round(Math.abs(a.y - b.y)),
  };
}
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Не вдалося прочитати зображення."));
    image.src = url;
  });
}
export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export class Renderer {
  photos = new Map<string, HTMLImageElement>();
  private original?: HTMLImageElement;
  private filtered?: HTMLCanvasElement;
  private key = "";
  setImage(image: HTMLImageElement) {
    this.original = image;
    this.key = "";
  }
  private photo(s: Scene): HTMLCanvasElement {
    const key = [s.brightness, s.contrast, s.saturation].join("/");
    if (this.filtered && this.key === key) return this.filtered;
    const img = this.original!;
    const c = canvas(img.naturalWidth, img.naturalHeight);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    if (key !== "100/100/100") {
      const pixels = g.getImageData(0, 0, c.width, c.height);
      const data = pixels.data;
      const gain = s.brightness / 100,
        contrast = s.contrast / 100,
        saturation = s.saturation / 100;
      for (let i = 0; i < data.length; i += 4) {
        const gray =
          data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
        for (let k = 0; k < 3; k++)
          data[i + k] =
            ((gray + (data[i + k] - gray) * saturation) * gain - 128) *
              contrast +
            128;
      }
      g.putImageData(pixels, 0, 0);
    }
    this.key = key;
    this.filtered = c;
    return c;
  }
  transform(s: Scene): DOMMatrix {
    const { x, y, w, h } = s.crop;
    const odd = s.turn % 2 === 1;
    return new DOMMatrix()
      .translate((odd ? h : w) / 2, (odd ? w : h) / 2)
      .scale(s.flip ? -1 : 1, 1)
      .rotate(s.turn * 90)
      .translate(-x - w / 2, -y - h / 2);
  }
  draw(target: HTMLCanvasElement, s: Scene, cropGuide?: Box) {
    if (!this.original) return;
    const odd = s.turn % 2 === 1;
    target.width = odd ? s.crop.h : s.crop.w;
    target.height = odd ? s.crop.w : s.crop.h;
    const g = target.getContext("2d")!;
    g.setTransform(this.transform(s));
    g.drawImage(this.photo(s), 0, 0);
    for (const l of s.layers) {
      if (!l.visible) continue;
      g.save();
      g.translate(l.x, l.y);
      g.globalAlpha = l.opacity / 100;
      g.fillStyle = l.color;
      if (l.kind === "text") {
        g.font = "600 " + l.size + "px Arial, sans-serif";
        g.textBaseline = "top";
        g.fillText(l.text, 0, 0);
      } else if (l.kind === "photo") {
        const photo = this.photos.get(l.id);
        if (photo) g.drawImage(photo, 0, 0, l.width, l.width * photo.naturalHeight / photo.naturalWidth);
      } else if (l.points.length) {
        g.strokeStyle = l.color;
        g.lineWidth = l.size;
        g.lineCap = "round";
        g.lineJoin = "round";
        const first = l.points[0];
        if (l.points.length === 1) {
          g.beginPath();
          g.arc(first.x, first.y, l.size / 2, 0, 2 * Math.PI);
          g.fill();
        } else {
          g.beginPath();
          g.moveTo(first.x, first.y);
          for (const p of l.points.slice(1)) g.lineTo(p.x, p.y);
          g.stroke();
        }
      }
      g.restore();
    }
    if (cropGuide) {
      const b = cropGuide;
      g.fillStyle = "rgba(0,0,0,.52)";
      g.beginPath();
      g.rect(s.crop.x, s.crop.y, s.crop.w, s.crop.h);
      g.rect(b.x, b.y, b.w, b.h);
      g.fill("evenodd");
      g.strokeStyle = "#fff";
      g.lineWidth = Math.max(1, s.crop.w / 500);
      g.strokeRect(b.x, b.y, b.w, b.h);
    }
  }
}
