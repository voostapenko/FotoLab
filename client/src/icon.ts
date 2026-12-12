import { Component, Input } from "@angular/core";
const shapes: Record<string, string> = {
  logo: "M4 7h4l2-3h5l2 3h3v13H4z M15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0",
  adjust:
    "M4 7h8m4 0h4M4 17h3m4 0h9 M16 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  crop: "M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13",
  brush:
    "m10 14 8-10c2-2 4 0 2 2l-9 10 M10 15c-4-3-5 1-5 3 0 1-1 2-2 2 6 2 11-1 7-5",
  text: "M4 7V4h16v3 M12 4v16 M8 20h8",
  move: "m4 3 6 17 3-7 7-3z",
  layers: "m3 8 9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  gallery: "M3 6h7l2 2h9v12H3z",
  save: "M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-8h8v8",
  download: "M12 3v12m-5-5 5 5 5-5 M4 16v5h16v-5",
  upload: "M12 16V4m-5 5 5-5 5 5 M4 16v5h16v-5",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21c0-8 16-8 16 0",
  undo: "m8 5-5 5 5 5 M3 10h10a6 6 0 0 1 6 7",
  redo: "m16 5 5 5-5 5 M21 10h-10a6 6 0 0 0-6 7",
  image: "M3 4h18v16H3z M4 17l5-6 4 4 3-3 5 6 M17 8h.1",
  rotate: "M3 9a9 9 0 1 1 0 6 M3 3v6h6",
  flip: "M12 2v20 M3 17l5-10v10z M21 17 16 7v10z",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  hidden: "M3 3l18 18 M3 12s4 7 9 7l3-1 M9 5l3-1c6 0 10 8 10 8l-2 2",
  trash: "M4 6h16 M8 6V3h8v3 M6 6l1 15h10l1-15",
  up: "m5 15 7-7 7 7",
  down: "m5 9 7 7 7-7",
  close: "M5 5l14 14M19 5 5 19",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2",
};
@Component({
  selector: "fl-icon",
  standalone: true,
  template:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="paths[name]"/></svg>',
  styles: [
    ":host{display:inline-flex;width:18px;height:18px;flex:none}svg{width:100%;height:100%}",
  ],
})
export class Icon {
  @Input() name = "";
  paths = shapes;
}
