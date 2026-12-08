import type { SampleType } from "../generated/prisma/client.js";
import type { OpeningSpec, PlanSpec, RoomSpec } from "./plan-builder.js";

/** The launch library of sample plans (plan Sprint 6: studio, 1BR, 2BR, 3BR, villa, office — 15+). */
export interface SampleSpec {
  slug: string;
  nameEn: string;
  nameAr: string;
  type: SampleType;
  plan: PlanSpec;
}

const door = (
  x: number,
  z: number,
  width = 800,
  swing: OpeningSpec["swing"] = "in-left",
): OpeningSpec => ({
  type: "door",
  at: [x, z],
  width,
  swing,
});
/** A doorless opening (open kitchen, archway). */
const open = (x: number, z: number, width: number): OpeningSpec => ({
  type: "door",
  at: [x, z],
  width,
  swing: "none",
});
const win = (x: number, z: number, width = 1200, sillHeight = 900, height = 1200): OpeningSpec => ({
  type: "window",
  at: [x, z],
  width,
  sillHeight,
  height,
});
const room = (
  type: RoomSpec["type"],
  name: string,
  x: number,
  z: number,
  w: number,
  d: number,
): RoomSpec => ({
  type,
  name,
  rect: [x, z, w, d],
});

/**
 * Apartment template: bedrooms and a bathroom along the top, a hallway, then living and kitchen.
 * All doors and windows are placed on the walls they belong to.
 */
function apartment(bedrooms: number, bedW: number, bedD: number, livingD: number): PlanSpec {
  const bathW = 2200;
  const kitchenW = 3000;
  const hallD = 1200;
  const W = bedrooms * bedW + bathW;
  const livingW = W - kitchenW;
  const bottom = bedD + hallD + livingD;
  const rooms: RoomSpec[] = [];
  const openings: OpeningSpec[] = [];
  for (let i = 0; i < bedrooms; i++) {
    rooms.push(
      room("bedroom", i === 0 ? "Main bedroom" : `Bedroom ${i + 1}`, i * bedW, 0, bedW, bedD),
    );
    openings.push(door(i * bedW + bedW - 600, bedD), win(i * bedW + bedW / 2, 0, 1400));
  }
  rooms.push(
    room("bathroom", "Bathroom", bedrooms * bedW, 0, bathW, bedD),
    room("hallway", "Hallway", 0, bedD, W, hallD),
    room("living", "Living room", 0, bedD + hallD, livingW, livingD),
    room("kitchen", "Kitchen", livingW, bedD + hallD, kitchenW, livingD),
  );
  openings.push(
    door(bedrooms * bedW + 700, bedD, 800, "in-right"),
    win(bedrooms * bedW + bathW / 2, 0, 600, 1500, 600),
    door(0, bedD + hallD / 2, 900, "in-right"),
    open(livingW / 2, bedD + hallD, 1800),
    open(livingW + kitchenW / 2, bedD + hallD, 1200),
    win(livingW / 2, bottom, 2400),
    win(livingW + kitchenW / 2, bottom, 1200),
  );
  return { rooms, openings };
}

