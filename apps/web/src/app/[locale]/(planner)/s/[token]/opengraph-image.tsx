import { ImageResponse } from "next/og";
import { getSharedDesign } from "./shared-design";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "A home design on HomeCraft";

/** Open Graph image of a shared design: its plan from above, at true scale, with its name. */
export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const shared = await getSharedDesign(token);
  const plan = shared?.plan;
  const title = shared ? shared.design.homeName : "HomeCraft";
  const subtitle = shared
    ? `${shared.rooms} rooms · ${shared.items} pieces · designed on HomeCraft`
    : "Design your home at true scale";
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: "#f6f3ee",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          width: 640,
          height: 630,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 40,
        }}
      >
        {plan ? (
          <svg
            width="560"
            height="550"
            viewBox={plan.viewBox.join(" ")}
            preserveAspectRatio="xMidYMid meet"
          >
            {plan.rooms.map((p, i) => (
              <polygon key={`r${i}`} points={p} fill="#e3ddd2" />
            ))}
            {plan.items.map((p, i) => (
              <polygon key={`i${i}`} points={p} fill="#1f5e4b" fillOpacity={0.75} />
            ))}
            {plan.walls.map((w, i) => (
              <line
                key={`w${i}`}
                x1={w.a[0]}
                y1={w.a[1]}
                x2={w.b[0]}
                y2={w.b[1]}
                stroke="#2b2b2b"
                strokeWidth={Math.max(w.thickness, 80)}
                strokeLinecap="square"
              />
            ))}
          </svg>
        ) : null}
      </div>
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "0 56px 0 16px",
        }}
      >
        <div style={{ fontSize: 28, color: "#1f5e4b", fontWeight: 700 }}>HomeCraft</div>
        <div
          style={{
            fontSize: 56,
            fontWeight: 700,
            color: "#1d1d1d",
            lineHeight: 1.1,
            marginTop: 16,
          }}
        >
          {title}
        </div>
        <div style={{ fontSize: 28, color: "#555", marginTop: 20 }}>{subtitle}</div>
      </div>
    </div>,
    size,
  );
}
