"use client";

import { useThree } from "@react-three/fiber";
import { EffectComposer, N8AO, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { create } from "zustand";

export type Quality = "low" | "medium" | "high";

export interface QualitySettings {
  /** Device pixel ratio range for the canvas. */
  dpr: [number, number];
  /** Shadow maps (soft PCF when on). */
  shadows: boolean;
  shadowMapSize: number;
  antialias: boolean;
  /** Screen-space ambient occlusion and filmic tone mapping as a post-process. */
  ao: boolean;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { dpr: [1, 1], shadows: false, shadowMapSize: 512, antialias: false, ao: false },
  medium: { dpr: [1, 1.5], shadows: true, shadowMapSize: 1024, antialias: true, ao: false },
  high: { dpr: [1, 2], shadows: true, shadowMapSize: 2048, antialias: true, ao: true },
};

const STORAGE_KEY = "hc.quality";

/** Preset by device: phones and small machines get less, desktops with many cores get more. */
export function detectQuality(): Quality {
  if (typeof window === "undefined") return "medium";
  const url = new URLSearchParams(window.location.search).get("quality");
  if (url === "low" || url === "medium" || url === "high") return url;
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === "low" || saved === "medium" || saved === "high") return saved;
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (touch) return cores <= 4 || memory <= 4 ? "low" : "medium";
  return cores >= 8 && memory >= 8 ? "high" : "medium";
}

/** The chosen preset; `auto` is true until the shopper picks one. */
const useQualityStore = create<{ quality: Quality | null; auto: boolean }>(() => ({
  quality: null,
  auto: true,
}));

export function useQuality(): [QualitySettings & { name: Quality }, (q: Quality) => void] {
  const { quality } = useQualityStore();
  useEffect(() => {
    if (useQualityStore.getState().quality === null) {
      const explicit =
        new URLSearchParams(window.location.search).has("quality") ||
        window.localStorage.getItem(STORAGE_KEY) !== null;
      useQualityStore.setState({ quality: detectQuality(), auto: !explicit });
    }
  }, []);
  const name = quality ?? "medium";
  const set = (q: Quality) => {
    window.localStorage.setItem(STORAGE_KEY, q);
    useQualityStore.setState({ quality: q, auto: false });
  };
  return [{ ...QUALITY[name], name }, set];
}

/**
 * Inside a canvas: when the preset was chosen automatically and WebGL runs in software (no GPU,
 * e.g. a locked-down browser or a headless test), drop to the low preset.
 */
export function QualityProbe() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!useQualityStore.getState().auto) return;
    const ctx = gl.getContext();
    const info = ctx.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    if (/swiftshader|llvmpipe|software/i.test(renderer))
      useQualityStore.setState({ quality: "low" });
  }, [gl]);
  return null;
}

/**
 * Image-based lighting without downloads: a procedural studio room prefiltered into an
 * environment map, so PBR materials (metal, glass, lacquer) get believable reflections.
 */
export function StudioEnvironment({ intensity = 0.5 }: { intensity?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    const before = scene.environment;
    scene.environment = env;
    scene.environmentIntensity = intensity;
    return () => {
      scene.environment = before;
      env.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, intensity]);
  return null;
}

/** Post-processing for the high preset: ambient occlusion in corners and under furniture. */
export function Effects({ enabled }: { enabled: boolean }) {
  if (!enabled) return null;
  return (
    <EffectComposer multisampling={4}>
      <N8AO aoRadius={0.6} intensity={2.2} distanceFalloff={0.6} halfRes />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}

/** A compact preset picker for the 3D view and the tour. */
export function QualitySelect({ className = "" }: { className?: string }) {
  const t = useTranslations("quality");
  const [q, set] = useQuality();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <label className={`flex items-center gap-1 text-xs ${className}`}>
      <span className="sr-only">{t("label")}</span>
      <select
        value={q.name}
        onChange={(e) => set(e.target.value as Quality)}
        className="rounded border border-border bg-background px-1 py-0.5"
        aria-label={t("label")}
        data-testid="quality-select"
      >
        {(["low", "medium", "high"] as Quality[]).map((x) => (
          <option key={x} value={x}>
            {t(x)}
          </option>
        ))}
      </select>
    </label>
  );
}