export const SAMPLE_SPECS: SampleSpec[] = [
  {
    slug: "studio-compact",
    nameEn: "Compact studio (29 m²)",
    nameAr: "استوديو صغير (29 م²)",
    type: "studio",
    plan: {
      rooms: [
        room("living", "Studio", 0, 0, 6000, 3000),
        room("kitchen", "Kitchen", 0, 3000, 2500, 1800),
        room("bathroom", "Bathroom", 2500, 3000, 1800, 1800),
        room("hallway", "Entrance", 4300, 3000, 1700, 1800),
      ],
      openings: [
        door(5150, 4800, 900, "in-right"),
        door(4300, 3900, 800, "in-right"),
        open(1250, 3000, 1600),
        open(5150, 3000, 1000),
        win(1500, 0, 1800),
        win(4500, 0, 1500),
        win(0, 3900, 1000),
      ],
    },
  },
  {
    slug: "studio-bright",
    nameEn: "Bright studio (36 m²)",
    nameAr: "استوديو مشرق (36 م²)",
    type: "studio",
    plan: {
      rooms: [
        room("living", "Studio", 0, 0, 6000, 3800),
        room("kitchen", "Kitchen", 0, 3800, 3000, 2200),
        room("bathroom", "Bathroom", 3000, 3800, 2000, 2200),
        room("hallway", "Entrance", 5000, 3800, 1000, 2200),
      ],
      openings: [
        door(5500, 6000, 900),
        door(5000, 4900, 800, "in-right"),
        open(1500, 3800, 1800),
        open(5500, 3800, 900),
        win(1500, 0, 1800),
        win(4500, 0, 1500),
        win(6000, 1900, 1200),
      ],
    },
  },
  {
    slug: "one-bedroom-compact",
    nameEn: "One-bedroom, compact",
    nameAr: "شقة غرفة نوم واحدة، صغيرة",
    type: "one_bedroom",
    plan: apartment(1, 3400, 3600, 4000),
  },
  {
    slug: "one-bedroom-spacious",
    nameEn: "One-bedroom, spacious",
    nameAr: "شقة غرفة نوم واحدة، واسعة",
    type: "one_bedroom",
    plan: apartment(1, 4000, 4000, 4800),
  },
  {
    slug: "two-bedroom-compact",
    nameEn: "Two-bedroom, compact",
    nameAr: "شقة غرفتي نوم، صغيرة",
    type: "two_bedroom",
    plan: apartment(2, 3200, 3500, 4000),
  },
  {
    slug: "two-bedroom-family",
    nameEn: "Two-bedroom, family",
    nameAr: "شقة غرفتي نوم، عائلية",
    type: "two_bedroom",
    plan: apartment(2, 3800, 4000, 4600),
  },
  {
    slug: "two-bedroom-corner",
    nameEn: "Two-bedroom, corner unit",
    nameAr: "شقة غرفتي نوم، زاوية",
    type: "two_bedroom",
    plan: apartment(2, 3600, 3800, 4200),
  },
  {
    slug: "three-bedroom",
    nameEn: "Three-bedroom",
    nameAr: "شقة ثلاث غرف نوم",
    type: "three_bedroom",
    plan: apartment(3, 3400, 3600, 4500),
  },
  {
    slug: "three-bedroom-large",
    nameEn: "Three-bedroom, large",
    nameAr: "شقة ثلاث غرف نوم، كبيرة",
    type: "three_bedroom",
    plan: apartment(3, 4000, 4200, 5000),
  },
  {
    slug: "three-bedroom-family",
    nameEn: "Three-bedroom, family living",
    nameAr: "شقة ثلاث غرف نوم، معيشة عائلية",
    type: "three_bedroom",
    plan: apartment(3, 3600, 4000, 5500),
  },
  {
    slug: "villa-ground-floor",
    nameEn: "Villa, ground floor",
    nameAr: "فيلا، الطابق الأرضي",
    type: "villa",
    plan: {
      ceilingHeight: 3200,
      rooms: [
        room("living", "Majlis", 0, 0, 5000, 5000),
        room("hallway", "Entrance hall", 5000, 0, 3000, 5000),
        room("living", "Family living", 8000, 0, 6000, 5000),
        room("dining", "Dining", 0, 5000, 4500, 5000),
        room("kitchen", "Kitchen", 4500, 5000, 4000, 5000),
        room("bedroom", "Maid's room", 8500, 5000, 3000, 3000),
        room("bathroom", "Guest WC", 8500, 8000, 3000, 2000),
        room("laundry", "Laundry", 11500, 5000, 2500, 5000),
      ],
      openings: [
        door(6500, 0, 1200),
        door(5000, 2500, 1000, "in-right"),
        open(8000, 2500, 1800),
        open(2250, 5000, 1200),
        door(6500, 5000, 900),
        door(8500, 6500, 800),
        door(8500, 9000, 800, "in-right"),
        door(11500, 6500, 800),
        win(2500, 0, 2000),
        win(11000, 0, 2400),
        win(14000, 2500, 1800),
        win(0, 7500, 1800),
        win(6500, 10000, 1500),
        win(14000, 7500, 1000),
      ],
    },
  },
  {
    slug: "villa-first-floor",
    nameEn: "Villa, first floor bedrooms",
    nameAr: "فيلا، غرف نوم الطابق الأول",
    type: "villa",
    plan: {
      ceilingHeight: 3000,
      rooms: [
        room("bedroom", "Master bedroom", 0, 0, 5500, 5000),
        room("bathroom", "Master bath", 5500, 0, 2500, 3000),
        room("storage", "Walk-in wardrobe", 5500, 3000, 2500, 2000),
        room("bedroom", "Bedroom 2", 8000, 0, 4000, 5000),
        room("hallway", "Corridor", 0, 5000, 12000, 1500),
        room("kids", "Bedroom 3", 0, 6500, 4000, 4500),
        room("bathroom", "Bathroom", 4000, 6500, 2500, 4500),
        room("bedroom", "Bedroom 4", 6500, 6500, 5500, 4500),
      ],
      openings: [
        door(2750, 5000, 900),
        door(5500, 1500, 800),
        door(5500, 4000, 800, "in-right"),
        door(10000, 5000, 900),
        door(2000, 6500, 900),
        door(5250, 6500, 800),
        door(9250, 6500, 900),
        open(0, 5750, 1000),
        win(2750, 0, 2000),
        win(6750, 0, 600, 1500, 600),
        win(10000, 0, 1800),
        win(12000, 2500, 1200),
        win(2000, 11000, 1500),
        win(5250, 11000, 600, 1500, 600),
        win(9250, 11000, 1800),
      ],
    },
  },
  {
    slug: "office-open-plan",
    nameEn: "Open-plan office",
    nameAr: "مكتب مفتوح",
    type: "office",
    plan: {
      ceilingHeight: 3000,
      rooms: [
        room("office", "Open office", 0, 0, 8000, 8000),
        room("office", "Meeting room", 8000, 0, 4000, 4000),
        room("kitchen", "Pantry", 8000, 4000, 4000, 2500),
        room("bathroom", "WC", 8000, 6500, 4000, 1500),
      ],
      openings: [
        door(4000, 8000, 1000),
        door(8000, 2000, 900, "in-right"),
        door(8000, 5250, 900),
        door(8000, 7250, 800),
        win(2000, 0, 2000),
        win(6000, 0, 2000),
        win(10000, 0, 2000),
        win(12000, 2000, 1500),
      ],
    },
  },
  {
    slug: "office-small",
    nameEn: "Small office with private rooms",
    nameAr: "مكتب صغير بغرف خاصة",
    type: "office",
    plan: {
      rooms: [
        room("office", "Reception", 0, 0, 4000, 3000),
        room("office", "Office 1", 4000, 0, 3500, 3000),
        room("office", "Office 2", 7500, 0, 3500, 3000),
        room("hallway", "Corridor", 0, 3000, 11000, 1200),
        room("office", "Meeting room", 0, 4200, 5000, 3500),
        room("kitchen", "Kitchenette", 5000, 4200, 3000, 3500),
        room("bathroom", "WC", 8000, 4200, 3000, 3500),
      ],
      openings: [
        door(0, 1500, 1000),
        open(2000, 3000, 1200),
        door(5750, 3000, 900),
        door(9250, 3000, 900),
        door(2500, 4200, 900),
        door(6500, 4200, 900),
        door(9500, 4200, 800),
        win(5750, 0, 1500),
        win(9250, 0, 1500),
        win(11000, 1500, 1200),
        win(2500, 7700, 2000),
      ],
    },
  },
  {
    slug: "room-living-5x4",
    nameEn: "Living room, 5 × 4 m",
    nameAr: "غرفة معيشة، 5 × 4 م",
    type: "room",
    plan: {
      rooms: [room("living", "Living room", 0, 0, 5000, 4000)],
      openings: [door(4300, 4000, 900), win(2500, 0, 2400)],
    },
  },
  {
    slug: "room-bedroom-4x36",
    nameEn: "Bedroom, 4 × 3.6 m",
    nameAr: "غرفة نوم، 4 × 3.6 م",
    type: "room",
    plan: {
      rooms: [room("bedroom", "Bedroom", 0, 0, 4000, 3600)],
      openings: [door(3300, 3600, 800), win(2000, 0, 1500)],
    },
  },
  {
    slug: "room-kids-32x30",
    nameEn: "Kids' room, 3.2 × 3 m",
    nameAr: "غرفة أطفال، 3.2 × 3 م",
    type: "room",
    plan: {
      rooms: [room("kids", "Kids' room", 0, 0, 3200, 3000)],
      openings: [door(2600, 3000, 800), win(1600, 0, 1200)],
    },
  },
];
