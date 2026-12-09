/**
 * Product kinds (sofa, nightstand, …) from title, category and size: TypeScript mirror of
 * services/ai designer/kinds.py (same keyword rules, checked in the same order).
 */
const RULES: [string, string[]][] = [
  ["tv_unit", ["tv unit", "tv bench", "media unit", "tv stand"]],
  ["nightstand", ["bedside", "nightstand", "night stand"]],
  ["kids_bed", ["kids bed", "children's bed", "bunk bed"]],
  ["kids_desk", ["kids desk", "children's desk"]],
  ["desk_chair", ["office chair", "desk chair", "task chair"]],
  ["dining_chair", ["dining chair"]],
  ["dining_table", ["dining table"]],
  ["coffee_table", ["coffee table"]],
  ["side_table", ["side table", "end table"]],
  ["armchair", ["armchair", "lounge chair", "accent chair"]],
  ["sofa", ["sofa", "couch", "settee"]],
  ["wardrobe", ["wardrobe", "armoire"]],
  ["chest", ["chest of drawers", "dresser"]],
  ["sideboard", ["sideboard", "buffet"]],
  ["bookcase", ["bookcase", "shelving", "bookshelf"]],
  ["bed", [" bed", "bed "]],
  ["desk", ["desk"]],
  ["bench", ["bench"]],
  ["rug", ["rug", "carpet"]],
  ["floor_lamp", ["floor lamp"]],
  ["pendant", ["pendant", "ceiling light", "chandelier"]],
  ["plant", ["plant", " fig", "monstera", "in pot"]],
  ["mirror", ["mirror"]],
  ["wall_art", ["print", "frame", "wall art", "poster"]],
];

export function kindOf(p: {
  title: string;
  category: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
}): string | null {
  const title = ` ${p.title.toLowerCase()} `;
  for (const [kind, words] of RULES) {
    if (words.some((w) => title.includes(w))) {
      if (kind === "rug" && p.heightMm > 40) return null;
      if ((kind === "bed" || kind === "kids_bed") && Math.min(p.widthMm, p.depthMm) < 800)
        return null;
      return kind;
    }
  }
  if (p.category === "textiles-rugs" && p.heightMm <= 30) return "rug";
  return null;
}

/** What a room of each type usually has (designer templates, simplified). */
export const ROOM_KINDS: Record<string, string[]> = {
  living: [
    "sofa",
    "coffee_table",
    "rug",
    "tv_unit",
    "armchair",
    "floor_lamp",
    "side_table",
    "plant",
    "pendant",
    "wall_art",
  ],
  bedroom: ["bed", "nightstand", "wardrobe", "rug", "chest", "pendant", "mirror", "plant"],
  kids: ["kids_bed", "kids_desk", "bookcase", "rug", "pendant"],
  dining: ["dining_table", "dining_chair", "sideboard", "pendant", "plant", "wall_art"],
  office: ["desk", "desk_chair", "bookcase", "floor_lamp", "plant", "rug"],
};
